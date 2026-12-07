/**
 * Compact, intent-scoped operational playbooks for Odoo 14–19+ write/action commands.
 * Uses strict word-boundary verb detection so read-only queries (e.g. "facturas confirmadas",
 * "enviadas", "registradas") NEVER waste tokens injecting write playbooks.
 */

const ACTION_VERB_REGEX =
  /\b(crea|crear|creame|monta|montar|montame|genera|generar|generame|registra|registrar|registrame|reporta|reportar|carga|cargar|agrega|agregar|anade|anadir|actualiza|actualizar|modifica|modificar|cambia|cambiar|asigna|asignar|confirma|confirmar|aprueba|aprobar|valida|validar|publica|publicar|contabiliza|contabilizar|envia|enviar|enviame|manda|mandar|concilia|conciliar|cruza|cruzar|paga|pagar|abona|abonar|elimina|eliminar|borra|borrar|cancela|cancelar|anula|anular|facturar|factura\s+el\s+pedido|deja\s+una\s+nota|dejar\s+nota)\b/;

// Exclude read-only "genera una tabla/grafica/mapa/resumen/informe/reporte" from triggering write playbooks!
const PURE_REPORT_GEN_REGEX =
  /^\s*(genera|generame|crea|creame|haz|hazme)\s+(una?\s+)?(tabla|grafic\w*|mapa|resumen|informe|reporte|listado|lista|comparativa|analisis)\b/;

const DELETE_INTENT_REGEX = /\b(elimina|eliminar|borra|borrar|unlink|suprimir)\b/;

export function hasActionIntent(text = '') {
  const norm = normalizeText(text);
  if (!norm) return false;
  if (PURE_REPORT_GEN_REGEX.test(norm)) {
    return false;
  }
  return ACTION_VERB_REGEX.test(norm);
}

export function hasDeleteIntent(text = '') {
  return DELETE_INTENT_REGEX.test(normalizeText(text));
}

export function buildOperationalPlaybooks(verNum = 18, userMessage = '') {
  const norm = normalizeText(userMessage);
  const payRef = verNum >= 18 ? 'memo' : 'ref';
  const taskHrs = verNum <= 16 ? 'planned_hours' : 'allocated_hours';
  const taskUsers = verNum >= 15 ? 'user_ids' : 'user_id';
  const recFilter =
    verNum <= 15
      ? `["account_id.internal_type","in",["receivable","payable"]]`
      : `["account_type","in",["asset_receivable","liability_payable"]]`;

  const recipes = [
    {
      match: /\b(cotizacion|pedido|venta|crm|oportunidad|lead)\b/,
      text: `- COTIZACIÓN/PEDIDO (sale.order): busca partner_id y product.product(id,name,list_price). create_record sale.order con order_line:[[0,0,{product_id,name,product_uom_qty,price_unit}]]. Confirmar: call_model_method sale.order action_confirm. CRM: create_record crm.lead(type="opportunity").`,
    },
    {
      match: /\b(factura|facturar|nota\s+credito|proveedor|in_invoice|out_invoice)\b/,
      text: `- FACTURA (account.move): NUNCA create_record en account.move.line; usa invoice_line_ids:[[0,0,{product_id,name,quantity,price_unit}]] en account.move (move_type: out_invoice/in_invoice/out_refund). Facturar pedido: enlaza sale_line_ids:[[6,0,[SOL_ID]]]. Publicar: call_model_method account.move action_post.`,
    },
    {
      match: /\b(envia|enviar|correo|email|manda|mandar)\b/,
      text: `- ENVIAR EMAIL: NUNCA llames action_invoice_sent ni action_quotation_send (son solo popup UI). Verifica email en res.partner; usa call_model_method mail.template send_mail(record_ids=[TPL_ID],args=[DOC_ID],kwargs={"force_send":true}) o fallback post_message(subtype="comment",partner_ids=[PARTNER_ID]) + is_move_sent:true.`,
    },
    {
      match: /\b(pago|pagar|recibo|egreso|abona|abonar|concilia|conciliar|cruza|extracto)\b/,
      text: `- PAGO/CONCILIACIÓN (account.payment): busca journal_id(bank/cash). create_record account.payment({payment_type:"inbound"|"outbound",partner_type:"customer"|"supplier",partner_id,amount,date,journal_id,"${payRef}":"..."}) -> call_model_method action_post. Conciliar factura: busca apuntes en account.move.line (${recFilter},reconciled=false) y create_record account.partial.reconcile({debit_move_id,credit_move_id,amount}).`,
    },
    {
      match: /\b(proyecto|tarea|subtarea|horas|tiempo|timesheet)\b/,
      text: `- PROYECTOS/TAREAS/HORAS: tarea -> create_record project.task({name,project_id,${taskUsers}:${verNum >= 15 ? '[[6,0,[UID]]]' : 'UID'},${taskHrs},date_deadline}). Horas -> busca employee_id(hr.employee), create_record account.analytic.line({project_id,task_id,employee_id,date,unit_amount,name}).`,
    },
    {
      match: /\b(cliente|proveedor|contacto|compra|fabricacion|mrp|nota|chatter|comentario)\b/,
      text: `- OTROS: contacto res.partner (verifica duplicado por vat/name antes de crear); compra purchase.order(order_line + button_confirm); MRP mrp.production(action_confirm); nota interna: post_message(subtype="note").`,
    },
  ];

  const matched = norm ? recipes.filter((r) => r.match.test(norm)) : recipes;
  const activeRecipes = (matched.length > 0 ? matched : recipes).map((r) => r.text).join('\n');

  return `[ÓRDENES Y ESCRITURA ODOO ${verNum}]
Reglas: 1) Busca siempre IDs reales (partner_id, product.product, project_id, employee_id, journal_id); pregunta si hay ambigüedad. 2) Pide confirmación antes de delete_record o cancelar publicados; crea facturas en draft salvo que pidan publicar. 3) Al terminar entrega ficha: Documento/Consecutivo, ID, Tercero/Proyecto, Estado, Total.
${activeRecipes}`;
}

function normalizeText(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}
