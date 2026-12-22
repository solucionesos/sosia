/**
 * Compact, high-precision Odoo 14–19+ schema registry for all 10 ERP modules.
 * Designed for minimum prompt token footprint with 100% ORM accuracy.
 */

export const ODOO_MODULES = [
  {
    id: 'contacts',
    models: ['res.partner', 'res.partner.category', 'res.partner.bank'],
    keywords: [
      'contacto', 'contactos', 'cliente', 'clientes', 'proveedor', 'proveedores',
      'nit', 'rut', 'cedula', 'telefono', 'correo', 'ciudad', 'direccion', 'mapa', 'geograf', 'tercero',
    ],
    buildRules: () =>
      `[CONTACTOS res.partner] fields: id,name,vat,email,phone,mobile,street,city,country_id,is_company,customer_rank,supplier_rank,user_id,active.
- Buscar por nombre/teléfono/correo/NIT: usa SIEMPRE "ilike" (NUNCA "="). Si te dan varios teléfonos/NITs/nombres, usa ["phone","in",[...]] o ["vat","in",[...]] en una sola llamada. Para consultar pedidos/facturas de un cliente: 1) busca primero sus IDs en res.partner (sin exigir customer_rank); 2) luego consulta sale.order/account.move con ["partner_id","in",IDS].
- Listados generales: Clientes:[["active","=",true],["customer_rank",">",0]] | Proveedores:[["active","=",true],["supplier_rank",">",0]] | NIT:["vat","ilike","NUM_SIN_DV"].
- PROHIBIDO credit/debit (store=False) y PROHIBIDO customer_rank:sum (es frecuencia, NO conteo). Contar clientes/ciudad: aggregate_records en res.partner groupby=["city"] SIN aggregates. Cartera/ventas por ciudad: 1) aggregate_records account.move groupby=["partner_id"] aggregates=["amount_total_signed:sum"]; 2) search_records res.partner por IDs con city,country_id.`,
  },

  {
    id: 'invoicing',
    models: ['account.move', 'account.move.line', 'account.journal', 'account.tax', 'account.account'],
    keywords: [
      'factura', 'facturas', 'facturacion', 'facturado', 'nota credito', 'notas credito',
      'impuesto', 'iva', 'retencion', 'contabilidad', 'asiento', 'apunte',
      'cartera', 'vencida', 'vencidas', 'por cobrar', 'por pagar', 'mora', 'enviada', 'correo',
    ],
    buildRules: (verNum) => {
      const invLineDom =
        verNum <= 15
          ? `["exclude_from_invoice_tab","=",false],["display_type","=",false],["parent_state","=","posted"],["move_id.move_type","in",["out_invoice","out_refund"]]`
          : `["display_type","=","product"],["parent_state","=","posted"],["move_id.move_type","in",["out_invoice","out_refund"]]`;

      return `[FACTURACIÓN account.move / account.move.line]
- account.move (invoice_date,invoice_date_due son date YYYY-MM-DD): id,name,move_type,state,payment_state,partner_id,currency_id,company_currency_id,invoice_date,invoice_date_due,invoice_origin,ref,invoice_user_id,amount_untaxed,amount_tax,amount_total,amount_residual,amount_untaxed_signed,amount_tax_signed,amount_total_signed,amount_residual_signed,is_move_sent.
- SIEMPRE state="posted" (salvo borrador/cancel) y move_type: out_invoice(venta), out_refund(NC venta), in_invoice(compra), in_refund(NC compra). NUNCA mezclar "entry". OJO en español: "productos más comprados POR [cliente]" o "lo que nos compró [cliente]" son VENTAS a ese cliente (out_invoice/out_refund), NO compras a proveedor (in_invoice).
- Monedas (CRÍTICO): amount_untaxed/amount_tax/amount_total/amount_residual están en currency_id (moneda del documento); amount_untaxed_signed/amount_tax_signed/amount_total_signed/amount_residual_signed están en company_currency_id (moneda base). PROHIBIDO mezclar campos *_signed con campos sin _signed en la misma tabla/fila: usa TODOS *_signed (etiquetados en moneda base) o TODOS sin _signed agrupados por currency_id.
- Facturación neta (facturas - NC): aggregate_records en account.move con invoice_date en el periodo, state="posted", move_type in ["out_invoice","out_refund"] usando amount_untaxed_signed:sum, amount_tax_signed:sum, amount_total_signed:sum (todo en moneda base).
- Cartera CxC/CxP (total y vencida): usa SIEMPRE account.move (NO account.move.line) con state="posted", payment_state in ["not_paid","partial","in_payment"], move_type="out_invoice"(CxC) o "in_invoice"(CxP) (+ invoice_date_due < HOY para vencida), sumando amount_residual_signed:sum (en moneda base) o amount_residual:sum agrupado por currency_id. Si consultas "pendientes por pagar" de un contacto específico (partner_id), usa move_type in ["out_invoice","in_invoice"] y NO filtres por fecha si piden "todas".
- Facturas publicadas sin enviar por correo: state="posted", move_type="out_invoice", is_move_sent=false (+ filtro invoice_date del periodo).
- account.move.line ítems: ${invLineDom}. Para consultar unidades vendidas O QUÉ FACTURAS/FECHAS contienen un producto específico (o cliente + producto en un periodo, ej. último trimestre usar ["date",">=","-90d"]), usa SIEMPRE search_records sobre account.move.line (NO sale.order.line ni account.move) con ["product_id","in",PROD_IDS],["partner_id","in",PARTNER_IDS] y ["date",">=",FECHA_INICIO], pidiendo fields=["move_name","date","partner_id","product_id","quantity","price_subtotal"]. Usa move_name como número de factura (NUNCA el id numérico) y PROHIBIDO listar account.move solo por partner_id cuando piden facturas de un producto concreto.`;
    },
  },

  {
    id: 'sales',
    models: ['sale.order', 'sale.order.line', 'crm.team', 'crm.lead'],
    keywords: [
      'venta', 'ventas', 'pedido', 'pedidos', 'cotizacion', 'cotizaciones', 'presupuesto',
      'vendedor', 'comercial', 'por facturar', 'ticket promedio', 'aov', 'crm', 'oportunidad', 'lead',
      'unidades', 'vendido', 'vendidas', 'comprado', 'compradas', 'ultima compra', 'ultimo pedido',
      'reciente', 'recientes', 'entregar', 'resto', 'faltante', 'cantidades', 'para cuando',
    ],
    buildRules: () =>
      `[VENTAS sale.order / sale.order.line]
- sale.order (date_order,commitment_date datetime UTC): id,name,partner_id,user_id,team_id,currency_id,date_order,commitment_date,amount_untaxed,amount_tax,amount_total,state,invoice_status.
- Confirmadas: ["state","in",["sale","done"]] | Cotizaciones: ["state","in",["draft","sent"]] | invoice_status: "to invoice","invoiced","no". Si piden "todas" las cotizaciones/pedidos de un cliente, NO filtres por fecha ni excluyas estados. Si hay varias monedas, incluye currency_id al listar y agrupa por currency_id al sumar amount_total.
- sale.order.line: id,order_id,order_partner_id,salesman_id,product_id,name,product_uom_qty,qty_delivered,qty_invoiced,price_unit,price_subtotal,price_total,state,create_date. Filtra ["state","in",["sale","done"]],["display_type","=",false]. OJO: para tendencias mensuales por producto usa SIEMPRE account.move.line con groupby=["product_id","date:month"] y aggregates=["quantity:sum"] (en sale.order.line NO existe date_order en groupby).
- Atención rápida a clientes: 1) "Pedidos recientes / última compra de [cliente]" -> SIEMPRE order="date_order desc" en sale.order (y si piden productos, trae sus sale.order.line por order_id) o order="invoice_date desc, id desc" en account.move. 2) "¿Qué cantidades faltan por entregar / para cuándo recibe el resto?" -> revisa sale.order (commitment_date) + sale.order.line (faltante = product_uom_qty - qty_delivered); si stock.picking está en MCP revisa entregas outgoing abiertas (scheduled_date,state); si stock.picking NO está en MCP pero mrp.production sí, revisa órdenes de fabricación abiertas por origin/product_id (date_start,date_finished,state) e indica claramente si no hay fecha comprometida configurada.`,
  },

  {
    id: 'purchases',
    models: ['purchase.order', 'purchase.order.line'],
    keywords: [
      'compra', 'compras', 'orden de compra', 'ordenes de compra', 'abastecimiento',
      'recepcion', 'recibido', 'pendiente por recibir',
    ],
    buildRules: () =>
      `[COMPRAS purchase.order / purchase.order.line]
- purchase.order (date_order,date_approve datetime UTC): id,name,partner_id,partner_ref,user_id,currency_id,date_order,date_approve,date_planned,amount_untaxed,amount_total,state,invoice_status,receipt_status.
- Confirmadas: ["state","in",["purchase","done"]] | receipt_status: pending/partial/full | invoice_status: to invoice/invoiced/no.
- purchase.order.line: order_id,partner_id,product_id,name,product_qty,qty_received,qty_invoiced,price_unit,price_subtotal,state (display_type=false). Si no está en MCP, usa account.move move_type="in_invoice".`,
  },

  {
    id: 'inventory',
    models: [
      'stock.quant', 'stock.picking', 'stock.move', 'stock.move.line',
      'stock.location', 'stock.warehouse', 'stock.lot', 'stock.production.lot',
      'product.product', 'product.template', 'product.category',
    ],
    keywords: [
      'inventario', 'inventarios', 'stock', 'existencia', 'existencias', 'bodega', 'bodegas',
      'almacen', 'ubicacion', 'producto', 'productos', 'catalogo', 'precio', 'costo',
      'transferencia', 'remision', 'albaran', 'despacho', 'entrega', 'kardex', 'lote', 'agotado',
      'rentabilidad', 'margen', 'utilidad', 'recompra', 'recomprar', 'reabastecer', 'menos vendido', 'mas vendido',
    ],
    buildRules: (verNum, enabledSet) => {
      const moveQty = verNum <= 16 ? 'quantity_done' : 'quantity';
      const lotModel = verNum <= 15 ? 'stock.production.lot' : 'stock.lot';
      const hasStock =
        !enabledSet || enabledSet.size === 0 || enabledSet.has('stock.quant') || enabledSet.has('stock.picking') || enabledSet.has('stock.move');
      const prodType = verNum >= 18 ? (hasStock ? 'type(consu/service/combo)+is_storable' : 'type(consu/service/combo)') : 'detailed_type(product/consu/service)';

      return `[INVENTARIOS / PRODUCTOS ${hasStock ? 'stock.quant / stock.picking / stock.move / ' : ''}product.product]${
        hasStock
          ? `
- Stock real: SIEMPRE stock.quant con [["location_id.usage","=","internal"]] (NUNCA aggregate_records en product.product.qty_available). Fields: product_id,location_id,lot_id,quantity,reserved_quantity,available_quantity.
- stock.picking: name,origin,partner_id,picking_type_code(incoming/outgoing/internal),scheduled_date,date_done(UTC),state(draft/waiting/confirmed/assigned/done/cancel).
- stock.move (kardex): date,reference,origin,product_id,product_uom_qty,${moveQty},location_id,location_dest_id,state. Lotes: ${lotModel}.`
          : `
- Nota: stock.* no está habilitado en MCP; para cantidades/unidades vendidas o facturadas de un producto a un cliente usa account.move.line o sale.order.line (NO pidas stock.move).`
      }
- product.product/template: id,name,display_name,default_code,categ_id,list_price,standard_price,uom_id,${prodType}${hasStock ? ',qty_available' : ''}. (Agrupar por categ_id solo en product.template).
- Variantes en product.product (CRÍTICO): "name" SOLO guarda el nombre de la plantilla (NO incluye color, talla ni medida). Para buscar una variante usa ["name","ilike","NOMBRE_BASE"] + ["product_template_attribute_value_ids.name","ilike","VALOR"] (un filtro por cada atributo, ej. "negro" y "120" si el usuario escribe "1.20") o ["default_code","ilike","CODIGO"], y SIEMPRE incluye display_name y default_code en fields. Si la búsqueda devuelve varias variantes coincidentes (ej. x PAR y X 144 PARES), pasa TODOS sus IDs con ["product_id","in",TODOS_LOS_IDS] al consultar account.move.line / sale.order.line (NUNCA elijas solo 1 ID al azar) y muestra el desglose por variante.`;
    },
  },

  {
    id: 'mrp',
    models: ['mrp.production', 'mrp.bom', 'mrp.bom.line', 'mrp.workorder', 'mrp.workcenter'],
    keywords: [
      'fabricacion', 'manufactura', 'produccion', 'mrp', 'materia prima', 'consumo',
      'bom', 'lista de materiales', 'receta', 'orden de trabajo', 'centro de trabajo',
    ],
    buildRules: (verNum) => {
      const startF = verNum <= 16 ? 'date_planned_start' : 'date_start';
      const endF = verNum <= 16 ? 'date_planned_finished' : 'date_finished';
      const qtyF = verNum <= 16 ? 'quantity_done' : 'quantity';
      return `[FABRICACIÓN MRP mrp.production / mrp.bom / mrp.workorder]
- mrp.production: name,product_id,product_qty,qty_produced,bom_id,${startF},${endF},state(draft/confirmed/progress/to_close/done/cancel).
- Consumo MP (stock.move): raw_material_production_id!=false (product_uom_qty=BoM, ${qtyF}=real). Prod terminado: production_id!=false.
- mrp.bom/mrp.bom.line: product_tmpl_id,product_id,product_qty,type(normal/phantom). mrp.workorder: production_id,workcenter_id,duration_expected,duration,state.`;
    },
  },

  {
    id: 'pos',
    models: ['pos.order', 'pos.order.line', 'pos.session', 'pos.config', 'pos.payment', 'pos.payment.method'],
    keywords: [
      'pos', 'punto de venta', 'puntos de venta', 'mostrador', 'caja registradora',
      'tirilla', 'ticket', 'cajero', 'sesion', 'arqueo', 'cierre de caja', 'tienda',
    ],
    buildRules: () =>
      `[POS pos.order / pos.order.line / pos.session / pos.payment]
- pos.order (date_order UTC): name,pos_reference,date_order,session_id,config_id,partner_id,employee_id,amount_total,amount_tax,state. Efectivas: ["state","in",["paid","done","invoiced"]] (reembolsos son negativos).
- pos.order.line: order_id,product_id,full_product_name,qty,price_subtotal_incl (order_id.state in paid/done/invoiced).
- pos.payment: groupby=["payment_method_id"], aggregates=["amount:sum"] | pos.session: config_id,start_at,stop_at,cash_register_difference,total_payments_amount,state.`,
  },

  {
    id: 'payments',
    models: ['account.payment', 'account.bank.statement.line', 'account.partial.reconcile', 'account.journal'],
    keywords: [
      'pago', 'pagos', 'recibo de caja', 'recibos de caja', 'comprobante de egreso',
      'comprobantes de egreso', 'egreso', 'egresos', 'recaudo', 'cobro', 'cobros',
      'tesoreria', 'banco', 'bancos', 'diario', 'conciliar', 'conciliacion', 'extracto',
    ],
    buildRules: (verNum, enabledSet) => {
      const refF = verNum >= 18 ? 'memo' : 'ref';
      const validDom = verNum >= 18 ? `["state","in",["in_process","paid"]]` : `["state","=","posted"]`;
      const hasPay = !enabledSet || enabledSet.size === 0 || enabledSet.has('account.payment');
      return `[PAGOS account.payment / account.journal / account.partial.reconcile]
- account.payment: id,name,date,partner_id,amount,payment_type(inbound=Recibo Caja,outbound=Egreso),partner_type(customer/supplier),journal_id,state,move_id,is_reconciled,${refF}. Válidos: ${validDom}.
- PROHIBIDO groupby por date/journal_id${verNum <= 17 ? '/state' : ''} en aggregate_records sobre account.payment (_inherits store=False); usa search_records o agrupa en account.move (journal_id.type in ["bank","cash"], state="posted").${!hasPay ? ' (account.payment no activo en MCP; usa account.move en diarios bank/cash).' : ''}`;
    },
  },

  {
    id: 'projects',
    models: ['project.project', 'project.project.stage', 'project.update', 'account.analytic.account'],
    keywords: ['proyecto', 'proyectos', 'portafolio', 'hito', 'milestone'],
    buildRules: (verNum) => {
      const hrsF = verNum <= 16 ? 'planned_hours' : 'allocated_hours';
      return `[PROYECTOS project.project]
- search_records: id,name,user_id,partner_id,stage_id,date_start,date,${hrsF},effective_hours,open_task_count,last_update_status,active.
- effective_hours/open_task_count son store=False; para sumar horas por proyecto usa aggregate_records en project.task o account.analytic.line.`;
    },
  },

  {
    id: 'tasks_timesheets',
    models: ['project.task', 'project.task.type', 'account.analytic.line', 'timesheets.analysis.report', 'hr.employee'],
    keywords: [
      'tarea', 'tareas', 'subtarea', 'kanban', 'etapa', 'hoja de horas', 'hojas de horas',
      'parte de horas', 'timesheet', 'timesheets', 'horas', 'tiempo', 'empleado', 'empleados',
    ],
    buildRules: (verNum) => {
      const userF = verNum >= 15 ? 'user_ids' : 'user_id';
      const hrsF = verNum <= 16 ? 'planned_hours' : 'allocated_hours';
      const stateRule =
        verNum >= 16
          ? `state(store=True): 01_in_progress,02_changes_requested,03_approved,04_waiting_normal,1_done,1_canceled. Abiertas: ["state","not in",["1_done","1_canceled"]] (NO filtrar is_closed).`
          : `Abiertas: ["stage_id.is_closed","=",false].`;
      return `[TAREAS Y HORAS project.task / account.analytic.line / hr.employee]
- project.task: id,name,project_id,parent_id,${userF},stage_id,${verNum >= 16 ? 'state,' : 'kanban_state,'}date_deadline,${hrsF},effective_hours,remaining_hours,progress. ${stateRule}
- account.analytic.line (Timesheets): SIEMPRE ["project_id","!=",false], date(YYYY-MM-DD), employee_id, project_id, task_id, name, unit_amount(horas decimales).
- Formato horas visual: muestra SIEMPRE HH:MM (decimal h), ej. 37:30 (37.5 h), 11:10 (11.17 h) + totales.`;
    },
  },
];

