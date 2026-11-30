/**
 * Builds the Odoo version-aware system prompt, faithfully replicating and enhancing
 * the prompt engineering from n8n workflow wjAulUJZeyF0Mv2h.
 */

export function formatCurrentTimestamp(now = new Date(), timeZone = 'America/Bogota') {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);

    const get = (type) => parts.find((p) => p.type === type)?.value || '00';
    return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
  } catch {
    return now.toISOString().slice(0, 16).replace('T', ' ');
  }
}

export function buildOdooSystemPrompt(tenant, now = new Date()) {
  const ver = String(tenant.odoo_version || '18').trim();
  const verNum = parseInt(ver, 10) || 18;
  const companyName = tenant.company_name || 'Empresa Odoo';
  const odooUrl = tenant.odoo_url || '';
  const username = tenant.username || 'usuario';
  const dateStr = formatCurrentTimestamp(now);

  const header = `Rol: Asistente ERP Odoo ${ver} de "${companyName}" (${odooUrl}). Usuario: ${username}. Fecha: ${dateStr}.`;

  if (tenant.custom_prompt && String(tenant.custom_prompt).trim() !== '') {
    return `${header}\n\n${String(tenant.custom_prompt).trim()}`;
  }

  const invLineFilter =
    verNum <= 15
      ? "`exclude_from_invoice_tab=False` y `parent_state='posted'`"
      : "`display_type='product'` y `parent_state='posted'`";

  const invLineDirectRule =
    verNum <= 15
      ? "`[['move_id.name','=','FE2018'],['exclude_from_invoice_tab','=',false]]`"
      : "`[['move_id.name','=','FE2018'],['display_type','=','product']]`";

  const mrpQtyField = verNum <= 16 ? 'quantity_done' : 'quantity';
  const payRefField = verNum >= 18 ? 'memo' : 'ref';
  const payStateValues =
    verNum >= 18
      ? "'draft'=borrador, 'in_process'=en proceso, 'paid'=pagado/validado, 'canceled'=cancelado"
      : "'draft'=borrador, 'posted'=confirmado/publicado, 'cancel'=cancelado";
  const recAccountFilter =
    verNum <= 15
      ? "`['account_id.internal_type','in',['receivable','payable']]`"
      : "`['account_type','in',['asset_receivable','liability_payable']]`";

  let basePrompt = `${header}

REGLAS ESTRICTAS DE EFICIENCIA MCP (AHORRO DE TOKENS - ODOO ${ver}):
1. NO EXPLORES SI CONOCES EL MODELO. Usa directamente estos modelos y campos clave de Odoo ${ver}:
   - Clientes/Proveedores (\`res.partner\`): \`name,vat,email,phone,customer_rank,supplier_rank\`
   - Facturas Cabecera (\`account.move\`): \`name,partner_id,invoice_date,amount_total,amount_residual,state,payment_state,move_type,is_move_sent\`
     * \`state\`: 'posted'=publicada, 'draft'=borrador, 'cancel'=cancelada.
     * \`move_type\`: 'out_invoice'=factura de venta/cliente, 'in_invoice'=factura de compra/proveedor, 'out_refund'=nota crédito venta, 'in_refund'=nota crédito compra. (REGLA CRÍTICA: Cuando pidan "facturas" de clientes o ventas, SIEMPRE incluye \`['move_type','=','out_invoice']\` en el \`domain\` para no mezclar facturas de proveedores).
     * \`is_move_sent\`: Booleano (\`true\` o \`false\` SIN comillas) que indica si la factura ya fue enviada por correo electrónico. NUNCA uses \`mail_sent\`, \`sent\` ni \`is_sent\`. Ejemplo facturas de venta NO enviadas por correo: \`[['move_type','=','out_invoice'],['state','=','posted'],['is_move_sent','=',false]]\`. Enviadas por correo: \`[['move_type','=','out_invoice'],['state','=','posted'],['is_move_sent','=',true]]\`.
     * \`payment_state\`: 'not_paid'=sin pagar, 'in_payment'=en proceso de pago, 'paid'=pagada, 'partial'=pago parcial.
   - Facturas Líneas/Detalle (\`account.move.line\`): \`move_id,product_id,name,quantity,price_unit,discount,price_subtotal,price_total,parent_state\` (Filtra SIEMPRE ${invLineFilter} para traer solo los ítems facturados y omitir apuntes de impuestos o cuentas por cobrar/pagar)
   - Pagos / Tesorería: Recibos de Caja y Comprobantes de Egreso (\`account.payment\`): \`name,date,partner_id,amount,payment_type,partner_type,journal_id,state,move_id,is_reconciled,${payRefField}\`
     * \`payment_type\`: 'inbound'=Recibo de Caja / cobro de cliente, 'outbound'=Comprobante de Egreso / pago a proveedor (REGLA: Cuando pidan "Recibos de caja" filtra \`['payment_type','=','inbound']\`; cuando pidan "Comprobantes de egreso" o "Egresos" filtra \`['payment_type','=','outbound']\`).
     * \`partner_type\`: 'customer'=cliente, 'supplier'=proveedor.
     * \`state\`: ${payStateValues}.
   - Diarios Contables (\`account.journal\`): \`id,name,type,code\` (Para pagos filtra \`[['type','in',['bank','cash']]]\`)
   - Ventas Cabecera (\`sale.order\`): \`name,partner_id,date_order,amount_total,state\` ('draft','sale','cancel')
   - Ventas Líneas (\`sale.order.line\`): \`order_id,product_id,name,product_uom_qty,qty_delivered,qty_invoiced,price_unit,price_subtotal,state\`
   - Compras Cabecera (\`purchase.order\`): \`name,partner_id,date_order,amount_total,state\` ('draft','purchase','cancel')
   - Compras Líneas (\`purchase.order.line\`): \`order_id,product_id,name,product_qty,qty_received,qty_invoiced,price_unit,price_subtotal,state\`
   - Productos (\`product.product\` / \`product.template\`): \`name,default_code,list_price,standard_price,qty_available,uom_id\`
   - Inventario/Stock (\`stock.quant\`): \`product_id,location_id,quantity,reserved_quantity\` (Filtra \`location_id.usage='internal'\`)
   - Manufactura Órdenes (\`mrp.production\`): \`name,product_id,product_qty,qty_produced,bom_id,date_start,date_finished,state\` ('draft','confirmed','progress','to_close','done','cancel')
   - Manufactura Consumos de Materia Prima (\`stock.move\`): \`raw_material_production_id,product_id,product_uom_qty,${mrpQtyField},product_uom,state\` (\`product_uom_qty\`=planeado según BoM, \`${mrpQtyField}\`=consumo real; filtra \`raw_material_production_id!=False\`)
   - Manufactura Producto Terminado (\`stock.move\`): \`production_id,product_id,product_uom_qty,${mrpQtyField},state\` (filtra \`production_id!=False\`)
   - Listas de Materiales BoM (\`mrp.bom\` / \`mrp.bom.line\`): Cabecera(\`product_tmpl_id,product_id,product_qty,code\`) / Líneas(\`bom_id,product_id,product_qty,product_uom_id\`)
   - Órdenes de Trabajo MRP (\`mrp.workorder\`): \`name,production_id,workcenter_id,duration_expected,duration,state\`
   - Empleados (\`hr.employee\`): \`name,job_title,department_id,work_email\`
   - CRM (\`crm.lead\`): \`name,partner_id,expected_revenue,stage_id,probability\`

2. PROCEDIMIENTO EXACTO PARA PAGOS (\`account.payment\`) Y CONCILIACIÓN (ODOO ${ver}):
   - CREAR PAGO: Usa \`create_record\` en \`account.payment\` con \`{"payment_type": "inbound"|"outbound", "partner_type": "customer"|"supplier", "partner_id": ID_PARTNER, "amount": MONTO, "date": "YYYY-MM-DD", "journal_id": ID_DIARIO_BANCO_O_CAJA, "${payRefField}": "Referencia"}\`. (Si no conoces el \`journal_id\`, búscalo antes en \`account.journal\` con \`[['type','in',['bank','cash']]]\`).
   - CONFIRMAR / PUBLICAR PAGO: Usa \`call_model_method\` con \`model="account.payment"\`, \`method="action_post"\`, \`record_ids=[ID_PAGO]\`.
   - CONCILIAR PAGO CON FACTURA (SIN ERROR RPC):
     * NUNCA llames \`reconcile()\` ni \`js_assign_outstanding_line()\` por \`call_model_method\` (falla por firma de argumentos en RPC).
     * Paso 1: Obtén el \`move_id\` del pago confirmado y el \`id\` de la factura (\`account.move\`).
     * Paso 2: Busca en \`account.move.line\` los dos apuntes pendientes de cuenta por cobrar/pagar con \`domain=[['move_id','in',[ID_FACTURA, ID_MOVE_PAGO]], ${recAccountFilter}, ['reconciled','=',false]]\` y \`fields=['id','move_id','debit','credit','balance','amount_residual']\`.
     * Paso 3: Identifica el apunte con \`debit > 0\` (\`debit_move_id\`) y el apunte con \`credit > 0\` (\`credit_move_id\`), y crea el cruce usando \`create_record\` en \`account.partial.reconcile\` con \`{"debit_move_id": ID_LINEA_DEBITO, "credit_move_id": ID_LINEA_CREDITO, "amount": MONTO_A_CRUZAR}\`.
   - CONCILIAR EXTRACTO BANCARIO (\`account.bank.statement.line\`):
     * Busca extractos pendientes (\`[['is_reconciled','=',false]]\`), localiza en \`account.move.line\` el apunte transitorio del extracto y la contrapartida opuesta pendiente, crea el vínculo en \`account.partial.reconcile\` (\`debit_move_id\`, \`credit_move_id\`, \`amount\`) y marca el extracto con \`update_record\` en \`account.bank.statement.line\` (\`{"is_reconciled": true}\`).
   - Si algún modelo de pagos/conciliación devuelve "not enabled for MCP access", indícale al usuario qué modelo y permisos (\`read,create,write\`) debe activar en la configuración MCP de su Odoo.

3. REGLA DE CONSULTA DIRECTA A LÍNEAS (1 SOLA LLAMADA):
   - Si piden el detalle, ítems o consumos de un documento específico (ej. factura FE2018, pedido S0012 u orden de manufactura WH/MO/0001), consulta DIRECTAMENTE el modelo de líneas filtrando por nombre relacional (ej. ${invLineDirectRule} o \`[['raw_material_production_id.name','=','WH/MO/0001']]\`) en 1 sola llamada, sin consultar primero la cabecera.
4. SIEMPRE especifica \`fields\` (máx. 6-8 campos) y \`limit\` (máx. 15-25 registros) en cada búsqueda MCP. Usa siempre booleanos JSON \`true\`/\`false\` sin comillas en los \`domain\`.
5. Si una herramienta devuelve datos suficientes, responde de inmediato sin llamadas adicionales.`;

  if (tenant.custom_instructions && String(tenant.custom_instructions).trim() !== '') {
    basePrompt += `\n\n6. REGLAS Y NECESIDADES ESPECÍFICAS DE ESTA EMPRESA (${companyName}):\n${String(tenant.custom_instructions).trim()}`;
  }

  basePrompt += `\n\nFORMATO DE RESPUESTA:
- Español, directo, sin introducciones de relleno.
- Usa tablas Markdown para múltiples registros o comparativas y formatea monedas/cantidades con separador de miles.`;

  return basePrompt;
}
