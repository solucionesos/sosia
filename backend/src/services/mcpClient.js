import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { config } from '../config.js';
import {
  buildRelaxedSearchDomain,
  extractInvalidFieldFromError,
  normalizeOpenAiToolSchema,
  sanitizeMcpToolArgs,
} from '../utils/odooGuardrails.js';

/**
 * 5-minute per-tenant metadata cache storing `enabledModelsMap`, `timeZone`, and `odooContextSummary`
 * so we never waste LLM iterations or repeated round-trips discovering enabled MCP models.
 */
const tenantMcpMetaCache = new Map();
const META_CACHE_TTL_MS = 5 * 60 * 1000;

const COMPACT_TOOL_DESCRIPTIONS = {
  search_records: 'Search Odoo records. Pass model, domain, fields, limit (<=100), offset, order.',
  aggregate_records: 'Server-side Odoo totals/counts/groupby. Pass model, groupby, aggregates, domain, order, limit.',
  get_record: 'Get one Odoo record by record_id with specific fields.',
  get_fields: 'Describe Odoo model fields (only use for unknown x_* custom fields).',
  create_record: 'Create an Odoo record. Pass model and values.',
  update_record: 'Update an Odoo record by record_id and values.',
  delete_record: 'Delete an Odoo record by record_id (requires explicit user confirmation).',
  call_model_method: 'Call a public Odoo model method (e.g. action_confirm, action_post, send_mail).',
  post_message: 'Post a chatter note (subtype="note") or customer comment (subtype="comment").',
};

const READ_TOOLS = new Set(['aggregate_records', 'search_records', 'get_record', 'get_fields']);
const WRITE_TOOLS = new Set(['create_record', 'update_record', 'call_model_method', 'post_message']);

const COMPACT_PROP_HINTS = {
  model: 'Odoo model e.g. sale.order',
  domain: 'JSON array e.g. [["state","=","sale"]]',
  fields: 'Array of field names',
  groupby: 'Array e.g. ["state"] or ["date_order:month"]',
  aggregates: 'Array "field:op" e.g. ["amount_total:sum"]',
  limit: 'Max rows (1-100)',
  order: 'e.g. "amount_total desc"',
};

function compactToolSchema(schema) {
  const clean = normalizeOpenAiToolSchema(schema);
  if (clean && clean.properties && typeof clean.properties === 'object') {
    for (const [k, prop] of Object.entries(clean.properties)) {
      if (prop && typeof prop === 'object') {
        if (COMPACT_PROP_HINTS[k]) {
          prop.description = COMPACT_PROP_HINTS[k];
        } else if (prop.description && prop.description.length > 50) {
          delete prop.description;
        }
      }
    }
  }
  return clean;
}

/**
 * Selects only the MCP tools needed for the current turn, drastically reducing per-iteration token usage.
 */
export function selectToolsForTurn(allTools, { wantsAction = false, wantsDelete = false } = {}) {
  if (!Array.isArray(allTools) || allTools.length === 0) return [];
  const filtered = allTools.filter((t) => {
    const name = t?.function?.name || '';
    if (READ_TOOLS.has(name)) return true;
    if (wantsAction && WRITE_TOOLS.has(name)) return true;
    if (wantsAction && wantsDelete && name === 'delete_record') return true;
    return false;
  });
  return filtered.length > 0 ? filtered : allTools;
}
export function invalidateTenantMcpCache(tenantId) {
  for (const key of tenantMcpMetaCache.keys()) {
    if (key.startsWith(`${tenantId}:`)) {
      tenantMcpMetaCache.delete(key);
    }
  }
}

/**
 * Connects to a tenant's Odoo MCP server (Streamable HTTP with SSE fallback),
 * discovers enabled models & timezone context, and provides guarded, self-healing tool execution.
 */