/**
 * Intent-first module selector (cuts prompt tokens by ~65-75% on targeted queries):
 * 1. If the user's message matches specific module keywords, inject ONLY those matched modules
 *    (plus minimal cross-module companions like contacts for city/map or invoicing for payments).
 * 2. If the query is broad/generic (no keyword match), inject enabled modules (or all if unknown).
 */
export function selectRelevantModules(enabledModelsMap, userMessage = '') {
  const normalizedMsg = normalizeTextForMatch(userMessage);
  const hasKnownEnabled = enabledModelsMap && enabledModelsMap.size > 0;

  if (normalizedMsg.length > 0) {
    const matchedIds = new Set();
    for (const mod of ODOO_MODULES) {
      if (mod.keywords.some((kw) => normalizedMsg.includes(normalizeTextForMatch(kw)))) {
        matchedIds.add(mod.id);
      }
    }

    // Smart minimal cross-module companions
    if (matchedIds.has('projects') && !matchedIds.has('tasks_timesheets')) {
      matchedIds.add('tasks_timesheets');
    }
    if (matchedIds.has('payments') && !matchedIds.has('invoicing')) {
      matchedIds.add('invoicing');
    }
    if (matchedIds.has('contacts') && matchedIds.has('inventory')) {
      matchedIds.add('sales');
      matchedIds.add('invoicing');
    }
    if (matchedIds.has('contacts') && (matchedIds.has('purchases') || matchedIds.has('sales'))) {
      matchedIds.add('sales');
      matchedIds.add('invoicing');
    }

    if (matchedIds.size > 0) {
      return ODOO_MODULES.filter((m) => matchedIds.has(m.id));
    }
  }

  // Broad / generic query fallback: include modules enabled in MCP (or all if unknown)
  if (hasKnownEnabled) {
    const enabledMods = ODOO_MODULES.filter((mod) =>
      mod.models.some((m) => enabledModelsMap.has(m))
    );
    if (enabledMods.length > 0) return enabledMods;
  }

  return ODOO_MODULES;
}

function normalizeTextForMatch(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}
