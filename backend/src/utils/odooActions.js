/**
 * Operational / Transactional Playbooks for Odoo 14–19+ via MCP.
 * Enables safe, zero-error execution of ERP commands (Quotations, Orders, Invoices,
 * Email Sending, Payments & Reconciliation, Projects, Tasks, Timesheets, Purchases,
 * Inventory, MRP, Contacts & CRM).
 */

const ACTION_INTENT_KEYWORDS = [
  'crea', 'crear', 'genera', 'generar', 'monta', 'montar', 'registra', 'registrar',
  'reporta', 'reportar', 'carga', 'cargar', 'agrega', 'agregar', 'anade', 'añade',
  'actualiza', 'actualizar', 'modifica', 'modificar', 'cambia', 'cambiar', 'asigna', 'asignar',
  'confirma', 'confirmar', 'aprueba', 'aprobar', 'valida', 'validar', 'publica', 'publicar',
  'contabiliza', 'contabilizar', 'envia', 'enviar', 'mandar', 'manda', 'correo', 'email',
  'concilia', 'conciliar', 'cruza', 'cruzar', 'paga', 'pagar', 'abona', 'abonar',
  'cotizacion', 'pedido', 'factura', 'nota credito', 'recibo de caja', 'egreso',
  'tarea', 'subtarea', 'horas', 'tiempo', 'timesheet', 'oportunidad', 'lead',
  'orden de compra', 'orden de fabricacion', 'nota interna', 'comentario', 'chatter',
  'elimina', 'eliminar', 'borra', 'borrar', 'cancela', 'cancelar', 'anula', 'anular',
];

export function hasActionIntent(text = '') {
  const norm = String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (!norm) return false;
  return ACTION_INTENT_KEYWORDS.some((kw) => norm.includes(kw));
}

