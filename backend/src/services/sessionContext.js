/**
 * Ephemeral Session Working Context Manager (Layers 1, 2 & 3):
 * - Tracks resolved Odoo entity IDs across 6 core models (partner, product, sale.order, account.move, project, user).
 * - Tracks active date range (desde / hasta) from prior queries so "en ese mismo periodo" is 100% exact.
 * - Caches the last 2 structured datasets (up to 50 rows each) for instant zero-MCP follow-up operations
 *   (sorting, filtering, charting, summing, or enriching specific rows by ID).
 */

export const TRACKED_ENTITY_MODELS = [
  'res.partner',
  'product.product',
  'sale.order',
  'account.move',
  'project.project',
  'res.users',
];

const MAX_ENTITIES_PER_MODEL = 15;
const MAX_CACHED_DATASETS = 2;
const MAX_ROWS_PER_DATASET = 50;

export function createEmptySessionState() {
  return {
    messages: [],
    entities: {}, // model -> Array<[id, label]>
    activeDateRange: null, // { desde, hasta }
    recentDatasets: [], // Array<{ label, tool, model, rowCount, rows }>
    updatedAt: Date.now(),
  };
}

export function getContextToolDefinition(recentDatasets = []) {
  if (!Array.isArray(recentDatasets) || recentDatasets.length === 0) return [];
  const summary = recentDatasets
    .map((d, i) => `[${i}] ${d.label} (${d.rowCount} filas)`)
    .join('; ');
  return [
    {
      type: 'function',
      function: {
        name: 'consultar_contexto_previo',
        description:
          `Lee directamente los datos estructurados ya obtenidos en turnos anteriores de esta conversación SIN volver a consultar Odoo (0 latencia, 100% coherencia). Úsala cuando el usuario pida filtrar, ordenar, sumar, graficar o reutilizar filas/IDs de una respuesta anterior. Datasets disponibles: ${summary}.`,
        parameters: {
          type: 'object',
          properties: {
            dataset_index: {
              type: 'integer',
              description: '0 para el dataset más reciente, 1 para el penúltimo (por defecto 0).',
            },
          },
        },
      },
    },
  ];
}

export function executeContextLookup(args, sessionEntry) {
  const datasets = Array.isArray(sessionEntry?.recentDatasets) ? sessionEntry.recentDatasets : [];
  const idx = Math.max(0, Math.min(datasets.length - 1, Number(args?.dataset_index) || 0));
  const ds = datasets[idx];
  if (!ds) {
    return {
      output: JSON.stringify({
        found: false,
        message: 'No hay datasets previos cacheados en esta sesión.',
      }),
      summary: 'sin datasets en caché',
      count: 0,
    };
  }
  return {
    output: JSON.stringify({
      found: true,
      dataset_index: idx,
      label: ds.label,
      tool: ds.tool,
      model: ds.model,
      periodo_activo: sessionEntry.activeDateRange || null,
      row_count: ds.rowCount,
      rows: ds.rows,
    }),
    summary: `caché [${idx}] ${ds.label} (${ds.rowCount} filas)`,
    count: ds.rowCount,
  };
}

function safeJson(str) {
  try {
    return typeof str === 'string' ? JSON.parse(str) : str;
  } catch {
    return null;
  }
}

export function addEntityToBucket(bucket, model, id, label) {
  const numId = Number(id);
  const text = String(label || '').trim();
  if (!Number.isFinite(numId) || numId <= 0 || !text) return;
  if (!bucket[model]) bucket[model] = new Map();
  bucket[model].set(numId, text.slice(0, 90));
}

export function extractDateRangeFromArgs(parsedArgs = {}) {
  let desde = null;
  let hasta = null;

  if (parsedArgs.fecha_desde) desde = String(parsedArgs.fecha_desde).slice(0, 10);
  if (parsedArgs.fecha_hasta) hasta = String(parsedArgs.fecha_hasta).slice(0, 10);

  if (Array.isArray(parsedArgs.domain)) {
    for (const clause of parsedArgs.domain) {
      if (!Array.isArray(clause) || clause.length !== 3) continue;
      const [field, op, val] = clause;
      if (typeof val !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(val)) continue;
      if (!/(date|invoice_date|date_order|create_date)/i.test(String(field))) continue;
      const dStr = val.slice(0, 10);
      if (op === '>=' || op === '>') {
        if (!desde || dStr > desde) desde = dStr;
      } else if (op === '<=' || op === '<') {
        if (!hasta || dStr < hasta) hasta = dStr;
      } else if (op === '=') {
        desde = dStr;
        hasta = dStr;
      }
    }
  }

  return desde || hasta ? { desde, hasta } : null;
}

export function extractDateRangeFromOutput(toolOutput) {
  const parsed = safeJson(toolOutput);
  if (!parsed || typeof parsed !== 'object') return null;
  const r = parsed.rango_fechas || parsed.periodo;
  if (r && (r.desde || r.hasta)) {
    return {
      desde: r.desde && /^\d{4}-\d{2}-\d{2}/.test(String(r.desde)) ? String(r.desde).slice(0, 10) : null,
      hasta: r.hasta && /^\d{4}-\d{2}-\d{2}/.test(String(r.hasta)) ? String(r.hasta).slice(0, 10) : null,
    };
  }
  return null;
}