export async function createTenantMcpSession(tenant) {
  const endpoint = String(tenant.mcp_endpoint || '').trim();
  if (!endpoint) {
    throw new Error('Este usuario no tiene configurado un endpoint MCP de Odoo.');
  }

  const verNum = parseInt(String(tenant.odoo_version || '18').trim(), 10) || 18;
  const bearerToken = String(tenant.mcp_token || config.defaultMcpBearerToken || '').trim();
  const headers = bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {};
  const url = new URL(endpoint);

  const client = new Client(
    { name: 'sosia-odoo-agent', version: '2.0.0' },
    { capabilities: {} }
  );

  let connected = false;
  let lastError = null;

  // 1. Try Streamable HTTP transport first
  try {
    const transport = new StreamableHTTPClientTransport(url, {
      requestInit: { headers },
    });
    await withTimeout(client.connect(transport), config.mcpTimeoutMs, 'MCP StreamableHTTP connect');
    connected = true;
  } catch (err) {
    lastError = err;
  }

  // 2. Fallback to legacy SSE transport
  if (!connected) {
    try {
      const sseTransport = new SSEClientTransport(url, {
        requestInit: { headers },
      });
      await withTimeout(client.connect(sseTransport), config.mcpTimeoutMs, 'MCP SSE connect');
      connected = true;
    } catch (sseErr) {
      throw new Error(
        `No se pudo conectar al servidor MCP de Odoo (${endpoint}): ${lastError?.message || sseErr.message}`
      );
    }
  }

  const toolsResponse = await withTimeout(
    client.listTools(),
    config.mcpTimeoutMs,
    'MCP listTools'
  );

  const mcpTools = toolsResponse?.tools || [];
  const toolNamesSet = new Set(mcpTools.map((t) => t.name));

  // Fetch or reuse cached MCP metadata (enabled models + Odoo user timezone)
  const meta = await getOrFetchTenantMeta(client, tenant, endpoint, toolNamesSet);

  const openaiTools = mcpTools.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: COMPACT_TOOL_DESCRIPTIONS[tool.name] || tool.description || `Odoo MCP tool: ${tool.name}`,
      parameters: compactToolSchema(tool.inputSchema),
    },
  }));

  return {
    tools: openaiTools,
    meta,
    async callTool(name, rawArgs) {
      const sanitizedArgs = sanitizeMcpToolArgs(name, rawArgs, {
        verNum,
        enabledModelsMap: meta.enabledModelsMap,
        isMultiCurrency: Boolean(meta.isMultiCurrency),
      });

      // Pre-flight permission & model enablement guard
      const preflightErr = checkModelAccessPreflight(name, sanitizedArgs, meta.enabledModelsMap);
      if (preflightErr) {
        return JSON.stringify(preflightErr);
      }

      let result = await withTimeout(
        client.callTool({ name, arguments: sanitizedArgs }),
        config.mcpTimeoutMs,
        `MCP callTool(${name})`
      );

      // Self-healing retry: if search_records / get_record failed due to a missing optional field in `fields`,
      // strip the invalid field and retry automatically (up to 3 times) in the same turn!
      let retries = 0;
      while (
        result?.isError &&
        retries < 3 &&
        (name === 'search_records' || name === 'get_record') &&
        Array.isArray(sanitizedArgs.fields)
      ) {
        const errText = extractTextContent(result);
        const badField = extractInvalidFieldFromError(errText);
        if (!badField || !sanitizedArgs.fields.includes(badField)) break;

        sanitizedArgs.fields = sanitizedArgs.fields.filter((f) => f !== badField);
        retries += 1;
        result = await withTimeout(
          client.callTool({ name, arguments: sanitizedArgs }),
          config.mcpTimeoutMs,
          `MCP retry callTool(${name})`
        );
      }

      // Smart zero-result fuzzy fallback: if search_records or aggregate_records returned 0 rows/groups
      // (e.g. multi-word name, product variant attributes, or in_invoice vs out_invoice confusion), retry once.
      if (
        (name === 'search_records' || name === 'aggregate_records') &&
        !result?.isError &&
        isEmptySearchResult(result)
      ) {
        const relaxedDomain = buildRelaxedSearchDomain(sanitizedArgs.model, sanitizedArgs.domain);
        if (relaxedDomain) {
          const fallbackArgs = { ...sanitizedArgs, domain: relaxedDomain };
          const fallbackRes = await withTimeout(
            client.callTool({ name, arguments: fallbackArgs }),
            config.mcpTimeoutMs,
            `MCP fuzzy fallback(${name})`
          ).catch(() => null);
          if (fallbackRes && !fallbackRes.isError && !isEmptySearchResult(fallbackRes)) {
            result = fallbackRes;
          }
        }
      }

      return formatMcpToolResult(name, sanitizedArgs, result, verNum);
    },
    async close() {
      try {
        await client.close();
      } catch {
        // ignore close errors
      }
    },
  };
}

