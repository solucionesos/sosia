import crypto from 'node:crypto';
import OpenAI from 'openai';
import { config } from '../config.js';
import { buildOdooSystemPrompt } from '../utils/promptBuilder.js';
import { hasActionIntent, hasDeleteIntent } from '../utils/odooActions.js';
import { createTenantMcpSession, selectToolsForTurn } from './mcpClient.js';
import {
  COMPOSITE_TOOL_NAMES,
  getCompositeToolDefinitions,
  executeCompositeTool,
} from './compositeTools.js';

const WRITE_CONFIRMATION_TOOLS = new Set([
  'create_record',
  'update_record',
  'delete_record',
  'call_model_method',
  'post_message',
]);

const ACTION_LABELS = {
  create_record: 'Crear registro',
  update_record: 'Actualizar registro',
  delete_record: 'Eliminar registro',
  call_model_method: 'Ejecutar acción / método',
  post_message: 'Publicar nota / mensaje',
};

/**
 * Ephemeral in-memory conversation store (respects Terms & Conditions Section 4:
 * AI answers are NEVER persisted to database and are cleared on logout or TTL expiry).
 */
const sessionStore = new Map();
const pendingActionStore = new Map(); // actionId -> { ...action, createdAt }
const PENDING_ACTION_TTL_MS = 10 * 60 * 1000;

// Periodic cleanup of expired ephemeral sessions & pending actions every 10 minutes
setInterval(() => {
  const cutoff = Date.now() - config.llmSessionTtlMs;
  for (const [key, entry] of sessionStore.entries()) {
    if (entry.updatedAt < cutoff) {
      sessionStore.delete(key);
    }
  }
  const actionCutoff = Date.now() - PENDING_ACTION_TTL_MS;
  for (const [id, act] of pendingActionStore.entries()) {
    if (act.createdAt < actionCutoff) {
      pendingActionStore.delete(id);
    }
  }
}, 10 * 60 * 1000).unref();

export function clearEphemeralSession(username, sessionId) {
  sessionStore.delete(`${username}_${sessionId}`);
}

function getSessionEntry(username, sessionId) {
  const key = `${username}_${sessionId}`;
  const entry = sessionStore.get(key);
  if (!entry) return { messages: [], entities: {} };
  entry.updatedAt = Date.now();
  return {
    messages: entry.messages || [],
    entities: entry.entities || {},
  };
}

function saveSessionEntry(username, sessionId, messages, entities = {}) {
  const key = `${username}_${sessionId}`;
  // Keep sliding window of last N messages (matching Window Buffer Memory contextWindowLength = 50)
  const trimmed = messages.slice(-config.llmMemoryWindow);
  sessionStore.set(key, { messages: trimmed, entities, updatedAt: Date.now() });
}

function recordEntity(map, model, id, label) {
  const numId = Number(id);
  const text = String(label || '').trim();
  if (!Number.isFinite(numId) || numId <= 0 || !text) return;
  if (!map[model]) map[model] = new Map();
  map[model].set(numId, text.slice(0, 90));
}

function captureEntitiesFromToolOutput(parsedArgs, toolOutput, turnEntities, lineEntities) {
  let parsed;
  try {
    parsed = JSON.parse(String(toolOutput));
  } catch {
    return;
  }
  const rows = Array.isArray(parsed?.records)
    ? parsed.records
    : Array.isArray(parsed?.groups)
      ? parsed.groups
      : [];
  if (rows.length === 0) return;

  const model = parsedArgs?.model || '';
  const isLineModel =
    model === 'account.move.line' || model === 'sale.order.line' || model === 'purchase.order.line';

  for (const row of rows.slice(0, 30)) {
    if (!row || typeof row !== 'object') continue;
    if (model === 'res.partner' && row.id) {
      recordEntity(turnEntities, 'res.partner', row.id, row.name || row.display_name);
    } else if (model === 'product.product' && row.id) {
      recordEntity(turnEntities, 'product.product', row.id, row.display_name || row.name);
    }

    if (Array.isArray(row.partner_id) && row.partner_id.length >= 2) {
      recordEntity(isLineModel ? lineEntities : turnEntities, 'res.partner', row.partner_id[0], row.partner_id[1]);
    }
    if (Array.isArray(row.product_id) && row.product_id.length >= 2) {
      recordEntity(isLineModel ? lineEntities : turnEntities, 'product.product', row.product_id[0], row.product_id[1]);
    }
  }
}

