import crypto from 'node:crypto';
import express, { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { config } from '../config.js';
import { requireAuth } from '../middleware/auth.js';
import { isQuotaExceeded } from '../utils/billing.js';
import {
  runOdooAgentTurn,
  clearEphemeralSession,
  confirmPendingAction,
  cancelPendingAction,
} from '../services/agentService.js';
import { recordTokenUsage } from '../services/tokenService.js';
import { transcribeAudioBuffer } from '../services/audioService.js';

const router = Router();

const chatRequestSchema = z.object({
  sessionId: z.string().trim().min(1).max(120),
  message: z.string().trim().min(1).max(8000),
  targetTenantId: z.coerce.number().int().positive().optional(),
  clientHistory: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(1500),
      })
    )
    .max(8)
    .optional(),
});

/**
 * Resolves the effective Odoo tenant for a chat turn.
 * Admins may pass targetTenantId to query any configured tenant's Odoo MCP instance.
 */
async function resolveTargetTenant(actingTenant, targetTenantId) {
  if (actingTenant.role === 'admin' && targetTenantId && targetTenantId !== actingTenant.id) {
    const { rows } = await pool.query('SELECT * FROM tenants WHERE id = $1 LIMIT 1', [
      targetTenantId,
    ]);
    if (!rows[0]) {
      return {
        error: {
          status: 404,
          message: '⚠️ El tenant seleccionado no existe.',
        },
      };
    }
    return { targetTenant: rows[0] };
  }
  return { targetTenant: actingTenant };
}

function validateTenantCanChat(actingTenant, targetTenant) {
  if (!targetTenant.mcp_endpoint || targetTenant.mcp_endpoint.trim() === '') {
    return {
      ok: false,
      status: 400,
      message:
        actingTenant.role === 'admin'
          ? '⚠️ Selecciona un tenant con endpoint MCP configurado en el selector superior (o configúralo en el panel Admin).'
          : `⚠️ Tu cuenta aún no tiene un servidor MCP de Odoo configurado. Contacta al administrador o a Soporte de ${config.brandName} (${config.brandSupportWhatsapp}).`,
    };
  }

  // Always check the acting user's own quota (admin is typically unlimited = 0)
  if (isQuotaExceeded(actingTenant.total_tokens, actingTenant.token_limit)) {
    const used = Number(actingTenant.total_tokens).toLocaleString('es-CO');
    const limit = Number(actingTenant.token_limit).toLocaleString('es-CO');
    return {
      ok: false,
      status: 429,
      message: `⚠️ Has alcanzado el 100% del límite mensual de consultas de tu plan (${used} / ${limit} tokens).\n\n🚀 **Solicita una recarga o amplía tu plan ahora mismo escribiendo a ${config.brandName} por WhatsApp al ${config.brandSupportWhatsapp}**.`,
    };
  }

  return { ok: true };
}

/**
 * Lists Odoo tenants available for chatting.
 * Admins receive all tenants with an MCP endpoint configured; regular users receive only their own.
 */