async function getOrFetchTenantMeta(client, tenant, endpoint, toolNamesSet) {
  const cacheKey = `${tenant.id || tenant.username}:${endpoint}`;
  const cached = tenantMcpMetaCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < META_CACHE_TTL_MS) {
    return cached;
  }

  const enabledModelsMap = new Map();
  let timeZone = config.timezone || 'America/Bogota';
  let odooContextSummary = '';
  let contextCurrencyHint = '';

  const promises = [];

  if (toolNamesSet.has('list_models')) {
    promises.push(
      withTimeout(client.callTool({ name: 'list_models', arguments: {} }), 15000, 'MCP list_models')
        .then((res) => {
          const models = res?.structuredContent?.models;
          if (Array.isArray(models)) {
            for (const m of models) {
              if (m?.model) {
                enabledModelsMap.set(m.model, {
                  name: m.name || m.model,
                  operations: m.operations || { read: true },
                });
              }
            }
          }
        })
        .catch(() => {})
    );
  }

  if (toolNamesSet.has('get_current_context')) {
    promises.push(
      withTimeout(
        client.callTool({ name: 'get_current_context', arguments: {} }),
        15000,
        'MCP get_current_context'
      )
        .then((res) => {
          const txt = extractTextContent(res);
          const tzMatch = txt.match(/Timezone:\s*([A-Za-z0-9_+-/]+)/i);
          if (tzMatch && tzMatch[1] && tzMatch[1] !== 'False' && tzMatch[1] !== 'None') {
            timeZone = tzMatch[1].trim();
          }
          const compMatch = txt.match(/Active company:\s*([^\n]+)/i);
          if (compMatch) {
            odooContextSummary = `Compañía activa en Odoo: ${compMatch[1].trim()}`;
          }
          const curMatch = txt.match(/Currency:\s*([A-Z]{3})/i);
          if (curMatch && curMatch[1]) {
            contextCurrencyHint = curMatch[1].toUpperCase();
          }
        })
        .catch(() => {})
    );
  }

  if (promises.length > 0) {
    await Promise.all(promises);
  }

  // Auto-detect company base currency & active/used currencies (cached 5 min, 0 LLM tokens)
  const currencyMeta = await detectTenantCurrencies(client, enabledModelsMap, toolNamesSet, contextCurrencyHint);

  const entry = {
    enabledModelsMap,
    timeZone,
    odooContextSummary,
    ...currencyMeta,
    fetchedAt: Date.now(),
  };
  tenantMcpMetaCache.set(cacheKey, entry);
  return entry;
}

function extractMany2oneLabel(val) {
  if (Array.isArray(val) && val.length >= 2) return String(val[1] || '').trim();
  if (typeof val === 'string') return val.trim();
  return '';
}