function formatSessionEntitiesSummary(entities = {}) {
  const parts = [];
  for (const model of ['res.partner', 'product.product']) {
    const entries = Array.isArray(entities[model]) ? entities[model] : [];
    if (entries.length === 0) continue;
    const formatted = entries.slice(0, 12).map(([id, label]) => `${id}="${label}"`).join(', ');
    parts.push(`${model}: [${formatted}]`);
  }
  return parts.join(' | ');
}

/**
 * Executes a single user turn through the OpenAI-compatible LLM + Odoo MCP tools.
 * Supports OpenAI, LM Studio, Ollama, OpenRouter, etc.
 */
export async function runOdooAgentTurn({
  tenant,
  actingUsername,
  memoryNamespace,
  sessionId,
  userMessage,
  onEvent,
}) {
  const startedAt = Date.now();
  const executionId = `exec_${crypto.randomUUID().slice(0, 12)}`;
  const memKey = memoryNamespace || tenant.username;
  const verNum = parseInt(String(tenant.odoo_version || '18').trim(), 10) || 18;

  const model = (tenant.llm_model && tenant.llm_model.trim()) || config.llmDefaultModel;
  const baseURL = (tenant.llm_base_url && tenant.llm_base_url.trim()) || config.llmBaseUrl;
  const apiKey = config.llmApiKey || 'lm-studio'; // LM Studio / local providers accept any non-empty key

  const openai = new OpenAI({ apiKey, baseURL });

  emit(onEvent, 'status', { message: `Conectando con el servidor MCP de ${tenant.company_name}...` });

  const mcpSession = await createTenantMcpSession(tenant);

  // Build version-aware & module-aware system prompt enriched with live MCP metadata
  const sessionEntry = getSessionEntry(memKey, sessionId);
  const priorHistory = sessionEntry.messages;
  const sessionEntitiesSummary = formatSessionEntitiesSummary(sessionEntry.entities);
  const recentTextContext = [
    ...priorHistory.filter((m) => m.role === 'user').slice(-3).map((m) => m.content),
    userMessage,
  ].join(' ');

  const systemPrompt = buildOdooSystemPrompt(tenant, new Date(), {
    enabledModelsMap: mcpSession.meta?.enabledModelsMap || null,
    timeZone: mcpSession.meta?.timeZone || config.timezone,
    odooContextSummary: mcpSession.meta?.odooContextSummary || '',
    currencySummary: mcpSession.meta?.currencySummary || '',
    defaultCurrencyCode: mcpSession.meta?.defaultCurrencyCode || '',
    isMultiCurrency: Boolean(mcpSession.meta?.isMultiCurrency),
    sessionEntitiesSummary,
    userMessage: recentTextContext,
  });

  const turnEntities = {};
  const lineEntities = {};

  const mcpTurnTools = selectToolsForTurn(mcpSession.tools, {
    wantsAction: hasActionIntent(recentTextContext),
    wantsDelete: hasDeleteIntent(recentTextContext),
  });
  const compositeTools = getCompositeToolDefinitions(mcpSession.meta?.enabledModelsMap || null);
  const turnTools = [...compositeTools, ...mcpTurnTools];

  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  let llmIterations = 0;
  let toolCallsCount = 0;
  let finalReply = '';
  let pendingAction = null;
  const sources = [];
  const errorCounts = new Map();
  const identicalCallsSeen = new Set();
  let consecutiveErrorIters = 0;

  try {
    const workingMessages = [
      { role: 'system', content: systemPrompt },
      ...priorHistory,
      { role: 'user', content: userMessage },
    ];

    for (let iter = 0; iter < config.llmMaxIterations; iter++) {
      llmIterations += 1;
      emit(onEvent, 'status', {
        message: iter === 0 ? 'Analizando tu consulta con IA...' : `Procesando datos de Odoo (paso ${iter + 1})...`,
      });

      const completion = await openai.chat.completions.create({
        model,
        messages: workingMessages,
        ...(turnTools.length > 0 ? { tools: turnTools, tool_choice: 'auto' } : {}),
      });

      if (completion.usage) {
        const p = Number(completion.usage.prompt_tokens || 0);
        const c = Number(completion.usage.completion_tokens || 0);
        const t = Number(completion.usage.total_tokens || p + c);
        promptTokens += p;
        completionTokens += c;
        totalTokens += t;
      }

      const assistantMsg = completion.choices?.[0]?.message;
      if (!assistantMsg) {
        finalReply = 'No se recibió respuesta del modelo de IA.';
        break;
      }

      const toolCalls = assistantMsg.tool_calls || [];

      if (toolCalls.length === 0) {
        finalReply = assistantMsg.content || '';
        break;
      }

      // Append assistant message with tool_calls
      workingMessages.push({
        role: 'assistant',
        content: assistantMsg.content || null,
        tool_calls: toolCalls,
      });

      // Execute each tool call (composite, write-confirmation gate, or MCP)
      let iterHadSuccess = false;
      let iterHadError = false;

      for (const tc of toolCalls) {
        toolCallsCount += 1;
        const toolName = tc.function?.name || 'unknown_tool';
        let parsedArgs = {};
        try {
          parsedArgs = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
        } catch {
          parsedArgs = {};
        }

        // Feature #6: Visual Confirmation Gate for critical mutating actions in Odoo
        if (WRITE_CONFIRMATION_TOOLS.has(toolName)) {
          const actionId = `act_${crypto.randomUUID().slice(0, 12)}`;
          const previewFields = buildActionPreviewFields(toolName, parsedArgs);
          const actionPayload = {
            actionId,
            toolName,
            actionLabel: ACTION_LABELS[toolName] || toolName,
            model: parsedArgs.model || 'odoo',
            method: parsedArgs.method || null,
            previewFields,
            expiresAt: new Date(Date.now() + PENDING_ACTION_TTL_MS).toISOString(),
          };
          pendingActionStore.set(actionId, {
            ...actionPayload,
            args: parsedArgs,
            actingUsername: actingUsername || tenant.username,
            targetTenantId: tenant.id,
            memoryNamespace: memKey,
            sessionId,
            createdAt: Date.now(),
          });
          pendingAction = actionPayload;
          emit(onEvent, 'pending_action', actionPayload);
          finalReply =
            `⚠️ **Confirmación requerida antes de ejecutar en Odoo**\n\n` +
            `Se preparó la operación **${actionPayload.actionLabel}** sobre \`${actionPayload.model}\`. ` +
            `Revisa los datos en la tarjeta de confirmación inferior y presiona **Confirmar y ejecutar** para aplicarla, o **Cancelar** para descartarla.`;
          break;
        }

        // Feature #3: Circuit Breaker — stop duplicate calls & repeated identical errors immediately
        const callSignature = `${toolName}|${JSON.stringify(parsedArgs)}`;
        if (identicalCallsSeen.has(callSignature)) {
          iterHadError = true;
          workingMessages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: JSON.stringify({
              error: true,
              code: 'CIRCUIT_BREAKER_DUPLICATE_CALL',
              message:
                'Esta misma consulta ya fue ejecutada en este turno. No la repitas; usa una herramienta distinta o responde directamente al usuario con los datos ya obtenidos.',
            }),
          });
          continue;
        }
        identicalCallsSeen.add(callSignature);

        const modelHint = parsedArgs.model ? ` (${parsedArgs.model})` : '';
        emit(onEvent, 'tool_call', {
          tool: toolName,
          model: parsedArgs.model || null,
          message: COMPOSITE_TOOL_NAMES.has(toolName)
            ? `Ejecutando consulta optimizada: ${toolName}`
            : `Consultando Odoo: ${toolName}${modelHint}`,
        });

        let toolOutput;
        let sourceEntry = null;
        try {
          if (COMPOSITE_TOOL_NAMES.has(toolName)) {
            // Feature #1: High-level deterministic composite semantic tool
            const compRes = await executeCompositeTool(toolName, parsedArgs, {
              mcpSession,
              verNum,
              timeZone: mcpSession.meta?.timeZone || config.timezone,
              enabledModelsMap: mcpSession.meta?.enabledModelsMap || null,
            });
            toolOutput = compRes.output;
            sourceEntry = {
              tool: toolName,
              model: 'compuesto',
              summary: compRes.summary || toolName,
              count: Number(compRes.count || 0),
              ok: true,
            };
            if (compRes.entities) {
              for (const [m, entries] of Object.entries(compRes.entities)) {
                for (const [eid, elabel] of entries) {
                  recordEntity(lineEntities, m, eid, elabel);
                }
              }
            }
          } else {
            // Deterministic follow-up guardrail: if user asks about "estas/esas unidades" / "anterior tabla"
            // and the LLM queries account.move.line / sale.order.line without product_id or partner_id,
            // inject the exact IDs resolved in the previous turn so unrelated rows are never mixed in.
            const isFollowUpRef =
              /\b(estas|esas|dichas|mismas|esos|estos|anterior|tabla|agrega|anade|añade|incluye|detalla|desglosa|de\s+eso|de\s+esto)\b/i.test(
                userMessage
              );
            if (
              isFollowUpRef &&
              (toolName === 'search_records' || toolName === 'aggregate_records') &&
              (parsedArgs.model === 'account.move.line' || parsedArgs.model === 'sale.order.line')
            ) {
              const dom = Array.isArray(parsedArgs.domain) ? [...parsedArgs.domain] : [];
              let modified = false;

              if (
                Array.isArray(sessionEntry.entities['product.product']) &&
                sessionEntry.entities['product.product'].length > 0 &&
                !dom.some((c) => Array.isArray(c) && (c[0] === 'product_id' || String(c[0]).startsWith('product_id.')))
              ) {
                dom.push(['product_id', 'in', sessionEntry.entities['product.product'].map(([id]) => id)]);
                modified = true;
              }

              const partnerField = parsedArgs.model === 'sale.order.line' ? 'order_partner_id' : 'partner_id';
              if (
                Array.isArray(sessionEntry.entities['res.partner']) &&
                sessionEntry.entities['res.partner'].length > 0 &&
                !dom.some(
                  (c) =>
                    Array.isArray(c) &&
                    (c[0] === 'partner_id' ||
                      c[0] === 'order_partner_id' ||
                      String(c[0]).startsWith('partner_id.') ||
                      String(c[0]).startsWith('order_partner_id.'))
                )
              ) {
                dom.push([partnerField, 'in', sessionEntry.entities['res.partner'].map(([id]) => id)]);
                modified = true;
              }

              if (modified) {
                parsedArgs = { ...parsedArgs, domain: dom };
              }
            }

            toolOutput = await mcpSession.callTool(toolName, parsedArgs);
            captureEntitiesFromToolOutput(parsedArgs, toolOutput, turnEntities, lineEntities);
            sourceEntry = summarizeMcpSource(toolName, parsedArgs, toolOutput);
          }
        } catch (toolErr) {
          toolOutput = JSON.stringify({
            error: true,
            message: toolErr.message || 'Error ejecutando herramienta MCP',
          });
          sourceEntry = {
            tool: toolName,
            model: parsedArgs.model || 'odoo',
            summary: toolErr.message || 'Error MCP',
            count: 0,
            ok: false,
          };
        }

        if (sourceEntry) sources.push(sourceEntry);

        // Circuit breaker tracking for repeated errors
        const errInfo = parseToolError(toolOutput);
        if (errInfo) {
          iterHadError = true;
          const errSig = `${toolName}|${parsedArgs.model || ''}|${errInfo.slice(0, 80)}`;
          const prevCount = (errorCounts.get(errSig) || 0) + 1;
          errorCounts.set(errSig, prevCount);
          if (prevCount >= 2) {
            toolOutput = JSON.stringify({
              error: true,
              code: 'CIRCUIT_BREAKER_REPEATED_ERROR',
              message: `Error repetido (${prevCount}x) en ${toolName}: ${errInfo}. Detén los reintentos con esta sintaxis; usa una herramienta compuesta (resumen_cliente_360, ventas_producto_cliente, cartera_edades, tendencia_top_productos) o informa el límite al usuario.`,
            });
          }
        } else {
          iterHadSuccess = true;
        }

        workingMessages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: String(toolOutput),
        });
      }

      if (pendingAction) {
        break;
      }

      if (iterHadError && !iterHadSuccess) {
        consecutiveErrorIters += 1;
        if (consecutiveErrorIters >= 3) {
          finalReply =
            '⚠️ Se detuvo la consulta automáticamente tras 3 intentos fallidos consecutivos contra Odoo para proteger tu cupo de tokens. Verifica los permisos MCP o intenta reformular la pregunta con un rango de fechas concreto.';
          break;
        }
      } else {
        consecutiveErrorIters = 0;
      }
    }

    if (!finalReply) {
      finalReply =
        '⚠️ Se alcanzó el límite máximo de iteraciones al consultar Odoo. Intenta especificar un rango de fechas o filtro más concreto.';
    } else {
      // Guard against occasional gpt-4o-mini currency symbol hallucinations (e.g. ₦ Naira instead of $ COP)
      finalReply = finalReply.replace(/\u20A6/g, '$');
    }

    // Fallback token estimation if the LLM provider (e.g. local LM Studio) omitted usage stats
    if (totalTokens === 0 && (userMessage || finalReply)) {
      promptTokens = Math.ceil((userMessage.length + 350) / 4);
      completionTokens = Math.ceil(finalReply.length / 4);
      totalTokens = promptTokens + completionTokens;
      if (llmIterations === 0) llmIterations = 1;
    }

    // Store only clean user + final assistant text plus compact resolved entity IDs in ephemeral memory
    const updatedEntities = { ...sessionEntry.entities };
    for (const model of ['res.partner', 'product.product']) {
      // Prefer exact IDs that matched transactional lines over broad search candidates
      const preferred = lineEntities[model]?.size ? lineEntities[model] : turnEntities[model];
      if (preferred && preferred.size > 0) {
        updatedEntities[model] = [...preferred.entries()].slice(0, 12);
      }
    }

    const updatedHistory = [
      ...priorHistory,
      { role: 'user', content: userMessage },
      { role: 'assistant', content: finalReply },
    ];
    saveSessionEntry(memKey, sessionId, updatedHistory, updatedEntities);

    return {
      executionId,
      output: finalReply,
      sources,
      pendingAction,
      llmModel: model,
      llmIterations,
      toolCallsCount,
      promptTokens,
      completionTokens,
      totalTokens,
      durationMs: Date.now() - startedAt,
    };
  } finally {
    await mcpSession.close();
  }
}