export function captureWorkingContextFromTool({
  toolName,
  parsedArgs,
  toolOutput,
  turnEntities,
  lineEntities,
  capturedDatasets,
  capturedDates,
}) {
  const parsed = safeJson(toolOutput);
  if (!parsed || parsed.error) return;

  // 1. Capture active date range
  const argRange = extractDateRangeFromArgs(parsedArgs);
  const outRange = extractDateRangeFromOutput(parsed);
  if (outRange && (outRange.desde || outRange.hasta)) {
    capturedDates.push(outRange);
  } else if (argRange && (argRange.desde || argRange.hasta)) {
    capturedDates.push(argRange);
  }

  // 2. Capture entities & structured rows from composite tools
  if (toolName === 'resumen_cliente_360' && parsed.cliente?.id) {
    addEntityToBucket(lineEntities, 'res.partner', parsed.cliente.id, parsed.cliente.nombre);
    for (const o of (parsed.ultimos_pedidos || []).slice(0, 10)) {
      if (o.id && o.numero) addEntityToBucket(lineEntities, 'sale.order', o.id, o.numero);
    }
    if (Array.isArray(parsed.ultimos_pedidos) && parsed.ultimos_pedidos.length > 0) {
      capturedDatasets.push({
        label: `Resumen 360 de ${parsed.cliente.nombre}`,
        tool: toolName,
        model: 'sale.order',
        rowCount: parsed.ultimos_pedidos.length,
        rows: parsed.ultimos_pedidos.slice(0, MAX_ROWS_PER_DATASET),
      });
    }
    return;
  }

  if (toolName === 'ventas_producto_cliente' && parsed.cliente?.id) {
    addEntityToBucket(lineEntities, 'res.partner', parsed.cliente.id, parsed.cliente.nombre);
    for (const v of parsed.resumen_por_variante || []) {
      if (v.product_id && v.producto) addEntityToBucket(lineEntities, 'product.product', v.product_id, v.producto);
    }
    if (Array.isArray(parsed.facturas_detalle) && parsed.facturas_detalle.length > 0) {
      capturedDatasets.push({
        label: `Ventas producto a ${parsed.cliente.nombre}`,
        tool: toolName,
        model: 'account.move.line',
        rowCount: parsed.facturas_detalle.length,
        rows: parsed.facturas_detalle.slice(0, MAX_ROWS_PER_DATASET),
      });
    }
    return;
  }

  if (toolName === 'tendencia_top_productos' && Array.isArray(parsed.top_productos)) {
    if (parsed.cliente?.id) {
      addEntityToBucket(lineEntities, 'res.partner', parsed.cliente.id, parsed.cliente.nombre);
    }
    for (const p of parsed.top_productos) {
      if (p.product_id && p.producto) addEntityToBucket(lineEntities, 'product.product', p.product_id, p.producto);
    }
    if (parsed.top_productos.length > 0) {
      capturedDatasets.push({
        label: `Top ${parsed.top_productos.length} productos (${parsed.cliente?.nombre || 'Global'})`,
        tool: toolName,
        model: 'account.move.line',
        rowCount: parsed.top_productos.length,
        rows: parsed.top_productos.slice(0, MAX_ROWS_PER_DATASET),
      });
    }
    return;
  }

  if (toolName === 'cartera_edades' && Array.isArray(parsed.top_15_morosos)) {
    for (const m of parsed.top_15_morosos) {
      if (m.partner_id && m.tercero) addEntityToBucket(turnEntities, 'res.partner', m.partner_id, m.tercero);
    }
    capturedDatasets.push({
      label: `Cartera por edades (${parsed.tipo || 'CxC'})`,
      tool: toolName,
      model: 'account.move',
      rowCount: parsed.top_15_morosos.length,
      rows: parsed.top_15_morosos.slice(0, MAX_ROWS_PER_DATASET),
    });
    return;
  }

  if (toolName === 'analisis_inventario_rentabilidad') {
    const rowsList =
      parsed.productos_sugeridos_recompra ||
      parsed.top_productos_rentables ||
      parsed.mas_vendidos ||
      [];
    for (const p of rowsList.slice(0, 12)) {
      if (p.product_id && p.producto) addEntityToBucket(lineEntities, 'product.product', p.product_id, p.producto);
    }
    if (rowsList.length > 0) {
      capturedDatasets.push({
        label: `Análisis ${parsed.modo || 'inventario'} (${rowsList.length} productos)`,
        tool: toolName,
        model: 'product.product',
        rowCount: rowsList.length,
        rows: rowsList.slice(0, MAX_ROWS_PER_DATASET),
      });
    }
    return;
  }

  // 3. Capture entities & structured rows from standard MCP tools (search_records / aggregate_records)
  const rows = Array.isArray(parsed.records)
    ? parsed.records
    : Array.isArray(parsed.groups)
      ? parsed.groups
      : [];
  if (rows.length === 0) return;

  const model = parsedArgs?.model || '';
  const isLineModel =
    model === 'account.move.line' || model === 'sale.order.line' || model === 'purchase.order.line';
  const targetBucket = isLineModel ? lineEntities : turnEntities;

  for (const row of rows.slice(0, 30)) {
    if (!row || typeof row !== 'object') continue;
    if (TRACKED_ENTITY_MODELS.includes(model) && row.id) {
      addEntityToBucket(turnEntities, model, row.id, row.display_name || row.name);
    }
    if (Array.isArray(row.partner_id) && row.partner_id.length >= 2) {
      addEntityToBucket(targetBucket, 'res.partner', row.partner_id[0], row.partner_id[1]);
    }
    if (Array.isArray(row.product_id) && row.product_id.length >= 2) {
      addEntityToBucket(targetBucket, 'product.product', row.product_id[0], row.product_id[1]);
    }
    if (Array.isArray(row.order_id) && row.order_id.length >= 2) {
      addEntityToBucket(targetBucket, 'sale.order', row.order_id[0], row.order_id[1]);
    }
    if (Array.isArray(row.move_id) && row.move_id.length >= 2) {
      addEntityToBucket(targetBucket, 'account.move', row.move_id[0], row.move_id[1]);
    }
    if (Array.isArray(row.project_id) && row.project_id.length >= 2) {
      addEntityToBucket(targetBucket, 'project.project', row.project_id[0], row.project_id[1]);
    }
    if (Array.isArray(row.user_id) && row.user_id.length >= 2) {
      addEntityToBucket(targetBucket, 'res.users', row.user_id[0], row.user_id[1]);
    }
  }

  // Cache meaningful result datasets (skip trivial 1-row ID lookups on res.partner/product.product)
  const isTrivialLookup =
    (model === 'res.partner' || model === 'product.product') && rows.length <= 1;
  if (!isTrivialLookup) {
    capturedDatasets.push({
      label: `${toolName} en ${model}`,
      tool: toolName,
      model,
      rowCount: rows.length,
      rows: rows.slice(0, MAX_ROWS_PER_DATASET),
    });
  }
}