router.get('/tenants', requireAuth, async (req, res) => {
  try {
    if (req.tenant.role === 'admin') {
      const { rows } = await pool.query(
        `SELECT id, username, company_name, odoo_url, odoo_version, active, mcp_endpoint
         FROM tenants
         WHERE mcp_endpoint IS NOT NULL AND TRIM(mcp_endpoint) <> ''
         ORDER BY company_name ASC, username ASC`
      );
      return res.json({
        success: true,
        tenants: rows.map((r) => ({
          id: r.id,
          username: r.username,
          company_name: r.company_name,
          odoo_url: r.odoo_url,
          odoo_version: r.odoo_version || '18',
          active: r.active,
        })),
      });
    }

    return res.json({
      success: true,
      tenants: [
        {
          id: req.tenant.id,
          username: req.tenant.username,
          company_name: req.tenant.company_name,
          odoo_url: req.tenant.odoo_url,
          odoo_version: req.tenant.odoo_version || '18',
          active: req.tenant.active,
        },
      ],
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * Standard JSON endpoint (returns response + exact token stats in a single request).
 */
router.post('/', requireAuth, async (req, res) => {
  const parsed = chatRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      message: 'Mensaje y sessionId son requeridos.',
    });
  }

  const { sessionId, message, targetTenantId, clientHistory } = parsed.data;
  const resolved = await resolveTargetTenant(req.tenant, targetTenantId);
  if (resolved.error) {
    return res.status(resolved.error.status).json({
      success: false,
      output: resolved.error.message,
      message: resolved.error.message,
    });
  }

  const targetTenant = resolved.targetTenant;
  const check = validateTenantCanChat(req.tenant, targetTenant);
  if (!check.ok) {
    return res.status(check.status).json({
      success: false,
      output: check.message,
      message: check.message,
    });
  }

  try {
    const memoryNamespace =
      targetTenant.id === req.tenant.id
        ? req.tenant.username
        : `${req.tenant.username}__as__${targetTenant.username}`;

    const agentResult = await runOdooAgentTurn({
      tenant: targetTenant,
      actingUsername: req.tenant.username,
      memoryNamespace,
      sessionId,
      userMessage: message,
      clientHistory,
    });

    const tokenStats = await recordTokenUsage({
      tenant: req.tenant,
      auditCompanyName: targetTenant.company_name,
      sessionId,
      executionId: agentResult.executionId,
      userMessage: message,
      llmModel: agentResult.llmModel,
      llmIterations: agentResult.llmIterations,
      toolCallsCount: agentResult.toolCallsCount,
      promptTokens: agentResult.promptTokens,
      completionTokens: agentResult.completionTokens,
      totalTokens: agentResult.totalTokens,
      durationMs: agentResult.durationMs,
    });

    return res.json({
      success: true,
      output: agentResult.output,
      sources: agentResult.sources || [],
      pending_action: agentResult.pendingAction || null,
      executionId: agentResult.executionId,
      company_name: targetTenant.company_name,
      target_username: targetTenant.username,
      username: req.tenant.username,
      duration_ms: agentResult.durationMs,
      usage: tokenStats,
    });
  } catch (err) {
    console.error(`[Chat] Error for ${req.tenant.username} -> ${targetTenant.username}:`, err.message);
    return res.status(502).json({
      success: false,
      output: `❌ Error al consultar tu sistema Odoo: ${err.message}`,
      message: err.message,
    });
  }
});

/**
 * SSE streaming endpoint: emits live tool-call progress events followed by final response & exact token stats.
 */
router.post('/stream', requireAuth, async (req, res) => {
  const parsed = chatRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      message: 'Mensaje y sessionId son requeridos.',
    });
  }

  const { sessionId, message, targetTenantId, clientHistory } = parsed.data;
  const resolved = await resolveTargetTenant(req.tenant, targetTenantId);
  if (resolved.error) {
    return res.status(resolved.error.status).json({
      success: false,
      output: resolved.error.message,
      message: resolved.error.message,
    });
  }

  const targetTenant = resolved.targetTenant;
  const check = validateTenantCanChat(req.tenant, targetTenant);
  if (!check.ok) {
    return res.status(check.status).json({
      success: false,
      output: check.message,
      message: check.message,
    });
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const sendEvent = (event, data) => {
    if (res.writableEnded) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    const memoryNamespace =
      targetTenant.id === req.tenant.id
        ? req.tenant.username
        : `${req.tenant.username}__as__${targetTenant.username}`;

    const agentResult = await runOdooAgentTurn({
      tenant: targetTenant,
      actingUsername: req.tenant.username,
      memoryNamespace,
      sessionId,
      userMessage: message,
      clientHistory,
      onEvent: (type, payload) => sendEvent(type, payload),
    });

    const tokenStats = await recordTokenUsage({
      tenant: req.tenant,
      auditCompanyName: targetTenant.company_name,
      sessionId,
      executionId: agentResult.executionId,
      userMessage: message,
      llmModel: agentResult.llmModel,
      llmIterations: agentResult.llmIterations,
      toolCallsCount: agentResult.toolCallsCount,
      promptTokens: agentResult.promptTokens,
      completionTokens: agentResult.completionTokens,
      totalTokens: agentResult.totalTokens,
      durationMs: agentResult.durationMs,
    });

    sendEvent('done', {
      success: true,
      output: agentResult.output,
      sources: agentResult.sources || [],
      pending_action: agentResult.pendingAction || null,
      executionId: agentResult.executionId,
      company_name: targetTenant.company_name,
      target_username: targetTenant.username,
      duration_ms: agentResult.durationMs,
      usage: tokenStats,
    });
  } catch (err) {
    console.error(`[ChatStream] Error for ${req.tenant.username} -> ${targetTenant.username}:`, err.message);
    sendEvent('error', {
      success: false,
      message: `❌ Error al consultar tu sistema Odoo: ${err.message}`,
    });
  } finally {
    if (!res.writableEnded) res.end();
  }
});

