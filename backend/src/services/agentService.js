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

function getSessionHistory(username, sessionId) {
  const key = `${username}_${sessionId}`;
  const entry = sessionStore.get(key);
  if (!entry) return [];
  entry.updatedAt = Date.now();
  return entry.messages;
}

function saveSessionHistory(username, sessionId, messages) {
  const key = `${username}_${sessionId}`;
  // Keep sliding window of last N messages (matching Window Buffer Memory contextWindowLength = 50)
  const trimmed = messages.slice(-config.llmMemoryWindow);
  sessionStore.set(key, { messages: trimmed, updatedAt: Date.now() });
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
  const priorHistory = getSessionHistory(memKey, sessionId);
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
    userMessage: recentTextContext,
  });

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
          toolOutput = await mcpSession.callTool(toolName, parsedArgs);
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

    // Store only clean user + final assistant text in ephemeral memory window
    const updatedHistory = [
      ...priorHistory,
      { role: 'user', content: userMessage },
      { role: 'assistant', content: finalReply },
    ];
    saveSessionHistory(memKey, sessionId, updatedHistory);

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