export async function confirmPendingAction({ actionId, actingUsername, resolveTenantById }) {
  const act = pendingActionStore.get(actionId);
  if (!act) {
    return { ok: false, status: 404, message: 'La acción pendiente expiró o ya fue procesada.' };
  }
  if (act.actingUsername !== actingUsername) {
    return { ok: false, status: 403, message: 'No tienes permiso para confirmar esta acción.' };
  }
  pendingActionStore.delete(actionId);

  const tenant = await resolveTenantById(act.targetTenantId);
  if (!tenant) {
    return { ok: false, status: 404, message: 'Tenant no encontrado.' };
  }

  const mcpSession = await createTenantMcpSession(tenant);
  try {
    const rawResult = await mcpSession.callTool(act.toolName, act.args);
    const errMsg = parseToolError(rawResult);
    const parsed = safeJson(rawResult);
    const createdId = parsed?.id || parsed?.record_id || parsed?.result?.id || null;
    const summary = errMsg
      ? `❌ Error al ejecutar **${act.actionLabel}** en \`${act.model}\`: ${errMsg}`
      : `✅ Acción **${act.actionLabel}** ejecutada correctamente en \`${act.model}\`${createdId ? ` (ID: **${createdId}**)` : ''}.`;

    const entry = getSessionEntry(act.memoryNamespace, act.sessionId);
    saveSessionEntry(
      act.memoryNamespace,
      act.sessionId,
      [...entry.messages, { role: 'assistant', content: summary }],
      entry.entities
    );

    return {
      ok: !errMsg,
      status: errMsg ? 400 : 200,
      message: summary,
      result: parsed || rawResult,
    };
  } finally {
    await mcpSession.close();
  }
}

