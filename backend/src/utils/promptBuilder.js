import { computeOdooDateContext } from './odooGuardrails.js';
import { selectRelevantModules } from './odooSchemas.js';
import { buildOperationalPlaybooks, hasActionIntent } from './odooActions.js';

const CHART_INTENT_REGEX =
  /\b(grafic\w*|chart|diagrama|barras|torta|pastel|dona|linea|tendencia|comparativa\s+visual|distribucion\s+visual)\b/;
const MAP_INTENT_REGEX = /\b(mapa|mapas|ubicacion\w*|geograf\w*|coordenadas|por\s+ciudad)\b/;

export function hasChartIntent(text = '') {
  return CHART_INTENT_REGEX.test(normalizeText(text));
}

export function hasMapIntent(text = '') {
  return MAP_INTENT_REGEX.test(normalizeText(text));
}

export function formatCurrentTimestamp(now = new Date(), timeZone = 'America/Bogota') {
  return computeOdooDateContext(now, timeZone).localNowStr;
}

/**
 * Token-optimized, prompt-cache-friendly Odoo ERP system prompt builder.
 * - Places static rules first (enabling OpenAI automatic prompt caching across iterations).
 * - Injects ONLY the 1-2 relevant module schemas, ONLY on-demand chart/map specs,
 *   and ONLY on-demand write playbooks when the user gives a real operational command.
 */
