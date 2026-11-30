/**
 * Complete, empirically verified Odoo 14–19+ schema & query rule registry for the 10 core modules:
 * 1. Contactos (contacts)
 * 2. Facturación y Contabilidad (invoicing)
 * 3. Ventas (sales)
 * 4. Compras (purchases)
 * 5. Inventarios y Almacén (inventory)
 * 6. Fabricación / Manufactura (mrp)
 * 7. Puntos de Venta / POS (pos)
 * 8. Pagos, Tesorería y Conciliación (payments)
 * 9. Proyectos (projects)
 * 10. Tareas y Hojas de Horas / Timesheets (tasks_timesheets)
 */

export const ODOO_MODULES = [
  {
    id: 'contacts',
    title: 'CONTACTOS, CLIENTES Y PROVEEDORES',
    models: ['res.partner', 'res.partner.category', 'res.partner.bank'],
    requiredForEnable: 'res.partner [read]',
    keywords: [
      'contacto', 'contactos', 'cliente', 'clientes', 'proveedor', 'proveedores',
      'nit', 'rut', 'cedula', 'identificacion', 'telefono', 'correo', 'ciudad',
      'direccion', 'tercero', 'terceros', 'cartera',
    ],
    buildRules: () => `### MÓDULO CONTACTOS (\`res.partner\`)
- **Campos seguros (\`search_records\`)**: \`id,name,vat,email,phone,mobile,city,state_id,country_id,is_company,company_type,parent_id,customer_rank,supplier_rank,user_id,category_id,active\`.
- **Filtros exactos**:
  * Clientes activos: \`[["active","=",true],["customer_rank",">",0]]\`.
  * Proveedores activos: \`[["active","=",true],["supplier_rank",">",0]]\`.
  * Empresas vs Personas: \`["is_company","=",true]\` (empresas) / \`["is_company","=",false]\` (contactos individuales; \`parent_id\` apunta a su empresa).
  * Búsqueda por NIT/RUT/CC (\`vat\`): Usa SIEMPRE \`["vat","ilike","NUMERO_SIN_DV"]\` porque en Odoo puede guardarse con o sin guion de dígito de verificación (ej. \`900123456\` o \`900123456-7\`).
- **PROHIBICIÓN \`store=False\` Y \`customer_rank:sum\`**:
  * \`credit\`, \`debit\` y \`total_invoiced\` en \`res.partner\` NO son almacenados; NUNCA los uses en \`domain\` ni en \`aggregate_records\`.
  * **NUNCA sumes \`customer_rank\` (\`customer_rank:sum\`) para contar clientes**: \`customer_rank\` es un contador interno de cuántas facturas/ventas ha tenido un contacto, NO la cantidad de clientes.
  * Para **contar clientes por ciudad o país**: usa \`aggregate_records\` en \`res.partner\` con \`domain=[["active","=",true],["customer_rank",">",0]]\`, \`groupby=["city"]\` (OMITE \`aggregates\`; el servidor devuelve \`__count\` exacto automáticamente).
  * Para **cruzar clientes Y ventas/facturación por ciudad** (Odoo NO soporta \`groupby=["partner_id.city"]\`):
    1. Obtén ventas por cliente con \`aggregate_records\` en \`account.move\` (\`domain=[["move_type","in",["out_invoice","out_refund"]],["state","=","posted"]]\`, \`groupby=["partner_id"]\`, \`aggregates=["amount_total_signed:sum"]\`, \`limit=100\`).
    2. Consulta \`search_records\` en \`res.partner\` con los IDs obtenidos (\`domain=[["id","in",[...]]]\`, \`fields=["id","name","city","country_id"]\`, \`limit=100\`) para asignar la ciudad real a cada cliente. Si hay variantes de escritura (ej. \`"BOGOTÁ, D.C."\` y \`"Bogotá"\`), consólidalas limpiamente y nunca inventes ni infles cifras.`,
  },

  {
    id: 'invoicing',
    title: 'FACTURACIÓN Y CONTABILIDAD',
    models: ['account.move', 'account.move.line', 'account.journal', 'account.tax', 'account.account'],
    requiredForEnable: 'account.move [read], account.move.line [read], account.journal [read]',
    keywords: [
      'factura', 'facturas', 'facturacion', 'facturado', 'nota credito', 'notas credito',
      'devolucion', 'impuesto', 'iva', 'retencion', 'contabilidad', 'asiento', 'apunte',
      'cartera', 'vencida', 'vencidas', 'por cobrar', 'por pagar', 'mora', 'enviada', 'correo',
    ],
    buildRules: (verNum) => {
      const invLineDomain =
        verNum <= 15
          ? `["exclude_from_invoice_tab","=",false],["display_type","=",false],["parent_state","=","posted"],["move_id.move_type","in",["out_invoice","out_refund"]]`
          : `["display_type","=","product"],["parent_state","=","posted"],["move_id.move_type","in",["out_invoice","out_refund"]]`;
      const recFilter =
        verNum <= 15
          ? `["account_id.internal_type","in",["receivable","payable"]]`
          : `["account_type","in",["asset_receivable","liability_payable"]]`;

      return `### MÓDULO FACTURACIÓN Y CONTABILIDAD (\`account.move\`, \`account.move.line\`)
- **Cabecera \`account.move\`** (fechas tipo \`date\` \`YYYY-MM-DD\`, todos \`store=True\`):
  * Campos clave: \`id,name,move_type,state,payment_state,partner_id,invoice_date,invoice_date_due,invoice_origin,ref,invoice_user_id,journal_id,currency_id,amount_untaxed,amount_tax,amount_total,amount_residual,amount_untaxed_signed,amount_total_signed,amount_residual_signed,is_move_sent\`.
  * **REGLA OBLIGATORIA \`move_type\` y \`state\`**: SIEMPRE incluye \`["state","=","posted"]\` (salvo que pidan borradores \`"draft"\` o canceladas \`"cancel"\`) y especifica \`move_type\`:
    - \`"out_invoice"\`: Factura de venta a cliente.
    - \`"out_refund"\`: Nota crédito a cliente (resta a las ventas).
    - \`"in_invoice"\`: Factura de compra de proveedor.
    - \`"in_refund"\`: Nota crédito de proveedor (resta a las compras).
    - \`"entry"\`: Asiento contable puro (NUNCA mezclarlo con facturas).
  * **VENTAS / COMPRAS FACTURADAS NETAS (PRECISIÓN 100% CON NOTAS CRÉDITO)**:
    - \`amount_total\` y \`amount_untaxed\` son siempre positivos incluso en notas crédito.
    - Para obtener la **Facturación Neta Exacta** (Facturas menos Notas Crédito), usa \`aggregate_records\` con \`domain=[["move_type","in",["out_invoice","out_refund"]],["state","=","posted"],["invoice_date",">=","YYYY-MM-DD"],["invoice_date","<=","YYYY-MM-DD"]]\`, \`groupby=["move_type"]\` (o \`["invoice_date:month"]\`), \`aggregates=["amount_untaxed_signed:sum","amount_total_signed:sum","amount_residual_signed:sum","__count"]\`.
  * **Estado de pago (\`payment_state\`)**: \`"not_paid"\` (sin pagar), \`"partial"\` (pago parcial), \`"in_payment"\` (en proceso), \`"paid"\` (pagada), \`"reversed"\` (revertida).
    - **Facturas pendientes de cobro**: \`[["move_type","=","out_invoice"],["state","=","posted"],["payment_state","in",["not_paid","partial","in_payment"]]]\`.
    - **Cartera vencida (en mora)**: añade \`["invoice_date_due","<","HOY_YYYY-MM-DD"]\`.
  * **Envío por correo (\`is_move_sent\`)**: Booleano \`true\`/\`false\` (NUNCA uses \`mail_sent\` ni \`is_sent\`).
- **Líneas de Factura / Apuntes (\`account.move.line\`)**:
  * Campos clave: \`id,move_id,invoice_date,date,partner_id,product_id,name,quantity,price_unit,discount,price_subtotal,price_total,account_id,debit,credit,balance,amount_residual,reconciled,parent_state\`.
  * **Filtro obligatorio para ítems facturados** (excluye impuestos y cuentas CxC/CxP): \`[${invLineDomain}]\`. Para ventas por producto añade \`["move_id.move_type","in",["out_invoice","out_refund"]]\`.
  * **Consulta directa en 1 llamada**: Para ver ítems de una factura específica (ej. \`FE2018\`), consulta \`account.move.line\` directo con \`[["move_id.name","=","FE2018"],${invLineDomain}]\`.
  * **Filtro apuntes CxC/CxP abiertos**: \`[${recFilter},["parent_state","=","posted"],["reconciled","=",false]]\`.`;
    },
  },

  {
    id: 'sales',
    title: 'VENTAS Y COTIZACIONES',
    models: ['sale.order', 'sale.order.line', 'crm.team', 'crm.lead'],
    requiredForEnable: 'sale.order [read], sale.order.line [read]',
    keywords: [
      'venta', 'ventas', 'pedido', 'pedidos', 'cotizacion', 'cotizaciones', 'presupuesto',
      'vendedor', 'comercial', 'equipo de ventas', 'por facturar', 'crm', 'oportunidad', 'lead',
    ],
    buildRules: () => `### MÓDULO VENTAS (\`sale.order\`, \`sale.order.line\`)
- **Cabecera \`sale.order\`** (\`date_order\` es **\`datetime\` UTC** — usa SIEMPRE los límites UTC del contexto):
  * Campos clave (\`store=True\`): \`id,name,partner_id,user_id,team_id,date_order,commitment_date,client_order_ref,amount_untaxed,amount_tax,amount_total,state,invoice_status,currency_id\`.
  * **Estados (\`state\`)**:
    - Cotizaciones / Pipeline pendiente: \`["state","in",["draft","sent"]]\`.
    - **Órdenes de Venta Confirmadas (ventas reales)**: \`["state","in",["sale","done"]]\` (SIEMPRE incluye ambos \`"sale"\` y \`"done"\` para cubrir órdenes bloqueadas en cualquier versión).
    - Canceladas: \`"cancel"\`.
  * **Estado de facturación (\`invoice_status\`)**: \`"to invoice"\` (pendiente por facturar), \`"invoiced"\` (facturado), \`"upselling"\`, \`"no"\`.
  * Totales por vendedor / cliente / mes: \`aggregate_records\` en \`sale.order\` con \`domain=[["state","in",["sale","done"]],["date_order",">=","UTC_START"],["date_order","<=","UTC_END"]]\`, \`groupby=["user_id"]\` o \`["partner_id"]\` o \`["date_order:month"]\`, \`aggregates=["amount_untaxed:sum","amount_total:sum","__count"]\`.
- **Líneas de Venta (\`sale.order.line\`)**:
  * Campos clave (\`store=True\`): \`id,order_id,order_partner_id,salesman_id,product_id,name,product_uom_qty,qty_delivered,qty_invoiced,qty_to_invoice,price_unit,discount,price_subtotal,price_total,state\`.
  * **Filtros obligatorios en líneas**: \`[["state","in",["sale","done"]],["display_type","=",false]]\` (omite notas y secciones).
  * Ranking de productos más vendidos: \`aggregate_records\` en \`sale.order.line\` con \`groupby=["product_id"]\`, \`aggregates=["product_uom_qty:sum","price_subtotal:sum","price_total:sum"]\`, \`order="price_subtotal:sum desc"\`.`,
  },

  {
    id: 'purchases',
    title: 'COMPRAS Y PROVEEDORES',
    models: ['purchase.order', 'purchase.order.line'],
    requiredForEnable: 'purchase.order [read], purchase.order.line [read]',
    keywords: [
      'compra', 'compras', 'orden de compra', 'ordenes de compra', 'solicitud de cotizacion',
      'abastecimiento', 'recepcion', 'recibido', 'pendiente por recibir', 'oc',
    ],
    buildRules: () => `### MÓDULO COMPRAS (\`purchase.order\`, \`purchase.order.line\`)
- **Cabecera \`purchase.order\`** (\`date_order\` y \`date_approve\` son **\`datetime\` UTC**):
  * Campos clave (\`store=True\`): \`id,name,partner_id,partner_ref,user_id,date_order,date_approve,date_planned,amount_untaxed,amount_tax,amount_total,state,invoice_status,receipt_status,currency_id\`.
  * **Estados (\`state\`)**:
    - Solicitudes de cotización / En aprobación: \`["state","in",["draft","sent","to approve"]]\`.
    - **Compras Confirmadas**: \`["state","in",["purchase","done"]]\`.
    - Canceladas: \`"cancel"\`.
  * **Estado de recepción (\`receipt_status\`)**: \`"pending"\` (pendiente recibir mercancía), \`"partial"\` (recepción parcial), \`"full"\` (recibido completo).
  * **Estado de facturación (\`invoice_status\`)**: \`"to invoice"\` (mercancía recibida pendiente de factura de proveedor), \`"invoiced"\`, \`"no"\`.
- **Líneas de Compra (\`purchase.order.line\`)**:
  * Campos clave (\`store=True\`): \`id,order_id,partner_id,product_id,name,product_qty,qty_received,qty_invoiced,product_uom,price_unit,price_subtotal,price_total,date_planned,state\`.
  * Filtra SIEMPRE \`[["state","in",["purchase","done"]],["display_type","=",false]]\`.
- *Nota*: Si \`purchase.order\` no está habilitado en MCP para esta empresa, informa al usuario que habilite \`purchase.order\` y \`purchase.order.line\` (\`[read]\`), y ofrece consultar mientras tanto las **facturas de compra** en \`account.move\` (\`move_type="in_invoice"\`).`,
  },

  {
    id: 'inventory',
    title: 'INVENTARIOS, BODEGAS Y PRODUCTOS',
    models: [
      'stock.quant', 'stock.picking', 'stock.move', 'stock.move.line',
      'stock.location', 'stock.warehouse', 'stock.lot', 'stock.production.lot',
      'product.product', 'product.template', 'product.category',
    ],
    requiredForEnable: 'stock.quant [read], stock.picking [read], stock.move [read], product.product [read], product.template [read]',
    keywords: [
      'inventario', 'inventarios', 'stock', 'existencia', 'existencias', 'bodega', 'bodegas',
      'almacen', 'ubicacion', 'producto', 'productos', 'catalogo', 'precio', 'costo',
      'transferencia', 'remision', 'albaran', 'despacho', 'entrega', 'entrada', 'salida',
      'kardex', 'lote', 'serie', 'agotado',
    ],
    buildRules: (verNum, enabledSet) => {
      const moveQtyField = verNum <= 16 ? 'quantity_done' : 'quantity';
      const moveLineQtyField = verNum <= 16 ? 'qty_done' : 'quantity';
      const lotModel = verNum <= 15 ? 'stock.production.lot' : 'stock.lot';
      const hasStock =
        !enabledSet || enabledSet.size === 0 || enabledSet.has('stock.quant') || enabledSet.has('stock.picking') || enabledSet.has('stock.move');
      const prodTypeRule =
        verNum >= 18
          ? hasStock
            ? `\`type\` ("consu"=Bienes, "service"=Servicio, "combo"=Combo) + \`is_storable\` (\`true\`=controla stock)`
            : `\`type\` ("consu"=Bienes, "service"=Servicio, "combo"=Combo; módulo \`stock\` no activo)`
          : `\`detailed_type\` ("product"=Almacenable, "consu"=Consumible, "service"=Servicio)`;

      return `### MÓDULO INVENTARIOS, LOGÍSTICA Y PRODUCTOS
- **1. Existencias Reales en Bodega (\`stock.quant\`) — FUENTE OFICIAL DE STOCK**:
  * **REGLA CRÍTICA**: NUNCA uses \`aggregate_records\` sobre \`product.product.qty_available\` (\`store=False\`). Para stock total, stock por bodega o productos con mayor existencia usa **SIEMPRE \`stock.quant\`** con **\`[["location_id.usage","=","internal"]]\`** (obligatorio para excluir ubicaciones virtuales de clientes/proveedores/producción).
  * Campos \`stock.quant\` (\`store=True\`): \`id,product_id,location_id,lot_id,quantity,reserved_quantity,available_quantity\`.
  * Stock consolidado por producto: \`aggregate_records\` en \`stock.quant\` con \`domain=[["location_id.usage","=","internal"]]\`, \`groupby=["product_id"]\` (o \`["location_id","product_id"]\`), \`aggregates=["quantity:sum","reserved_quantity:sum"]\`, \`order="quantity:sum desc"\`.
- **2. Recepciones, Despachos y Transferencias (\`stock.picking\`)**:
  * Campos clave: \`id,name,origin,partner_id,picking_type_id,picking_type_code,location_id,location_dest_id,scheduled_date,date_done,state\`.
  * Tipo (\`picking_type_code\` o \`picking_type_id.code\`): \`"incoming"\` (entradas/compras), \`"outgoing"\` (despachos/ventas), \`"internal"\` (traslados internos).
  * Estados (\`state\`): \`"draft"\`, \`"waiting"\`, \`"confirmed"\` (esperando disponibilidad), \`"assigned"\` (listo para despachar/recibir), \`"done"\` (realizado; filtra por \`date_done\` en UTC), \`"cancel"\`.
- **3. Movimientos / Kardex (\`stock.move\` y \`stock.move.line\`) y Lotes (\`${lotModel}\`)**:
  * \`stock.move\`: \`id,date,reference,origin,picking_id,product_id,product_uom_qty,${moveQtyField},product_uom,location_id,location_dest_id,state\` (\`product_uom_qty\`=demanda, \`${moveQtyField}\`=cantidad realizada; filtra \`state="done"\` para kardex real).
  * \`stock.move.line\`: \`id,date,reference,product_id,lot_id,${moveLineQtyField},location_id,location_dest_id,state\`.
- **4. Catálogo de Productos (\`product.product\` / \`product.template\`)**:
  * Tipo de producto en Odoo ${verNum}: ${prodTypeRule}.
  * Campos seguros en \`search_records\`: \`id,name,default_code,barcode,categ_id,list_price,standard_price,uom_id,active${hasStock ? ',qty_available,virtual_available' : ''}\`.
  * **REGLA \`_inherits\`**: En \`product.product\`, \`categ_id\` y \`list_price\` son \`store=False\`; si necesitas \`aggregate_records\` por categoría (\`categ_id\`), hazlo sobre \`product.template\`.`;
    },
  },

  {
    id: 'mrp',
    title: 'FABRICACIÓN / MANUFACTURA (MRP)',
    models: ['mrp.production', 'mrp.bom', 'mrp.bom.line', 'mrp.workorder', 'mrp.workcenter'],
    requiredForEnable: 'mrp.production [read], mrp.bom [read], mrp.bom.line [read], mrp.workorder [read], stock.move [read]',
    keywords: [
      'fabricacion', 'manufactura', 'produccion', 'mrp', 'orden de produccion',
      'orden de manufactura', 'materia prima', 'consumo', 'bom', 'lista de materiales',
      'receta', 'orden de trabajo', 'centro de trabajo', 'producto terminado',
    ],
    buildRules: (verNum) => {
      const startField = verNum <= 16 ? 'date_planned_start' : 'date_start';
      const endField = verNum <= 16 ? 'date_planned_finished' : 'date_finished';
      const moveQtyField = verNum <= 16 ? 'quantity_done' : 'quantity';

      return `### MÓDULO FABRICACIÓN / MRP (\`mrp.production\`, \`mrp.bom\`, \`mrp.workorder\`, \`stock.move\`)
- **Órdenes de Manufactura (\`mrp.production\`)** (\`${startField}\`/\`${endField}\` en UTC):
  * Campos clave (\`store=True\`): \`id,name,product_id,product_qty,qty_produced,product_uom_id,bom_id,${startField},${endField},user_id,origin,state\`.
  * Estados (\`state\`): \`"draft"\`, \`"confirmed"\`, \`"progress"\` (en proceso), \`"to_close"\` (por cerrar), \`"done"\` (finalizada), \`"cancel"\`.
- **Consumos de Materia Prima vs Planeado (\`stock.move\`)**:
  * Filtra \`[["raw_material_production_id","!=",false]]\` (o directo por orden en 1 llamada: \`[["raw_material_production_id.name","=","WH/MO/00001"]]\`).
  * Campos: \`id,raw_material_production_id,product_id,product_uom_qty,${moveQtyField},product_uom,state\` (\`product_uom_qty\` = planeado según receta BoM; \`${moveQtyField}\` = consumo real ejecutado).
- **Producto Terminado Generado (\`stock.move\`)**:
  * Filtra \`[["production_id","!=",false]]\`, campos: \`id,production_id,product_id,product_uom_qty,${moveQtyField},state\`.
- **Listas de Materiales / Recetas (\`mrp.bom\` y \`mrp.bom.line\`)**:
  * Cabecera \`mrp.bom\`: \`id,code,product_tmpl_id,product_id,product_qty,product_uom_id,type,active\` (\`type\`: \`"normal"\`=manufactura, \`"phantom"\`=kit).
  * Ingredientes \`mrp.bom.line\`: \`id,bom_id,product_id,product_qty,product_uom_id\` (filtra directo \`[["bom_id.product_tmpl_id.name","ilike","NOMBRE"]]\`).
- **Órdenes y Centros de Trabajo (\`mrp.workorder\` / \`mrp.workcenter\`)**:
  * \`mrp.workorder\`: \`id,name,production_id,workcenter_id,product_id,qty_produced,duration_expected,duration,state\` (\`duration_expected\` vs \`duration\` en minutos).`;
    },
  },

  {
    id: 'pos',
    title: 'PUNTO DE VENTA (POS)',
    models: ['pos.order', 'pos.order.line', 'pos.session', 'pos.config', 'pos.payment', 'pos.payment.method'],
    requiredForEnable: 'pos.order [read], pos.order.line [read], pos.session [read], pos.payment [read], pos.config [read]',
    keywords: [
      'pos', 'punto de venta', 'puntos de venta', 'mostrador', 'caja registradora',
      'tirilla', 'ticket', 'cajero', 'sesion', 'arqueo', 'cierre de caja', 'tienda',
    ],
    buildRules: () => `### MÓDULO PUNTO DE VENTA / POS (\`pos.order\`, \`pos.order.line\`, \`pos.session\`, \`pos.payment\`)
- **IMPORTANTE**: Las ventas de mostrador/caja se guardan en \`pos.order\` (NO en \`sale.order\`).
- **Tickets / Órdenes POS (\`pos.order\`)** (\`date_order\` en **\`datetime\` UTC**):
  * Campos clave (\`store=True\`): \`id,name,pos_reference,date_order,session_id,config_id,partner_id,user_id,employee_id,amount_total,amount_tax,amount_paid,amount_return,account_move,state\`.
  * **Estados (\`state\`)**: \`"draft"\` (abierta), \`"paid"\` (pagada en sesión activa), \`"done"\` (publicada/sesión cerrada), \`"invoiced"\` (facturada), \`"cancel"\`.
  * **Filtro obligatorio Ventas POS Reales**: \`[["state","in",["paid","done","invoiced"]]]\`. (Los reembolsos POS tienen \`amount_total < 0\`, por lo que \`amount_total:sum\` da la venta neta exacta).
  * Ventas por sucursal/POS, cajero o día: \`aggregate_records\` en \`pos.order\` con \`groupby=["config_id"]\`, \`["employee_id"]\` o \`["date_order:day"]\`, \`aggregates=["amount_total:sum","amount_tax:sum","__count"]\`.
- **Ítems Vendidos en POS (\`pos.order.line\`)**:
  * Filtra \`[["order_id.state","in",["paid","done","invoiced"]]]\`.
  * Campos (\`store=True\`): \`id,order_id,product_id,full_product_name,qty,price_unit,discount,price_subtotal,price_subtotal_incl\`.
- **Recaudo por Medio de Pago POS (\`pos.payment\`)**:
  * \`aggregate_records\` en \`pos.payment\` con \`domain=[["pos_order_id.state","in",["paid","done","invoiced"]],["payment_date",">=","UTC_START"],["payment_date","<=","UTC_END"]]\`, \`groupby=["payment_method_id"]\`, \`aggregates=["amount:sum","__count"]\`.
- **Sesiones y Arqueos de Caja (\`pos.session\`)**:
  * Campos: \`id,name,config_id,user_id,start_at,stop_at,cash_register_balance_start,cash_register_balance_end_real,cash_register_difference,total_payments_amount,order_count,state\` (\`"opening_control"\`, \`"opened"\`, \`"closing_control"\`, \`"closed"\`).`,
  },

  {
    id: 'payments',
    title: 'PAGOS, TESORERÍA Y CONCILIACIÓN BANCARIA',
    models: ['account.payment', 'account.bank.statement.line', 'account.partial.reconcile', 'account.journal'],
    requiredForEnable: 'account.payment [read,create,write], account.journal [read], account.move.line [read], account.partial.reconcile [read,create], account.bank.statement.line [read,write]',
    keywords: [
      'pago', 'pagos', 'recibo de caja', 'recibos de caja', 'comprobante de egreso',
      'comprobantes de egreso', 'egreso', 'egresos', 'recaudo', 'cobro', 'cobros',
      'tesoreria', 'banco', 'bancos', 'diario', 'conciliar', 'conciliacion', 'extracto',
    ],
    buildRules: (verNum, enabledSet) => {
      const payRefField = verNum >= 18 ? 'memo' : 'ref';
      const payValidDomain =
        verNum >= 18 ? `["state","in",["in_process","paid"]]` : `["state","=","posted"]`;
      const payStatesDoc =
        verNum >= 18
          ? `"draft"=borrador, "in_process"=en proceso, "paid"=pagado/conciliado, "canceled"=cancelado`
          : `"draft"=borrador, "posted"=publicado/confirmado, "cancel"=cancelado`;
      const recFilter =
        verNum <= 15
          ? `["account_id.internal_type","in",["receivable","payable"]]`
          : `["account_type","in",["asset_receivable","liability_payable"]]`;
      const hasPaymentModel = !enabledSet || enabledSet.size === 0 || enabledSet.has('account.payment');

      return `### MÓDULO PAGOS, TESORERÍA Y CONCILIACIÓN (\`account.payment\`, \`account.journal\`, \`account.bank.statement.line\`)
- **Pagos (\`account.payment\`) en Odoo ${verNum}**:
  * Campos clave (\`search_records\`): \`id,name,date,partner_id,amount,payment_type,partner_type,journal_id,state,move_id,is_reconciled,${payRefField},currency_id\`.
  * **Tipos**:
    - **Recibos de Caja (Cobros de clientes)**: \`["payment_type","=","inbound"]\` (\`partner_type="customer"\`).
    - **Comprobantes de Egreso (Pagos a proveedores)**: \`["payment_type","=","outbound"]\` (\`partner_type="supplier"\`).
  * **Estados (${verNum})**: ${payStatesDoc}. Para pagos efectivos filtra SIEMPRE \`[${payValidDomain}]\`.
  * **REGLA CRÍTICA DE AGREGACIÓN (\`_inherits\` en \`account.payment\`)**:
    - En \`account.payment\`, \`date\` y \`journal_id\`${verNum <= 17 ? ' y `state`' : ''} se heredan de \`move_id\` (\`store=False\` en SQL). Funcionan perfecto en \`search_records\` (\`domain\` y \`fields\`), pero **NO los pongas en \`groupby\` de \`aggregate_records\` sobre \`account.payment\`** (en \`account.payment\` agrupa solo por \`payment_type\`, \`partner_type\`, \`partner_id\`, \`is_reconciled\` con \`aggregates=["amount:sum","__count"]\`). Para agrupar pagos por mes (\`date:month\`) o por banco/diario (\`journal_id\`), usa \`search_records\` en \`account.payment\` o \`aggregate_records\` en \`account.move\` con \`[["journal_id.type","in",["bank","cash"]],["state","=","posted"]]\`.
  ${!hasPaymentModel ? `* **NOTA TENANT ACTUAL**: \`account.payment\` no está en \`list_models\`; consulta movimientos de tesorería en \`account.move\` / \`account.move.line\` filtrando diarios \`[["journal_id.type","in",["bank","cash"]],["state","=","posted"]]\` o indica habilitar \`account.payment [read]\`.` : ''}
- **Procedimiento Exacto de Registro y Conciliación (Sin Error RPC)**:
  1. **Crear pago**: \`create_record\` en \`account.payment\` con \`{"payment_type":"inbound"|"outbound","partner_type":"customer"|"supplier","partner_id":ID,"amount":MONTO,"date":"YYYY-MM-DD","journal_id":ID_BANCO_CAJA,"${payRefField}":"Referencia"}\` (busca antes \`journal_id\` en \`account.journal\` con \`[["type","in",["bank","cash"]]]\`).
  2. **Confirmar pago**: \`call_model_method\` \`model="account.payment"\`, \`method="action_post"\`, \`record_ids=[ID_PAGO]\`.
  3. **Conciliar pago con factura**: NUNCA llames \`reconcile()\` ni \`js_assign_outstanding_line()\`. Busca en \`account.move.line\` con \`domain=[["move_id","in",[ID_FACTURA,ID_MOVE_PAGO]],${recFilter},["reconciled","=",false]]\`, toma la línea con \`debit > 0\` (\`debit_move_id\`) y la línea con \`credit > 0\` (\`credit_move_id\`), e inserta en \`account.partial.reconcile\` vía \`create_record\`: \`{"debit_move_id":ID_DEB,"credit_move_id":ID_CRED,"amount":MONTO}\`.
  4. **Conciliar extracto bancario (\`account.bank.statement.line\`)**: Busca \`[["is_reconciled","=",false]]\`, cruza sus apuntes en \`account.partial.reconcile\` y marca el extracto con \`update_record\` \`{"is_reconciled":true}\`.`;
    },
  },

  {
    id: 'projects',
    title: 'PROYECTOS',
    models: ['project.project', 'project.project.stage', 'project.update', 'account.analytic.account'],
    requiredForEnable: 'project.project [read]',
    keywords: [
      'proyecto', 'proyectos', 'portafolio', 'rentabilidad proyecto', 'avance proyecto',
      'gerente de proyecto', 'hito', 'milestone',
    ],
    buildRules: (verNum) => {
      const hoursField = verNum <= 16 ? 'planned_hours' : 'allocated_hours';
      return `### MÓDULO PROYECTOS (\`project.project\`)
- **Campos clave en \`search_records\`**: \`id,name,user_id,partner_id,stage_id,date_start,date,${hoursField},effective_hours,open_task_count,task_count,last_update_status,active\`.
  * \`user_id\`: Gerente/responsable del proyecto. \`partner_id\`: Cliente asociado. \`date\`: Fecha límite/fin.
  * \`last_update_status\`: \`"on_track"\` (a tiempo), \`"at_risk"\` (en riesgo), \`"off_track"\` (atrasado), \`"on_hold"\` (en pausa), \`"done"\` (completado).
- **REGLA \`store=False\`**: En \`project.project\`, \`effective_hours\`, \`task_count\` y \`open_task_count\` son \`store=False\`; consúltalos con \`search_records\` en \`project.project\`. Para agrupar/sumar horas o tareas por proyecto en servidor, usa \`aggregate_records\` en \`project.task\` (\`groupby=["project_id"]\`) o en \`account.analytic.line\` (\`domain=[["project_id","!=",false]]\`, \`groupby=["project_id"]\`, \`aggregates=["unit_amount:sum"]\`).`;
    },
  },

  {
    id: 'tasks_timesheets',
    title: 'TAREAS Y HOJAS DE HORAS (TIMESHEETS)',
    models: ['project.task', 'project.task.type', 'account.analytic.line', 'timesheets.analysis.report', 'hr.employee'],
    requiredForEnable: 'project.task [read], account.analytic.line [read], hr.employee [read]',
    keywords: [
      'tarea', 'tareas', 'subtarea', 'asignacion', 'pendiente', 'kanban', 'etapa',
      'hoja de horas', 'hojas de horas', 'parte de horas', 'timesheet', 'timesheets',
      'horas trabajadas', 'horas registradas', 'empleado', 'empleados', 'colaborador',
    ],
    buildRules: (verNum) => {
      const userField = verNum >= 15 ? 'user_ids' : 'user_id';
      const hoursField = verNum <= 16 ? 'planned_hours' : 'allocated_hours';
      const stateRule =
        verNum >= 16
          ? `\`state\` (\`store=True\`): \`"01_in_progress"\` (En progreso), \`"02_changes_requested"\` (Cambios solicitados), \`"03_approved"\` (Aprobada), \`"04_waiting_normal"\` (En espera), \`"1_done"\` (Hecha/Cerrada), \`"1_canceled"\` (Cancelada). Tareas abiertas/pendientes: \`[["active","=",true],["state","not in",["1_done","1_canceled"]]]\` (NO filtres por \`is_closed\`, usa \`state\`).`
          : `\`stage_id\` + \`kanban_state\` (\`"normal"\`, \`"done"\`, \`"blocked"\`). Tareas abiertas: \`[["active","=",true],["stage_id.is_closed","=",false]]\`.`;

      return `### MÓDULO TAREAS Y HOJAS DE HORAS (\`project.task\`, \`account.analytic.line\`, \`hr.employee\`)
- **Tareas (\`project.task\`) en Odoo ${verNum}**:
  * Campos clave (\`store=True\`): \`id,name,project_id,parent_id,${userField},partner_id,stage_id,${verNum >= 16 ? 'state,' : 'kanban_state,'}priority,date_deadline,${hoursField},effective_hours,remaining_hours,progress\`.
  * **Responsables**: En Odoo ${verNum} el campo es **\`${userField}\`**${verNum >= 15 ? ' (Many2many — NUNCA uses `user_id` en `project.task`)' : ''}. Filtrar por empleado/usuario asignado: \`[["${userField}.name","ilike","NOMBRE"]]\`.
  * **Estados**: ${stateRule}
  * Agrupación exacta: \`aggregate_records\` en \`project.task\` soporta \`groupby=["project_id"]\`, \`["stage_id"]\`${verNum >= 16 ? ', `["state"]`' : ''} con \`aggregates=["${hoursField}:sum","effective_hours:sum","remaining_hours:sum","__count"]\`.
- **Hojas de Horas / Timesheets (\`account.analytic.line\`)**:
  * **REGLA OBLIGATORIA**: Incluye SIEMPRE \`["project_id","!=",false]\` en el \`domain\` para traer solo registros de horas de proyectos y excluir apuntes analíticos contables.
  * Campos clave (\`store=True\`, fecha \`date\` tipo \`YYYY-MM-DD\`): \`id,date,employee_id,user_id,project_id,task_id,name,unit_amount,amount\`. (\`unit_amount\` = horas en formato decimal, ej. \`37.5\` = \`37:30\`, \`11.1667\` = \`11:10\`).
  * **FORMATO VISUAL IDÉNTICO A ODOO (\`float_time\`)**: Odoo muestra las horas en su interfaz como \`HH:MM\` (multiplicando la parte decimal por 60: \`0.5 → 30 min\`, \`0.1667 → 10 min\`). Presenta SIEMPRE las horas en formato **\`HH:MM (decimal h)\`** (ej. \`37:30 (37.5 h)\`, \`11:10 (11.17 h)\`) e incluye totales por empleado y gran total para que coincida 100% visualmente con la tabla dinámica de Odoo.
  * **Totales de horas por empleado / proyecto / mes**: Usa \`aggregate_records\` en \`account.analytic.line\` con \`domain=[["project_id","!=",false],["date",">=","YYYY-MM-DD"],["date","<=","YYYY-MM-DD"]]\`, \`groupby=["employee_id"]\` o \`["project_id"]\` o \`["employee_id","project_id"]\` o \`["date:month"]\`, \`aggregates=["unit_amount:sum","__count"]\`.`;
    },
  },
];

