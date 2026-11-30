import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { isQuotaExceeded } from '../utils/billing.js';
import { runOdooAgentTurn, clearEphemeralSession } from '../services/agentService.js';
import { recordTokenUsage } from '../services/tokenService.js';

const router = Router();

const chatRequestSchema = z.object({
  sessionId: z.string().trim().min(1).max(120),
  message: z.string().trim().min(1).max(8000),
});

function validateTenantCanChat(tenant) {
  if (!tenant.mcp_endpoint || tenant.mcp_endpoint.trim() === '') {
    return {
      ok: false,
      status: 400,
      message:
        '⚠️ Tu cuenta aún no tiene un servidor MCP de Odoo configurado. Contacta al administrador o a Soporte de Soluciones Open Source (+57 305 316 2229).',
    };
  }

  if (isQuotaExceeded(tenant.total_tokens, tenant.token_limit)) {
    const used = Number(tenant.total_tokens).toLocaleString('es-CO');
    const limit = Number(tenant.token_limit).toLocaleString('es-CO');
    return {
      ok: false,
      status: 429,
      message: `⚠️ Has alcanzado el 100% del límite mensual de consultas de tu plan (${used} / ${limit} tokens).\n\n🚀 **Solicita una recarga o amplía tu plan ahora mismo escribiendo a Soluciones Open Source por WhatsApp al +57 305 316 2229**.`,
    };
  }

  return { ok: true };
}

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

  const check = validateTenantCanChat(req.tenant);
  if (!check.ok) {
    return res.status(check.status).json({
      success: false,
      output: check.message,
      message: check.message,
    });
  }

  const { sessionId, message } = parsed.data;

  try {
    const agentResult = await runOdooAgentTurn({
      tenant: req.tenant,
      sessionId,
      userMessage: message,
    });

    const tokenStats = await recordTokenUsage({
      tenant: req.tenant,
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
      executionId: agentResult.executionId,
      company_name: req.tenant.company_name,
      username: req.tenant.username,
      duration_ms: agentResult.durationMs,
      usage: tokenStats,
    });
  } catch (err) {
    console.error(`[Chat] Error for ${req.tenant.username}:`, err.message);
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

  const check = validateTenantCanChat(req.tenant);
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

  const { sessionId, message } = parsed.data;

  try {
    const agentResult = await runOdooAgentTurn({
      tenant: req.tenant,
      sessionId,
      userMessage: message,
      onEvent: (type, payload) => sendEvent(type, payload),
    });

    const tokenStats = await recordTokenUsage({
      tenant: req.tenant,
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
      executionId: agentResult.executionId,
      duration_ms: agentResult.durationMs,
      usage: tokenStats,
    });
  } catch (err) {
    console.error(`[ChatStream] Error for ${req.tenant.username}:`, err.message);
    sendEvent('error', {
      success: false,
      message: `❌ Error al consultar tu sistema Odoo: ${err.message}`,
    });
  } finally {
    if (!res.writableEnded) res.end();
  }
});

router.delete('/session/:sessionId', requireAuth, (req, res) => {
  clearEphemeralSession(req.tenant.username, String(req.params.sessionId || ''));
  return res.json({ success: true });
});

export default router;