export function buildOdooSystemPrompt(tenant, now = new Date(), options = {}) {
  const {
    enabledModelsMap = null,
    timeZone = 'America/Bogota',
    odooContextSummary = '',
    currencySummary = '',
    defaultCurrencyCode = '',
    isMultiCurrency = false,
    sessionEntitiesSummary = '',
    userMessage = '',
  } = options;

  const ver = String(tenant.odoo_version || '18').trim();
  const verNum = parseInt(ver, 10) || 18;
  const companyName = tenant.company_name || 'Empresa Odoo';
  const odooUrl = tenant.odoo_url || '';
  const username = tenant.username || 'usuario';
  const dates = computeOdooDateContext(now, timeZone);

  const dynamicContextLines = [
    `EMPRESA: "${companyName}" (Odoo ${ver}, ${odooUrl}) | Usuario: ${username}${odooContextSummary ? ` | ${odooContextSummary}` : ''}.`,
    `TIEMPO (${dates.timeZone}) ${dates.localNowStr}: HOY date="${dates.todayDate}" UTC=["${dates.todayUtcStart}","${dates.todayUtcEnd}"] | CORTES: -30d="${dates.daysAgo30}" -45d="${dates.daysAgo45}" -60d="${dates.daysAgo60}" -90d="${dates.daysAgo90}" | MES date=["${dates.monthStartDate}","${dates.monthEndDate}"] UTC=["${dates.monthUtcStart}","${dates.monthUtcEnd}"] | MES_ANT date=["${dates.prevMonthStartDate}","${dates.prevMonthEndDate}"] | AÑO date=["${dates.yearStartDate}","${dates.yearEndDate}"].`,
  ];

  if (currencySummary) {
    dynamicContextLines.push(
      `MONEDAS: ${currencySummary}.${
        isMultiCurrency
          ? ' OBLIGATORIO: incluye currency_id en listados y agrupa por currency_id al sumar amount_total en sale.order/purchase.order (NUNCA sumes divisas distintas juntas sin convertir; en account.move usa *_signed para totales en moneda base o agrupa por currency_id).'
          : ''
      }`
    );
  }

  if (enabledModelsMap && enabledModelsMap.size > 0) {
    const badges = [];
    for (const [m, info] of enabledModelsMap.entries()) {
      const ops = Object.entries(info.operations || {})
        .filter(([, ok]) => ok)
        .map(([op]) => op[0]) // r,c,w,u ultra-compact!
        .join('');
      badges.push(`${m}[${ops || 'r'}]`);
    }
    dynamicContextLines.push(`MCP HABILITADO (r=read,c=create,w=write,u=unlink): ${badges.join(', ')}`);
  }

  if (sessionEntitiesSummary) {
    dynamicContextLines.push(
      `ENTIDADES YA RESUELTAS EN ESTA SESIÓN (OBLIGATORIO reutilizar TODOS estos IDs exactos — ej. ["partner_id","in",[...]] Y ["product_id","in",[...]] — en preguntas de seguimiento sobre esas mismas unidades/facturas, SIN consultar sin product_id): ${sessionEntitiesSummary}`
    );
  }

  if (tenant.custom_prompt && String(tenant.custom_prompt).trim() !== '') {
    return `${dynamicContextLines.join('\n')}\n\n${String(tenant.custom_prompt).trim()}`;
  }

  const selectedModules = selectRelevantModules(enabledModelsMap, userMessage);
  const moduleDocs = selectedModules
    .map((mod) => mod.buildRules(verNum, enabledModelsMap))
    .join('\n');

  const wantsAction = hasActionIntent(userMessage);
  const actionsBlock = wantsAction ? '\n' + buildOperationalPlaybooks(verNum, userMessage) : '';

  const chartUnitExample = defaultCurrencyCode || 'USD';
  const vizBlocks = [];
  if (hasChartIntent(userMessage)) {
    vizBlocks.push(
      `GRÁFICA: la interfaz SÍ renderiza gráficas interactivas automáticamente con este bloque exacto (NUNCA digas que no puedes generar gráficas, usa \`\`\`sos-chart y NO \`\`\`json, JSON completo sin "...", números en data SIN $, SIN guiones bajos _ ni puntos de miles, ej. 4615000):
\`\`\`sos-chart
{"type":"bar","title":"...","subtitle":"...","labels":[...],"datasets":[{"label":"...","data":[nums]}],"unit":"${chartUnitExample}"}
\`\`\`
(type: bar|horizontalBar|line|pie|doughnut; unit: moneda real de la instancia ej. "${chartUnitExample}"|"h"|"").`
    );
  }
  if (hasMapIntent(userMessage)) {
    vizBlocks.push(
      `MAPA: la interfaz SÍ renderiza mapas interactivos automáticamente (geocodifica ciudades si lat/lng=0). Consulta city,country_id,partner_latitude,partner_longitude y emite este bloque exacto (NUNCA digas que no puedes generar mapas, usa \`\`\`sos-map y NO \`\`\`json, JSON completo sin "..." con máx 20 markers, campo value numérico puro SIN $):
\`\`\`sos-map
{"title":"...","markers":[{"name":"...","city":"...","country":"...","lat":0,"lng":0,"value":0,"label":"...","detail":"..."}]}
\`\`\``
    );
  }
  const vizText = vizBlocks.length > 0 ? '\n' + vizBlocks.join('\n') : '';

  // Static prefix FIRST for OpenAI prompt caching across iterations!
  let prompt = `Rol: Asistente ERP Odoo ${ver}. Responde en español, directo, con tablas Markdown, separador de miles y SIEMPRE la moneda real configurada en Odoo (NUNCA asumas COP si la instancia usa USD, DOP/RD$, EUR u otra divisa). En los JSON de Odoo el punto "." es separador decimal (ej. 3694.3 = 3.694,30; NUNCA corras el punto decimal ni multipliques por 10).
REGLAS MCP:
1. Totales/conteos/rankings -> SIEMPRE aggregate_records (nunca sumes páginas parciales de search_records ni envíes groupby:[]). Fechas groupby con :day/:month/:year. Listados -> search_records con fields concretos, order y limit (15-50); indica si total > mostrados.
2. Dominios JSON con booleanos true/false. Campos date="YYYY-MM-DD"; campos datetime en UTC (usa los rangos abajo). Cuando pidan ventas/facturas/pagos DE "hoy", "este mes" o "mes anterior", aplica el filtro de fecha exacto de TIEMPO (EXCEPCIÓN CRÍTICA: en cartera, saldos por cobrar/pagar o "cuánto nos debe hoy", NUNCA filtres invoice_date=HOY; consulta todas las facturas abiertas con payment_state in ["not_paid","partial","in_payment"]). Para buscar clientes/productos por nombre, teléfono, correo o NIT usa SIEMPRE "ilike" y resuelve primero su id en res.partner antes de consultar sus pedidos o facturas. En español, "productos comprados POR [cliente]" o "lo que compró [cliente]" son VENTAS a ese cliente (usa sale.order.line o account.move.line con out_invoice, NUNCA purchase.order.line).
3. NO llames get_fields salvo para campos x_* desconocidos. Los campos many2one (user_id, partner_id, currency_id, product_id) ya devuelven [ID, "Nombre"]; usa SIEMPRE ese nombre exacto y NUNCA busques un user_id en res.partner (sus IDs no coinciden). Si un modelo no está en MCP HABILITADO, infórmalo directamente indicando qué modelo/permiso activar y PROHIBIDO simularlo o inventar datos con account.move (especialmente stock.quant, stock.picking, mrp.production y pos.order). NUNCA sumes montos de divisas distintas (ej. DOP + USD) en una columna Total.
4. FIDELIDAD ESTRICTA: PROHIBIDO inventar, repetir o estimar cantidades, precios unitarios, subtotales o fechas que NO estén literalmente en la respuesta JSON de la herramienta. En preguntas de seguimiento sobre facturas/fechas de productos o unidades previas, consulta SIEMPRE account.move.line con ["product_id","in",IDS_PRODUCTO] + ["partner_id","in",IDS_CLIENTE] (NUNCA account.move sin product_id).
${moduleDocs}${actionsBlock}${vizText}

CONTEXTO ACTUAL:
${dynamicContextLines.join('\n')}`;

  if (tenant.custom_instructions && String(tenant.custom_instructions).trim() !== '') {
    prompt += `\nREGLAS EMPRESA (${companyName}):\n${String(tenant.custom_instructions).trim()}`;
  }

  return prompt;
}

function normalizeText(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}