/**
 * Selects which module rule blocks to include in the prompt:
 * 1. Every module that has at least one model enabled in `enabledModelsMap` is ALWAYS included.
 * 2. Any module whose keywords appear in `userMessage` (so even if disabled in MCP, the assistant
 *    knows the exact model names & fallback alternatives to guide the user).
 * 3. If `enabledModelsMap` is empty/unknown, includes matching modules + core business modules
 *    (or all modules if no specific keyword matched).
 */
export function selectRelevantModules(enabledModelsMap, userMessage = '') {
  const normalizedMsg = normalizeTextForMatch(userMessage);
  const hasKnownEnabled = enabledModelsMap && enabledModelsMap.size > 0;

  const selected = [];

  for (const mod of ODOO_MODULES) {
    const isEnabledInMcp =
      hasKnownEnabled && mod.models.some((m) => enabledModelsMap.has(m));
    const matchesUserIntent =
      normalizedMsg.length > 0 &&
      mod.keywords.some((kw) => normalizedMsg.includes(normalizeTextForMatch(kw)));

    if (hasKnownEnabled) {
      if (isEnabledInMcp || matchesUserIntent) {
        selected.push(mod);
      }
    } else if (matchesUserIntent) {
      selected.push(mod);
    }
  }

  // Fallback when enabledModelsMap is unknown and message is generic (e.g. "resumen general del negocio")
  if (selected.length === 0) {
    return ODOO_MODULES;
  }

  return selected;
}

function normalizeTextForMatch(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}