export function cancelPendingAction({ actionId, actingUsername }) {
  const act = pendingActionStore.get(actionId);
  if (!act) {
    return { ok: false, status: 404, message: 'La acción ya no está pendiente.' };
  }
  if (act.actingUsername !== actingUsername) {
    return { ok: false, status: 403, message: 'No tienes permiso para cancelar esta acción.' };
  }
  pendingActionStore.delete(actionId);
  return { ok: true, status: 200, message: `✖️ Acción **${act.actionLabel}** sobre \`${act.model}\` cancelada.` };
}

function safeJson(str) {
  try {
    return typeof str === 'string' ? JSON.parse(str) : str;
  } catch {
    return null;
  }
}

function parseToolError(toolOutput) {
  const parsed = safeJson(toolOutput);
  if (parsed && parsed.error) {
    return String(parsed.message || parsed.code || 'Error MCP');
  }
  return null;
}

function summarizeMcpSource(toolName, args, toolOutput) {
  const parsed = safeJson(toolOutput);
  const model = args?.model || 'odoo';
  if (parsed?.error) {
    return { tool: toolName, model, summary: String(parsed.message || 'Error').slice(0, 80), count: 0, ok: false };
  }
  if (Array.isArray(parsed?.records)) {
    const tot = parsed.total ?? parsed.records.length;
    return { tool: toolName, model, summary: `${parsed.records.length} de ${tot} registros`, count: parsed.records.length, ok: true };
  }
  if (Array.isArray(parsed?.groups)) {
    return { tool: toolName, model, summary: `${parsed.groups.length} grupos agregados`, count: parsed.groups.length, ok: true };
  }
  return { tool: toolName, model, summary: 'Consulta ejecutada', count: 1, ok: true };
}

function buildActionPreviewFields(toolName, args = {}) {
  const rows = [];
  if (args.model) rows.push({ label: 'Modelo Odoo', value: String(args.model) });
  if (args.method) rows.push({ label: 'Método', value: String(args.method) });
  if (args.record_id) rows.push({ label: 'ID Registro', value: String(args.record_id) });
  if (Array.isArray(args.record_ids) && args.record_ids.length) {
    rows.push({ label: 'IDs Registros', value: args.record_ids.join(', ') });
  }
  const vals = args.values && typeof args.values === 'object' ? args.values : null;
  if (vals) {
    for (const [k, v] of Object.entries(vals).slice(0, 10)) {
      const formatted = typeof v === 'object' ? JSON.stringify(v).slice(0, 140) : String(v);
      rows.push({ label: k, value: formatted });
    }
  }
  if (args.body) rows.push({ label: 'Mensaje', value: String(args.body).slice(0, 180) });
  if (rows.length === 0) rows.push({ label: 'Acción', value: toolName });
  return rows;
}

function emit(onEvent, type, payload) {
  if (typeof onEvent === 'function') {
    try {
      onEvent(type, payload);
    } catch {
      // ignore stream write errors if client disconnected
    }
  }
}
