import crypto from 'node:crypto';
import OpenAI from 'openai';
import { config } from '../config.js';
import { buildOdooSystemPrompt } from '../utils/promptBuilder.js';
import { hasActionIntent, hasDeleteIntent } from '../utils/odooActions.js';
import { createTenantMcpSession, selectToolsForTurn } from './mcpClient.js';

/**
 * Ephemeral in-memory conversation store (respects Terms & Conditions Section 4:
 * AI answers are NEVER persisted to database and are cleared on logout or TTL expiry).
 */
const sessionStore = new Map();

// Periodic cleanup of expired ephemeral sessions every 10 minutes
setInterval(() => {
  const cutoff = Date.now() - config.llmSessionTtlMs;
  for (const [key, entry] of sessionStore.entries()) {
    if (entry.updatedAt < cutoff) {
      sessionStore.delete(key);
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
  memoryNamespace,
  sessionId,
  userMessage,
  onEvent,
}) {
  const startedAt = Date.now();
  const executionId = `exec_${crypto.randomUUID().slice(0, 12)}`;
  const memKey = memoryNamespace || tenant.username;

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

  const turnTools = selectToolsForTurn(mcpSession.tools, {
    wantsAction: hasActionIntent(recentTextContext),
    wantsDelete: hasDeleteIntent(recentTextContext),
  });

  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  let llmIterations = 0;
  let toolCallsCount = 0;
  let finalReply = '';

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

      // Execute each MCP tool call
      for (const tc of toolCalls) {
        toolCallsCount += 1;
        const toolName = tc.function?.name || 'unknown_tool';
        let parsedArgs = {};
        try {
          parsedArgs = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
        } catch {
          parsedArgs = {};
        }

        const modelHint = parsedArgs.model ? ` (${parsedArgs.model})` : '';
        emit(onEvent, 'tool_call', {
          tool: toolName,
          model: parsedArgs.model || null,
          message: `Consultando Odoo: ${toolName}${modelHint}`,
        });

        let toolOutput;
        try {
          // Deterministic follow-up guardrail: if user asks about "estas/esas unidades" from the prior turn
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
        } catch (toolErr) {
          toolOutput = JSON.stringify({
            error: true,
            message: toolErr.message || 'Error ejecutando herramienta MCP',
          });
        }

        workingMessages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: String(toolOutput),
        });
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

function emit(onEvent, type, payload) {
  if (typeof onEvent === 'function') {
    try {
      onEvent(type, payload);
    } catch {
      // ignore stream write errors if client disconnected
    }
  }
}