async function detectTenantCurrencies(client, enabledModelsMap, toolNamesSet, contextCurrencyHint = '') {
  let defaultCurrencyCode = contextCurrencyHint || '';
  const activeCurrenciesMap = new Map(); // code -> symbol (or '')

  const canRead = (m) => {
    if (!enabledModelsMap || enabledModelsMap.size === 0) return true;
    const info = enabledModelsMap.get(m);
    return Boolean(info && info.operations?.read !== false);
  };

  const jobs = [];

  if (toolNamesSet.has('search_records') && canRead('res.company')) {
    jobs.push(
      withTimeout(
        client.callTool({
          name: 'search_records',
          arguments: { model: 'res.company', domain: [], fields: ['id', 'name', 'currency_id'], limit: 5 },
        }),
        8000,
        'MCP detect res.company currency'
      )
        .then((res) => {
          const recs = res?.structuredContent?.records;
          if (Array.isArray(recs) && recs.length > 0) {
            for (const r of recs) {
              const code = extractMany2oneLabel(r.currency_id).toUpperCase();
              if (code && /^[A-Z]{3}$/.test(code)) {
                if (!defaultCurrencyCode) defaultCurrencyCode = code;
                if (!activeCurrenciesMap.has(code)) activeCurrenciesMap.set(code, '');
              }
            }
          }
        })
        .catch(() => {})
    );
  }

  if (toolNamesSet.has('search_records') && canRead('res.currency')) {
    jobs.push(
      withTimeout(
        client.callTool({
          name: 'search_records',
          arguments: {
            model: 'res.currency',
            domain: [['active', '=', true]],
            fields: ['id', 'name', 'symbol'],
            limit: 15,
          },
        }),
        8000,
        'MCP detect res.currency active'
      )
        .then((res) => {
          const recs = res?.structuredContent?.records;
          if (Array.isArray(recs)) {
            for (const r of recs) {
              const code = String(r.name || '').trim().toUpperCase();
              const sym = String(r.symbol || '').trim();
              if (code && /^[A-Z]{3}$/.test(code)) {
                activeCurrenciesMap.set(code, sym);
              }
            }
          }
        })
        .catch(() => {})
    );
  }

  if (jobs.length > 0) {
    await Promise.all(jobs);
  }

  // Fallback when res.company / res.currency aren't enabled in MCP: inspect recent account.move / sale.order
  if (!defaultCurrencyCode || activeCurrenciesMap.size === 0) {
    const fallbackJobs = [];
    if (toolNamesSet.has('search_records') && canRead('account.move')) {
      fallbackJobs.push(
        withTimeout(
          client.callTool({
            name: 'search_records',
            arguments: {
              model: 'account.move',
              domain: [['state', '=', 'posted']],
              fields: ['id', 'currency_id', 'company_currency_id'],
              order: 'id desc',
              limit: 5,
            },
          }),
          8000,
          'MCP fallback detect account.move currency'
        )
          .then((res) => {
            const recs = res?.structuredContent?.records;
            if (Array.isArray(recs)) {
              for (const r of recs) {
                const compCur = extractMany2oneLabel(r.company_currency_id).toUpperCase();
                const docCur = extractMany2oneLabel(r.currency_id).toUpperCase();
                if (compCur && /^[A-Z]{3}$/.test(compCur)) {
                  if (!defaultCurrencyCode) defaultCurrencyCode = compCur;
                  if (!activeCurrenciesMap.has(compCur)) activeCurrenciesMap.set(compCur, '');
                }
                if (docCur && /^[A-Z]{3}$/.test(docCur) && !activeCurrenciesMap.has(docCur)) {
                  activeCurrenciesMap.set(docCur, '');
                }
              }
            }
          })
          .catch(() => {})
      );
    }

    if (toolNamesSet.has('aggregate_records') && canRead('sale.order')) {
      fallbackJobs.push(
        withTimeout(
          client.callTool({
            name: 'aggregate_records',
            arguments: {
              model: 'sale.order',
              domain: [],
              groupby: ['currency_id'],
              limit: 10,
            },
          }),
          8000,
          'MCP fallback detect sale.order currencies'
        )
          .then((res) => {
            const groups = res?.structuredContent?.groups;
            if (Array.isArray(groups)) {
              for (const g of groups) {
                const code = extractMany2oneLabel(g.currency_id).toUpperCase();
                if (code && /^[A-Z]{3}$/.test(code)) {
                  if (!defaultCurrencyCode) defaultCurrencyCode = code;
                  if (!activeCurrenciesMap.has(code)) activeCurrenciesMap.set(code, '');
                }
              }
            }
          })
          .catch(() => {})
      );
    }

    if (fallbackJobs.length > 0) {
      await Promise.all(fallbackJobs);
    }
  }

  const currenciesList = Array.from(activeCurrenciesMap.entries()).map(([code, sym]) =>
    sym && sym !== code ? `${code} (${sym})` : code
  );
  if (!defaultCurrencyCode && activeCurrenciesMap.size === 1) {
    defaultCurrencyCode = Array.from(activeCurrenciesMap.keys())[0];
  }
  const isMultiCurrency = activeCurrenciesMap.size > 1;

  let currencySummary = '';
  if (defaultCurrencyCode) {
    const defSym = activeCurrenciesMap.get(defaultCurrencyCode);
    const defLabel = defSym && defSym !== defaultCurrencyCode ? `${defaultCurrencyCode} (${defSym})` : defaultCurrencyCode;
    currencySummary = isMultiCurrency
      ? `Moneda base: ${defLabel} | MULTIMONEDA activa: ${currenciesList.join(', ')}`
      : `Moneda configurada en Odoo: ${defLabel}`;
  } else if (currenciesList.length > 0) {
    currencySummary = `Monedas detectadas en Odoo: ${currenciesList.join(', ')}`;
  }

  return {
    defaultCurrencyCode,
    isMultiCurrency,
    currencySummary,
  };
}