export function mergeSessionWorkingContext(prevState, { turnEntities, lineEntities, capturedDatasets, capturedDates }) {
  const nextEntities = { ...(prevState?.entities || {}) };

  for (const model of TRACKED_ENTITY_MODELS) {
    const preferred = lineEntities[model]?.size ? lineEntities[model] : turnEntities[model];
    if (preferred && preferred.size > 0) {
      nextEntities[model] = [...preferred.entries()].slice(0, MAX_ENTITIES_PER_MODEL);
    }
  }

  const nextDateRange =
    capturedDates.length > 0 ? capturedDates[capturedDates.length - 1] : prevState?.activeDateRange || null;

  let nextDatasets = Array.isArray(prevState?.recentDatasets) ? [...prevState.recentDatasets] : [];
  if (capturedDatasets.length > 0) {
    const latest = capturedDatasets[capturedDatasets.length - 1];
    nextDatasets = [latest, ...nextDatasets].slice(0, MAX_CACHED_DATASETS);
  }

  return {
    entities: nextEntities,
    activeDateRange: nextDateRange,
    recentDatasets: nextDatasets,
  };
}

export function formatWorkingContextSummary(sessionEntry) {
  if (!sessionEntry) return '';
  const lines = [];

  if (sessionEntry.activeDateRange && (sessionEntry.activeDateRange.desde || sessionEntry.activeDateRange.hasta)) {
    const d = sessionEntry.activeDateRange.desde || '?';
    const h = sessionEntry.activeDateRange.hasta || 'hoy';
    lines.push(`PERIODO ACTIVO EN CONVERSACIÓN ("ese periodo"/"mismas fechas"): desde="${d}" hasta="${h}"`);
  }

  const entityParts = [];
  for (const model of TRACKED_ENTITY_MODELS) {
    const entries = Array.isArray(sessionEntry.entities?.[model]) ? sessionEntry.entities[model] : [];
    if (entries.length === 0) continue;
    const formatted = entries.slice(0, 10).map(([id, label]) => `${id}="${label}"`).join(', ');
    entityParts.push(`${model}: [${formatted}]`);
  }
  if (entityParts.length > 0) {
    lines.push(
      `ENTIDADES ACTIVAS EN ESTA SESIÓN (OBLIGATORIO reutilizar estos IDs exactos en preguntas de seguimiento/enriquecimiento de tablas anteriores): ${entityParts.join(' | ')}`
    );
  }

  const datasets = Array.isArray(sessionEntry.recentDatasets) ? sessionEntry.recentDatasets : [];
  if (datasets.length > 0) {
    const dsList = datasets.map((d, i) => `[${i}] ${d.label} (${d.rowCount} filas)`).join('; ');
    lines.push(
      `DATASETS EN CACHÉ DE SESIÓN: ${dsList}. (Si piden ordenar, filtrar, sumar o graficar la respuesta anterior, usa consultar_contexto_previo SIN reconsultar Odoo).`
    );
  }

  return lines.join('\n');
}
