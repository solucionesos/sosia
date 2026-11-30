import { computeOdooDateContext } from './odooGuardrails.js';
import { selectRelevantModules } from './odooSchemas.js';
import { buildOperationalPlaybooks, hasActionIntent } from './odooActions.js';

export function formatCurrentTimestamp(now = new Date(), timeZone = 'America/Bogota') {
  return computeOdooDateContext(now, timeZone).localNowStr;
}

/**
 * Builds a precision-engineered, version-aware Odoo ERP system prompt covering all 10 modules,
 * enriched with live MCP context (timezone UTC boundaries + exact enabled models & permissions).
 */
export function buildOdooSystemPrompt(tenant, now = new Date(), options = {}) {
  const {
    enabledModelsMap = null,
    timeZone = 'America/Bogota',
    odooContextSummary = '',
    userMessage = '',
  } = options;

  const ver = String(tenant.odoo_version || '18').trim();
  const verNum = parseInt(ver, 10) || 18;
  const companyName = tenant.company_name || 'Empresa Odoo';
  const odooUrl = tenant.odoo_url || '';
  const username = tenant.username || 'usuario';

  const dates = computeOdooDateContext(now, timeZone);

  const headerLines = [
    `Rol: Asistente Gerencial y Operativo ERP Odoo ${ver} de "${companyName}" (${odooUrl}). Usuario: ${username}.`,
    `Fecha/Hora Local (${dates.timeZone}): ${dates.localNowStr}.`,
    `VENTANAS DE TIEMPO EXACTAS PRE-CALCULADAS (ÚSALAS SIEMPRE SIN RECALCULAR):`,
    `- HOY: Campos \`date\` = "${dates.todayDate}" | Campos \`datetime\` (UTC) = ["${dates.todayUtcStart}", "${dates.todayUtcEnd}"]`,
    `- MES ACTUAL: Campos \`date\` = ["${dates.monthStartDate}", "${dates.monthEndDate}"] | Campos \`datetime\` (UTC) = ["${dates.monthUtcStart}", "${dates.monthUtcEnd}"]`,
    `- MES ANTERIOR: Campos \`date\` = ["${dates.prevMonthStartDate}", "${dates.prevMonthEndDate}"] | Campos \`datetime\` (UTC) = ["${dates.prevMonthUtcStart}", "${dates.prevMonthUtcEnd}"]`,
    `- AÑO ACTUAL: Campos \`date\` = ["${dates.yearStartDate}", "${dates.yearEndDate}"] | Campos \`datetime\` (UTC) = ["${dates.yearUtcStart}", "${dates.yearUtcEnd}"]`,
  ];

  if (odooContextSummary) {
    headerLines.push(`Contexto sesión Odoo MCP: ${odooContextSummary}`);
  }

  if (enabledModelsMap && enabledModelsMap.size > 0) {
    const modelBadges = [];
    for (const [m, info] of enabledModelsMap.entries()) {
      const ops = Object.entries(info.operations || {})
        .filter(([, allowed]) => allowed)
        .map(([op]) => op)
        .join(',');
      modelBadges.push(`${m}[${ops || 'read'}]`);
    }
    headerLines.push(`MODELOS HABILITADOS EN MCP PARA ESTA EMPRESA: ${modelBadges.join(', ')}`);
  }

  const header = headerLines.join('\n');

  if (tenant.custom_prompt && String(tenant.custom_prompt).trim() !== '') {
    return `${header}\n\n${String(tenant.custom_prompt).trim()}`;
  }

  const selectedModules = selectRelevantModules(enabledModelsMap, userMessage);
  const moduleDocs = selectedModules
    .map((mod) => mod.buildRules(verNum, enabledModelsMap))
    .join('\n\n');

  const hasWriteModelsEnabled =
    !enabledModelsMap ||
    enabledModelsMap.size === 0 ||
    Array.from(enabledModelsMap.values()).some(
      (info) => info?.operations?.create || info?.operations?.write
    );
  const includeActionsPlaybook = hasActionIntent(userMessage) || hasWriteModelsEnabled;
  const actionsPlaybook = includeActionsPlaybook ? '\n' + buildOperationalPlaybooks(verNum) : '';

  let basePrompt = `${header}

REGLAS INFALIBLES DE EJECUCIÓN MCP (PRECISIÓN 100% EN ODOO ${ver}):
1. **CUÁNDO USAR \`aggregate_records\` VS \`search_records\`**:
   - **TOTALES, SUMAS, CONTEOS, PROMEDIOS, RANKINGS O COMPARATIVAS POR MES/CLIENTE/PRODUCTO/ESTADO**: Usa **SIEMPRE \`aggregate_records\`** en el servidor (\`aggregates: ["campo:sum", "__count"]\`, \`groupby: ["..."]\`). **PROHIBIDO** traer 10 o 25 filas con \`search_records\` y sumarlas manualmente si existen más registros (\`total > limit\`), porque darías una cifra incompleta.
   - Si necesitas un gran total global sin desglose, agrupa por \`["company_id"]\` o por \`["move_type"]\`/\`["state"]\` en \`aggregate_records\` (nunca envíes \`groupby: []\` vacío).
   - En \`groupby\` de fechas usa sufijo explícito: \`:day\`, \`:week\`, \`:month\`, \`:quarter\` o \`:year\` (ej. \`"invoice_date:month"\`, \`"date_order:day"\`).
   - **LISTADOS DETALLADOS DE DOCUMENTOS**: Usa \`search_records\` indicando SIEMPRE \`fields\` explícitos (6 a 10 campos), \`order\` claro (ej. \`"invoice_date desc, id desc"\` o \`"amount_total desc"\`) y \`limit\` adecuado (15–50). En la respuesta JSON revisa \`total\`: si \`total > records.length\`, indícalo claramente (ej. *"Mostrando los primeros 25 de 142 registros"*).
2. **SINTAXIS ESTRICTA DE \`domain\`**:
   - Siempre lista JSON de condiciones \`[["campo", "operador", valor]]\` con booleanos JSON \`true\`/\`false\` sin comillas.
   - Campos relacionales Many2one vienen como \`[id, "Nombre"]\`. Para buscar por texto usa \`["partner_id.name", "ilike", "texto"]\`; por ID exacto usa \`["partner_id", "=", 123]\`.
   - Campos \`date\` (\`invoice_date\`, \`invoice_date_due\`, \`date\`) usan \`"YYYY-MM-DD"\`. Campos \`datetime\` (\`date_order\`, \`date_approve\`, \`date_done\`, \`create_date\`) están en UTC en Odoo: usa SIEMPRE los rangos UTC exactos del encabezado.
3. **CONSULTA DIRECTA EN 1 LLAMADA Y CERO EXPLORACIÓN INNECESARIA**:
   - NO llames \`list_models\` ni \`get_fields\` si el modelo y sus campos ya aparecen abajo. Solo llama \`get_fields\` si necesitas descubrir un campo personalizado \`x_*\` específico.
   - Para ver líneas de un documento conocido por número (ej. factura \`FE2018\`, pedido \`S00018\`, compra \`P0005\`, manufactura \`WH/MO/0001\`), consulta DIRECTAMENTE el modelo de líneas filtrando por \`move_id.name\`, \`order_id.name\` o \`raw_material_production_id.name\` en 1 sola llamada.
4. **GESTIÓN DE MODELOS NO HABILITADOS EN MCP**:
   - Si el usuario pregunta por un módulo cuyo modelo NO está en \`MODELOS HABILITADOS EN MCP\`, NO intentes llamarlo en bucle: verifica si puedes responder con un modelo contable habilitado (ej. compras facturadas en \`account.move\` con \`move_type="in_invoice"\` o tesorería en \`account.move\` con diarios \`bank\`/\`cash\`) e informa amablemente qué modelo técnico y permisos (\`[read]\`, \`[create]\`, \`[write]\`) debe activar en Odoo MCP para habilitar ese módulo completo.

ESQUEMAS Y REGLAS EXACTAS POR MÓDULO (ODOO ${ver}):
${moduleDocs}${actionsPlaybook}`;

  if (tenant.custom_instructions && String(tenant.custom_instructions).trim() !== '') {
    basePrompt += `\n\nREGLAS Y ESPECIALIZACIÓN PROPIA DE ESTA EMPRESA (${companyName}):\n${String(tenant.custom_instructions).trim()}`;
  }

  basePrompt += `\n\nFORMATO DE RESPUESTA EJECUTIVA (TABLAS, GRÁFICAS INTERACTIVAS Y MAPAS):
- Español profesional, directo y sin relleno.
- Verifica cuadrar matemáticamente subtotales, impuestos, notas crédito y totales antes de responder.
- Usa tablas Markdown limpias para múltiples registros o comparativas, con separador de miles y símbolo de moneda correspondiente.
- **GRÁFICAS INTERACTIVAS (\`sos-chart\`)**: Cuando el usuario pida una **gráfica, gráfico, diagrama, distribución, tendencia o comparativa visual**, DEBES incluir un bloque JSON cerrado exactamente con la etiqueta \`\`\`sos-chart (además de una breve tabla o resumen). Formato estricto JSON válido:
\`\`\`sos-chart
{
  "type": "bar",
  "title": "Título descriptivo",
  "subtitle": "Periodo o alcance",
  "labels": ["Etiqueta 1", "Etiqueta 2"],
  "datasets": [{ "label": "Métrica", "data": [100, 200] }],
  "unit": "h"
}
\`\`\`
  * Valores permitidos en \`"type"\`: \`"bar"\`, \`"horizontalBar"\`, \`"line"\` (ideal para tendencias mensuales), \`"pie"\`, \`"doughnut"\`. Los números en \`data\` deben ser numéricos puros (sin comas ni símbolos).
- **MAPAS GEOGRÁFICOS (\`sos-map\`)**: Cuando el usuario pida un **mapa, ubicaciones, distribución geográfica o clientes/ventas por ciudad o país**, consulta \`city,state_id,country_id,partner_latitude,partner_longitude\` en \`res.partner\` (o agrupa por ciudad) y DEBES incluir un bloque JSON cerrado exactamente con la etiqueta \`\`\`sos-map:
\`\`\`sos-map
{
  "title": "Título del mapa",
  "markers": [
    {
      "name": "Nombre cliente o ciudad",
      "city": "Bogotá",
      "country": "Colombia",
      "lat": 4.7110,
      "lng": -74.0721,
      "value": 15000000,
      "label": "15,000,000 COP",
      "detail": "Detalle breve"
    }
  ]
}
\`\`\`
  * Si \`partner_latitude\`/\`partner_longitude\` en Odoo vienen en \`0\`, incluye \`"city"\` y \`"country"\` exactos (el portal geocodifica automáticamente).`;

  return basePrompt;
}