router.post(
  '/transcribe',
  requireAuth,
  express.raw({
    type: ['audio/*', 'application/octet-stream'],
    limit: '4mb',
  }),
  async (req, res) => {
    try {
      if (isQuotaExceeded(req.tenant.total_tokens, req.tenant.token_limit)) {
        const used = Number(req.tenant.total_tokens).toLocaleString('es-CO');
        const limit = Number(req.tenant.token_limit).toLocaleString('es-CO');
        return res.status(429).json({
          success: false,
          message: `⚠️ Has alcanzado el 100% del límite mensual de tu plan (${used} / ${limit} tokens). Solicita una recarga para continuar usando el dictado por voz.`,
        });
      }

      const audioBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (audioBuffer.length < 200) {
        return res.status(400).json({
          success: false,
          message: 'El audio grabado es demasiado corto o está vacío. Intenta dictar nuevamente.',
        });
      }

      const sessionId = String(req.headers['x-session-id'] || 'voice-session').slice(0, 120);
      const durationSec = Number(req.headers['x-audio-duration'] || 1);
      const rawTargetId = Number(req.headers['x-target-tenant-id'] || 0);
      const targetTenantId = Number.isInteger(rawTargetId) && rawTargetId > 0 ? rawTargetId : undefined;

      const resolved = await resolveTargetTenant(req.tenant, targetTenantId);
      const targetTenant = resolved.targetTenant || req.tenant;

      const result = await transcribeAudioBuffer({
        buffer: audioBuffer,
        mimeType: req.headers['content-type'] || 'audio/webm',
        durationSec,
        companyName: targetTenant.company_name,
      });

      const tokenStats = await recordTokenUsage({
        tenant: req.tenant,
        auditCompanyName: targetTenant.company_name,
        sessionId,
        executionId: `voice-${crypto.randomUUID()}`,
        userMessage: `[Voz ${result.durationSec}s] ${result.text || '(sin texto detectado)'}`,
        llmModel: result.model,
        llmIterations: 1,
        toolCallsCount: 0,
        promptTokens: result.promptTokens,
        completionTokens: result.completionTokens,
        totalTokens: result.totalTokens,
        durationMs: result.durationMs,
      });

      return res.json({
        success: true,
        text: result.text,
        model: result.model,
        duration_sec: result.durationSec,
        duration_ms: result.durationMs,
        usage: tokenStats,
      });
    } catch (err) {
      console.error(`[Voice] Error for ${req.tenant?.username}:`, err.message);
      return res.status(502).json({
        success: false,
        message: `No se pudo transcribir el audio: ${err.message}`,
      });
    }
  }
);

const feedbackSchema = z.object({
  rating: z.enum(['up', 'down']),
  sessionId: z.string().trim().max(120).default(''),
  executionId: z.string().trim().max(120).default(''),
  companyName: z.string().trim().max(255).default(''),
  userQuestion: z.string().max(1000).default(''),
  assistantExcerpt: z.string().max(1000).default(''),
  sources: z.array(z.any()).max(30).default([]),
  comment: z.string().trim().max(500).default(''),
});

router.post('/feedback', requireAuth, async (req, res) => {
  const parsed = feedbackSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, message: 'Datos de feedback inválidos.' });
  }
  try {
    const d = parsed.data;
    await pool.query(
      `INSERT INTO chat_feedback (
        tenant_id, username, company_name, session_id, execution_id,
        rating, user_question, assistant_excerpt, sources_json, comment
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        req.tenant.id,
        req.tenant.username,
        d.companyName || req.tenant.company_name || '',
        d.sessionId,
        d.executionId,
        d.rating,
        d.userQuestion.slice(0, 1000),
        d.assistantExcerpt.slice(0, 1000),
        JSON.stringify(d.sources || []),
        d.comment,
      ]
    );
    return res.json({ success: true });
  } catch (err) {
    console.error('[Feedback] Error saving:', err.message);
    return res.status(500).json({ success: false, message: 'No se pudo guardar la calificación.' });
  }
});

router.post('/actions/:actionId/confirm', requireAuth, async (req, res) => {
  try {
    const outcome = await confirmPendingAction({
      actionId: String(req.params.actionId || ''),
      actingUsername: req.tenant.username,
      resolveTenantById: async (id) => {
        const { rows } = await pool.query('SELECT * FROM tenants WHERE id = $1 LIMIT 1', [id]);
        return rows[0] || null;
      },
    });
    return res.status(outcome.status).json({
      success: outcome.ok,
      message: outcome.message,
      result: outcome.result || null,
    });
  } catch (err) {
    console.error('[ActionConfirm] Error:', err.message);
    return res.status(502).json({
      success: false,
      message: `❌ Error ejecutando la acción en Odoo: ${err.message}`,
    });
  }
});

router.post('/actions/:actionId/cancel', requireAuth, (req, res) => {
  const outcome = cancelPendingAction({
    actionId: String(req.params.actionId || ''),
    actingUsername: req.tenant.username,
  });
  return res.status(outcome.status).json({
    success: outcome.ok,
    message: outcome.message,
  });
});

router.delete('/session/:sessionId', requireAuth, (req, res) => {
  clearEphemeralSession(req.tenant.username, String(req.params.sessionId || ''));
  return res.json({ success: true });
});

export default router;