function checkModelAccessPreflight(toolName, args, enabledModelsMap) {
  // Deterministic ERP anti-footgun guardrails regardless of enabledModelsMap:
  if (toolName === 'create_record' && args?.model === 'account.move.line') {
    return {
      error: true,
      code: 'DIRECT_MOVE_LINE_CREATE_FORBIDDEN',
      model: 'account.move.line',
      message:
        'PROHIBIDO usar create_record directamente sobre "account.move.line" (rompe el cuadre contable e impuestos). Usa create_record o update_record sobre "account.move" pasando "invoice_line_ids": [[0, 0, {"product_id": ID, "name": "...", "quantity": CANT, "price_unit": PRECIO}]].',
    };
  }

  if (
    toolName === 'call_model_method' &&
    (args?.method === 'action_invoice_sent' || args?.method === 'action_quotation_send')
  ) {
    return {
      error: true,
      code: 'UI_ONLY_WIZARD_METHOD',
      model: args?.model,
      method: args?.method,
      message: `El método "${args.method}" solo abre una ventana emergente UI y NO envía ningún correo electrónico. Para enviar el correo realmente: (1) si "mail.template" está habilitado, llama call_model_method en "mail.template" con method="send_mail", record_ids=[TEMPLATE_ID], args=[RECORD_ID], kwargs={"force_send": true}; o (2) usa la herramienta "post_message" con subtype="comment", partner_ids=[PARTNER_ID] y (en facturas) update_record {"is_move_sent": true}.`,
    };
  }

  if (!enabledModelsMap || enabledModelsMap.size === 0 || !args?.model) {
    return null;
  }

  const requiredOpByTool = {
    search_records: 'read',
    get_record: 'read',
    aggregate_records: 'read',
    create_record: 'create',
    update_record: 'write',
    post_message: 'write',
    delete_record: 'unlink',
  };

  if (toolName === 'call_model_method') {
    if (!enabledModelsMap.has(args.model)) {
      return {
        error: true,
        code: 'MODEL_NOT_ENABLED_IN_MCP',
        model: args.model,
        message: `El modelo "${args.model}" NO está habilitado en la configuración MCP de este Odoo. Habilita "${args.model}" con permisos [read, write] y la casilla "allow_method_calls" en Odoo MCP.`,
      };
    }
    return null;
  }

  const reqOp = requiredOpByTool[toolName];
  if (!reqOp) return null;

  const modelInfo = enabledModelsMap.get(args.model);
  if (!modelInfo) {
    const purchaseHint =
      args.model === 'purchase.order' || args.model === 'purchase.order.line'
        ? ' Nota: si consultas productos comprados POR un cliente (ventas a ese cliente), usa "account.move.line" (move_id.move_type="out_invoice") o "sale.order.line"; para compras a proveedores usa "account.move" (move_type="in_invoice").'
        : '';
    return {
      error: true,
      code: 'MODEL_NOT_ENABLED_IN_MCP',
      model: args.model,
      message: `El modelo "${args.model}" NO está habilitado en la configuración MCP de este Odoo. Habilita "${args.model}" con permiso [${reqOp}] en Odoo MCP.${purchaseHint} Modelos actualmente habilitados: ${Array.from(enabledModelsMap.keys()).join(', ')}.`,
    };
  }

  if (modelInfo.operations && modelInfo.operations[reqOp] === false) {
    return {
      error: true,
      code: 'OPERATION_NOT_ALLOWED_IN_MCP',
      model: args.model,
      required_permission: reqOp,
      message: `El modelo "${args.model}" está habilitado en MCP pero NO tiene el permiso [${reqOp}] activo. Activa [${reqOp}] para "${args.model}" en la configuración MCP de Odoo.`,
    };
  }

  return null;
}