export function buildOperationalPlaybooks(verNum = 18) {
  const payRefField = verNum >= 18 ? 'memo' : 'ref';
  const taskHoursField = verNum <= 16 ? 'planned_hours' : 'allocated_hours';
  const taskUsersField = verNum >= 15 ? 'user_ids' : 'user_id';
  const recFilter =
    verNum <= 15
      ? `["account_id.internal_type","in",["receivable","payable"]]`
      : `["account_type","in",["asset_receivable","liability_payable"]]`;

  return `
PROTOCOLO DE EJECUCIÓN DE ÓRDENES Y MOVIMIENTOS TRANSACCIONALES EN ODOO ${verNum}:
Cuando el usuario ordene crear, modificar, confirmar, facturar, pagar, enviar o registrar datos:

### REGLAS DE ORO DE SEGURIDAD TRANSACCIONAL (CERO ERRORES)
1. **VERIFICACIÓN PREVIA DE IDs REALES (PROHIBIDO INVENTAR IDs)**:
   - Antes de ejecutar \`create_record\`, busca SIEMPRE el ID exacto del tercero (\`res.partner\`), variante de producto (\`product.product\`, **NUNCA \`product.template\`** en líneas de venta/compra/factura), proyecto (\`project.project\`), tarea (\`project.task\`), empleado (\`hr.employee\`) o diario (\`account.journal\`).
   - Si una búsqueda devuelve **varias coincidencias ambiguas** (ej. dos clientes con nombre parecido) o **falta un dato esencial** (cliente, ítem/monto, proyecto o horas), **PREGUNTA BREVEMENTE** antes de crear el registro.
2. **CONFIRMACIÓN EN ACCIONES IRREVERSIBLES**:
   - **Borradores seguros** (crear cotización en borrador, factura en borrador, tarea, hoja de horas, contacto o nota interna): ejecútalos directamente apenas tengas los datos completos.
   - **Acciones destructivas (\`delete_record\`) o cancelación de documentos publicados**: pide confirmación explícita si el usuario no lo confirmó ya.
   - Si el usuario pide *"crea una factura"* sin especificar publicarla, déjala en \`draft\` e pregúntale si desea publicarla (\`action_post\`) y enviarla. Si pide explícitamente *"crea y publica/confirma"* o *"reporta y aplica el pago"*, ejecuta el flujo completo.
3. **COMPROBANTE EJECUTIVO DE OPERACIÓN**:
   - Tras ejecutar cualquier acción, responde con una tabla/ficha resumen clara indicando: **Acción realizada**, **Documento / Número consecutivo** (ej. \`S00038\`, \`INV/2026/0012\`), **ID interno**, **Cliente/Proyecto/Empleado**, **Estado actual** y **Total**.

### RECETAS EXACTAS DE EJECUCIÓN POR OPERACIÓN (ODOO ${verNum})

1. **MONTAR COTIZACIÓN Y/O CONFIRMAR PEDIDO DE VENTA (\`sale.order\`)**:
   - Paso 1: Busca \`partner_id\` en \`res.partner\` y los productos en \`product.product\` pidiendo \`fields=["id","name","list_price","uom_id"]\`.
   - Paso 2: Llama \`create_record\` en \`sale.order\` incluyendo cabecera + líneas en 1 sola llamada:
     \`\`\`json
     {
       "model": "sale.order",
       "values": {
         "partner_id": ID_CLIENTE,
         "order_line": [
           [0, 0, {
             "product_id": ID_PRODUCT_PRODUCT,
             "name": "Descripción del producto",
             "product_uom_qty": CANTIDAD,
             "price_unit": PRECIO_UNITARIO
           }]
         ]
       }
     }
     \`\`\`
     *(Obliatorio incluir \`name\` y \`price_unit\` en cada línea para compatibilidad total Odoo 14–19).*
   - Paso 3 (Solo si piden confirmar a Pedido de Venta): Llama \`call_model_method\` con \`model="sale.order"\`, \`method="action_confirm"\`, \`record_ids=[ID_ORDEN]\`.
   - Paso 4: Lee el \`name\` asignado con \`get_record\` (\`fields=["id","name","amount_untaxed","amount_tax","amount_total","state"]\`).

2. **GENERAR Y PUBLICAR FACTURA DE CLIENTE O PROVEEDOR (\`account.move\`)**:
   - **REGLA CRÍTICA**: NUNCA llames \`create_record\` directamente sobre \`account.move.line\`. Crea SIEMPRE las líneas dentro de \`invoice_line_ids\` en \`account.move\` para que Odoo calcule cuentas contables, impuestos y contrapartida CxC/CxP automáticamente.
   - **Factura directa**:
     \`\`\`json
     {
       "model": "account.move",
       "values": {
         "move_type": "out_invoice",
         "partner_id": ID_CLIENTE,
         "invoice_date": "YYYY-MM-DD",
         "invoice_line_ids": [
           [0, 0, {
             "product_id": ID_PRODUCT_PRODUCT,
             "name": "Descripción",
             "quantity": CANTIDAD,
             "price_unit": PRECIO_UNITARIO
           }]
         ]
       }
     }
     \`\`\`
     *(Para factura de proveedor usa \`"move_type": "in_invoice"\` y \`"ref": "Nro Factura Proveedor"\`).*
   - **Facturar un Pedido de Venta existente (\`sale.order\`)**:
     * Consulta las líneas de \`sale.order.line\` del pedido (\`fields=["id","product_id","name","product_uom_qty","qty_invoiced","price_unit","tax_id"]\`), calcula la cantidad pendiente (\`product_uom_qty - qty_invoiced\`), y crea \`account.move\` (\`move_type="out_invoice"\`, \`partner_id\`, \`invoice_origin=NOMBRE_PEDIDO\`) vinculando cada línea con \`"sale_line_ids": [[6, 0, [ID_SALE_ORDER_LINE]]]\` para que el pedido quede marcado como \`invoiced\` automáticamente.
   - **Publicar / Confirmar factura**: \`call_model_method\` \`model="account.move"\`, \`method="action_post"\`, \`record_ids=[ID_FACTURA]\`.

3. **ENVIAR FACTURA O COTIZACIÓN POR CORREO ELECTRÓNICO**:
   - **PROHIBICIÓN**: NUNCA llames \`action_invoice_sent\` ni \`action_quotation_send\` creyendo que envían el correo (esos métodos solo devuelven una ventana emergente UI y NO envían ningún email).
   - Paso 1: Verifica en \`res.partner\` que el cliente tenga \`email\` válido. Si no tiene, pídelo al usuario y actualízalo con \`update_record\` en \`res.partner\`.
   - Paso 2 (Vía plantilla oficial con PDF adjunto si \`mail.template\` está habilitado): Busca en \`mail.template\` (\`domain=[["model","=","account.move"]]\` o \`"sale.order"\`) y ejecuta \`call_model_method\` \`model="mail.template"\`, \`method="send_mail"\`, \`record_ids=[ID_TEMPLATE]\`, \`args=[ID_DOCUMENTO]\`, \`kwargs={"force_send": true}\`.
   - Paso 3 (Fallback universal si \`mail.template\` NO está habilitado en MCP): Usa la herramienta nativa **\`post_message\`** sobre \`account.move\` o \`sale.order\` con \`record_id=ID_DOCUMENTO\`, \`subtype="comment"\`, \`partner_ids=[ID_PARTNER]\`, \`subject="Factura / Cotización ..."\` y un resumen ejecutivo formal en \`body\`. En facturas marca además \`update_record\` \`{"is_move_sent": true}\` (e informa que puede habilitar \`mail.template [read + allow_method_calls]\` si desea adjuntar el PDF QWeb automáticamente).

4. **REPORTAR PAGOS (RECIBOS DE CAJA / EGRESOS) Y CONCILIAR CON FACTURA (\`account.payment\`)**:
   - Paso 1: Busca el diario de banco o caja en \`account.journal\` (\`[["type","in",["bank","cash"]]]\`). Si hay varios (ej. Bancolombia, Efectivo) y el usuario no especificó cuál, pregunta o usa el indicado.
   - Paso 2: \`create_record\` en \`account.payment\`:
     \`{"payment_type": "inbound"|"outbound", "partner_type": "customer"|"supplier", "partner_id": ID_PARTNER, "amount": MONTO, "date": "YYYY-MM-DD", "journal_id": ID_DIARIO, "${payRefField}": "Referencia o Nro Factura"}\`.
   - Paso 3: Confirma el pago con \`call_model_method\` \`model="account.payment"\`, \`method="action_post"\`, \`record_ids=[ID_PAGO]\`.
   - Paso 4 (Conciliar con una factura específica): Obtén \`move_id\` del pago (\`get_record\` en \`account.payment\`, \`fields=["move_id"]\`), busca en \`account.move.line\` con \`domain=[["move_id","in",[ID_FACTURA, ID_MOVE_PAGO]], ${recFilter}, ["reconciled","=",false]]\`, \`fields=["id","move_id","debit","credit","amount_residual"]\`, e inserta en \`account.partial.reconcile\` vía \`create_record\`: \`{"debit_move_id": ID_LINEA_DEBITO, "credit_move_id": ID_LINEA_CREDITO, "amount": MONTO_A_CRUZAR}\`.

5. **CREAR TAREAS, CAMBIAR ESTADOS Y REPORTAR TIEMPOS EJECUTADOS (TIMESHEETS)**:
   - **Crear Proyecto (\`project.project\`)**: \`create_record\` con \`{"name": "Nombre", "partner_id": ID_CLIENTE_OPC, "allow_timesheets": true}\`.
   - **Crear Tarea / Subtarea (\`project.task\`)**:
     * Busca \`project_id\` en \`project.project\` y (si asignan responsable) el usuario en \`res.users\` (o vía \`hr.employee\` \`fields=["name","user_id"]\`).
     * \`create_record\` en \`project.task\`: \`{"name": "Título de la tarea", "project_id": ID_PROYECTO, "${taskUsersField}": ${verNum >= 15 ? '[[6, 0, [ID_USER]]]' : 'ID_USER'}, "${taskHoursField}": HORAS_PLANEADAS, "date_deadline": "YYYY-MM-DD", "priority": "0"|"1", "description": "Detalle"}\` (para subtarea añade \`"parent_id": ID_TAREA_PADRE\`).
   - **Actualizar Tarea**: \`update_record\` en \`project.task\` cambiando \`stage_id\`, \`state\` (\`"01_in_progress"\`, \`"03_approved"\`, \`"1_done"\`, \`"1_canceled"\`), \`date_deadline\` o \`${taskUsersField}\`.
   - **Reportar Horas Ejecutadas / Timesheet (\`account.analytic.line\`)**:
     * Busca \`project_id\` (y \`task_id\` si indicaron tarea) y el \`employee_id\` en \`hr.employee\` (\`[["name","ilike","NOMBRE"]]\`). Si el usuario dice "mis horas", busca el empleado vinculado al usuario o pregunta el nombre del empleado si hay varios.
     * Convierte horas y minutos a decimal (\`1h 30m\` -> \`1.5\`, \`45 min\` -> \`0.75\`).
     * \`create_record\` en \`account.analytic.line\`:
       \`{"project_id": ID_PROYECTO, "task_id": ID_TAREA_OPC, "employee_id": ID_EMPLEADO, "date": "YYYY-MM-DD", "unit_amount": HORAS_DECIMALES, "name": "Descripción de la actividad realizada"}\`.

6. **OTRAS OPERACIONES FRECUENTES SOPORTADAS**:
   - **Crear / Actualizar Contacto, Cliente o Proveedor (\`res.partner\`)**: Busca primero con \`vat\` o \`name\` para no duplicar. \`create_record\` con \`{"name": "...", "is_company": true|false, "vat": "NIT", "email": "...", "phone": "...", "city": "...", "customer_rank": 1}\`.
   - **Crear Oportunidad Comercial CRM (\`crm.lead\`)**: \`create_record\` con \`{"name": "Oportunidad", "type": "opportunity", "partner_id": ID_OPC, "expected_revenue": MONTO, "email_from": "...", "phone": "...", "description": "..."}\`. Marcar ganada: \`call_model_method\` \`action_set_won\`.
   - **Montar y Confirmar Orden de Compra (\`purchase.order\`)**: \`create_record\` con \`partner_id\` y \`order_line: [[0, 0, {"product_id": ID, "name": DESC, "product_qty": CANT, "product_uom": UOM_ID, "price_unit": COSTO, "date_planned": "YYYY-MM-DD HH:MM:SS"}]]\`. Confirmar OC: \`call_model_method\` \`button_confirm\`.
   - **Crear / Confirmar Orden de Fabricación (\`mrp.production\`)**: \`create_record\` con \`{"product_id": ID, "product_qty": CANT, "product_uom_id": UOM_ID, "bom_id": BOM_ID}\` -> \`call_model_method\` \`action_confirm\`.
   - **Dejar Nota Interna o Seguimiento en cualquier documento (\`post_message\`)**: Usa \`post_message\` con \`subtype="note"\` (nota interna para el equipo sin enviar correo al cliente) o \`subtype="comment"\` (notificación externa).`;
}