/**
 * Formats MCP tool output, prioritizing `result.structuredContent` so ALL fields, IDs,
 * and Odoo <= 16 `read_group` totals are returned accurately as structured JSON.
 */
function formatMcpToolResult(toolName, args, result, verNum) {
  if (result?.isError) {
    const errMsg = extractTextContent(result) || 'Error desconocido en herramienta MCP';
    if (args?.model === 'account.analytic.line' && /Invalid field.*project_id/i.test(errMsg)) {
      return JSON.stringify({
        error: true,
        code: 'TIMESHEET_MODULE_NOT_INSTALLED',
        tool: toolName,
        model: 'account.analytic.line',
        message:
          'El módulo Hojas de Horas (hr_timesheet) NO está instalado en este Odoo (account.analytic.line no tiene el campo project_id). No existen registros de horas trabajadas en proyectos/tareas; informa esto directamente al usuario sin reintentar más consultas.',
      });
    }
    return JSON.stringify({
      error: true,
      tool: toolName,
      model: args?.model || null,
      message: errMsg,
    });
  }

  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    const sc = structuredCloneSafe(result.structuredContent);

    // Fix Odoo <= 16 read_group key quirk: Odoo <= 16 stores `amount_total` instead of `amount_total:sum`
    if (toolName === 'aggregate_records' && verNum <= 16 && Array.isArray(sc.groups) && Array.isArray(sc.aggregates)) {
      for (const grp of sc.groups) {
        for (const aggExpr of sc.aggregates) {
          if (typeof aggExpr === 'string' && aggExpr.includes(':')) {
            const [baseField] = aggExpr.split(':');
            if (grp[aggExpr] === undefined && grp[baseField] !== undefined) {
              grp[aggExpr] = grp[baseField];
            }
          }
        }
      }
    }

    return JSON.stringify(sc);
  }

  return extractTextContent(result);
}

function isEmptySearchResult(result) {
  const sc = result?.structuredContent;
  if (sc && typeof sc === 'object') {
    if (Array.isArray(sc.records)) return sc.records.length === 0;
    if (Array.isArray(sc.groups)) return sc.groups.length === 0;
    if (typeof sc.count === 'number') return sc.count === 0;
    if (typeof sc.total_count === 'number') return sc.total_count === 0;
  }
  const txt = extractTextContent(result);
  return /\b0\s+(records?|groups?)\b/i.test(txt) || /no (records|groups) found/i.test(txt);
}

function extractTextContent(result) {
  if (Array.isArray(result?.content)) {
    return result.content
      .map((c) => (c.type === 'text' ? c.text : JSON.stringify(c)))
      .join('\n');
  }
  return JSON.stringify(result ?? {});
}

function structuredCloneSafe(obj) {
  try {
    return structuredClone(obj);
  } catch {
    return JSON.parse(JSON.stringify(obj));
  }
}

function withTimeout(promise, ms, label) {
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timeout (${ms}ms) en ${label}`)), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timer));
}
