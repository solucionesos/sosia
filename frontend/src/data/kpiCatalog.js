export const KPI_ROLES = [
  {
    id: 'ceo',
    icon: '🏢',
    name: 'Gerencia General / CEO',
    description: 'Pulso ejecutivo, ingresos, liquidez y geografía',
    kpis: [
      {
        title: 'Facturación neta: mes actual vs. anterior',
        prompt:
          'Compara en una gráfica de barras y tabla la facturación neta (facturas menos notas crédito) del mes actual contra el mes anterior.',
      },
      {
        title: 'Tendencia mensual de facturación del año',
        prompt:
          'Muéstrame una gráfica de línea con la facturación mensual neta del año actual.',
      },
      {
        title: 'Cartera por cobrar y edades (30/60/90+ días)',
        prompt:
          '¿Cuánto nos deben hoy en total los clientes y cuánto de esa cartera ya está vencida? Clasifica la cartera vencida por edades (1-30 días, 31-60 días, 61-90 días y más de 90 días) en tabla y gráfica de barras.',
      },
      {
        title: 'Ingresos recibidos ayer y hoy',
        prompt:
          '¿Qué ingresos (recibos de caja / pagos de clientes) entraron ayer y hoy? Muéstralos con fecha, cliente, diario/banco y monto total por moneda.',
      },
      {
        title: 'Gastos y costos disparados vs. promedio',
        prompt:
          '¿Qué gastos o costos (facturas de proveedores) se dispararon este mes frente al promedio mensual de los últimos 3 meses? Muestra los mayores incrementos por proveedor y porcentaje de variación.',
      },
      {
        title: 'Mapa de clientes y ventas por ciudad',
        prompt: 'Genera un mapa de clientes y ventas por ciudad.',
      },
      {
        title: 'Pulso ejecutivo de hoy',
        prompt:
          'Dame un resumen ejecutivo de hoy: 1) ventas confirmadas únicamente con fecha de hoy, 2) facturas de venta publicadas únicamente con fecha de hoy, y 3) total actual de pedidos confirmados pendientes por facturar.',
      },
    ],
  },
  {
    id: 'finance',
    icon: '💰',
    name: 'Administración y Finanzas',
    description: 'Cartera vencida, tesorería, impuestos y envío DIAN',
    kpis: [
      {
        title: 'Pagos obligatorios que vencen hoy y esta semana',
        prompt:
          '¿Qué pagos obligatorios a proveedores (facturas de compra abiertas) vencen hoy y en los próximos 7 días? Ordénalos por fecha de vencimiento indicando proveedor, factura y saldo pendiente.',
      },
      {
        title: 'Deuda a proveedores: vencidos y por vencer',
        prompt:
          '¿A qué proveedores les debemos hoy? Separa las facturas vencidas de las que están por vencer, mostrando proveedor, saldo pendiente por moneda y fecha de vencimiento más próxima.',
      },
      {
        title: 'Top 15 clientes morosos para llamar hoy',
        prompt:
          '¿Quiénes son los 15 clientes con mayor saldo vencido a los que hay que llamar hoy? Incluye saldo vencido, factura/fecha de vencimiento más antigua y su teléfono/correo de contacto.',
      },
      {
        title: 'Facturas electrónicas de ayer (estado DIAN)',
        prompt:
          '¿Todas las facturas electrónicas de venta de ayer fueron emitidas, enviadas y aceptadas correctamente (DIAN / EDI)? Lista las facturas de ayer con su estado contable, envío por correo y estado electrónico/DIAN si aplica.',
      },
      {
        title: 'Facturas publicadas sin enviar por correo',
        prompt:
          'Muéstrame las facturas de venta publicadas este mes que aún no han sido enviadas por correo.',
      },
      {
        title: 'Recibos de caja vs. egresos del mes',
        prompt:
          'Genera una gráfica comparativa y resumen de recibos de caja vs. comprobantes de egreso del mes actual.',
      },
      {
        title: 'Facturas de proveedores del mes',
        prompt:
          'Resumen de facturas de compra de proveedores del mes actual agrupadas por proveedor y estado de pago.',
      },
      {
        title: 'Consolidado tributario del mes',
        prompt:
          '¿Cuánto fue el subtotal sin impuestos, el valor de impuestos/IVA y el total facturado en ventas este mes?',
      },
    ],
  },
  {
    id: 'sales',
    icon: '📈',
    name: 'Jefe Comercial / Ventas',
    description: 'Metas, vendedores, conversión y top productos',
    kpis: [
      {
        title: 'Ranking de ventas por vendedor (Gráfica)',
        prompt:
          'Genera una gráfica de barras con las ventas confirmadas del mes actual por vendedor y cantidad de pedidos.',
      },
      {
        title: 'Conversión: cotizaciones vs. ventas',
        prompt:
          '¿Cuántas cotizaciones están en borrador/enviadas vs. órdenes de venta confirmadas este mes y cuál es su monto total?',
      },
      {
        title: 'Ticket promedio (AOV) del trimestre',
        prompt:
          'Calcula el ticket promedio por orden de venta confirmada en los últimos 3 meses.',
      },
      {
        title: 'Órdenes confirmadas por facturar',
        prompt:
          'Lista las órdenes de venta confirmadas cuyo estado de facturación está pendiente por facturar.',
      },
      {
        title: 'Clientes morosos con nuevos pedidos abiertos',
        prompt:
          '¿Hay algún cliente con facturas vencidas (moroso) intentando hacer un nuevo pedido o con cotización/pedido reciente abierto? Cruza clientes con cartera vencida contra pedidos recientes en borrador, enviados o confirmados para alertar antes de despachar.',
      },
      {
        title: 'Clientes frecuentes que dejaron de comprar',
        prompt:
          '¿Qué clientes frecuentes (con al menos 2 compras en los últimos 6 meses) dejaron de comprarnos en los últimos 45 días? Indica su última fecha de compra y total histórico reciente.',
      },
      {
        title: 'Productos de mayor movimiento vs. sin rotación',
        prompt:
          '¿Qué productos o servicios se están moviendo más este mes (top 10 en monto y cantidad con gráfica horizontal) y cuáles productos que se vendían en los últimos 3 meses dejaron de rotar (0 ventas en los últimos 30 días)?',
      },
    ],
  },
  {
    id: 'inventory',
    icon: '📦',
    name: 'Inventarios y Compras',
    description: 'Existencias reales, alertas de stock y órdenes de compra',
    kpis: [
      {
        title: 'Top 20 productos con mayor stock real',
        prompt:
          'Muéstrame el top 20 de productos con mayor stock disponible en ubicaciones internas y su cantidad reservada.',
      },
      {
        title: 'Alta rotación agotados o bajo stock mínimo',
        prompt:
          '¿Qué productos de alta rotación (con ventas recientes) están agotados o por debajo del stock mínimo (≤ 5 unidades disponibles en ubicaciones internas)?',
      },
      {
        title: 'Pedidos pendientes por despachar o atrasados',
        prompt:
          '¿Qué pedidos de clientes están pendientes por despachar o tienen retraso en entrega respecto a su fecha programada? Incluye cliente, documento origen, fecha programada y estado.',
      },
      {
        title: 'Órdenes de compra por recibir o facturar',
        prompt:
          'Lista las órdenes de compra confirmadas pendientes de recepción o pendientes de factura de proveedor.',
      },
    ],
  },
  {
    id: 'mrp_pos',
    icon: '🏭',
    name: 'Producción (MRP) y POS',
    description: 'Órdenes de manufactura, BoM, cajas y medios de pago',
    kpis: [
      {
        title: 'Estado de órdenes de fabricación',
        prompt:
          'Resumen y gráfica de órdenes de fabricación agrupadas por estado y cantidades producidas.',
      },
      {
        title: 'Consumo real de materia prima vs. BoM',
        prompt:
          'En las últimas órdenes de manufactura, compara el consumo planeado según BoM contra el consumo real ejecutado.',
      },
      {
        title: 'Ventas POS de hoy por medio de pago',
        prompt:
          'Genera una gráfica de torta con las ventas de Punto de Venta (POS) de hoy desglosadas por medio de pago.',
      },
      {
        title: 'Cierres y arqueos de caja POS',
        prompt:
          'Muéstrame las últimas 10 sesiones de Punto de Venta cerradas e indica si hubo diferencias en el arqueo de caja.',
      },
    ],
  },
  {
    id: 'projects',
    icon: '📁',
    name: 'Proyectos y Tareas',
    description: 'Horas invertidas, carga del equipo y vencimientos',
    kpis: [
      {
        title: 'Horas invertidas por empleado (Gráfica)',
        prompt:
          'Genera una gráfica de barras y tabla con las horas invertidas por cada empleado en el mes actual.',
      },
      {
        title: 'Proyectos activos: asignadas vs. ejecutadas',
        prompt:
          'Lista los proyectos activos comparando horas asignadas vs. horas ejecutadas y su estado actual.',
      },
      {
        title: 'Tareas abiertas vencidas o próximas',
        prompt:
          'Muéstrame las tareas abiertas cuya fecha límite ya venció o vence esta semana, agrupadas por responsable.',
      },
      {
        title: 'Horas trabajadas por proyecto este mes',
        prompt:
          'Genera una tabla y gráfica con el total de horas trabajadas por proyecto en el mes actual.',
      },
    ],
  },
];

export const ACTION_CATEGORIES = [
  {
    id: 'act_sales',
    icon: '🛒',
    name: 'Ventas, Cotizaciones y CRM',
    description: 'Montar cotizaciones, confirmar pedidos, enviar correos y leads',
    actions: [
      {
        title: 'Montar nueva cotización de venta',
        template:
          'Monta una cotización en borrador para el cliente "[Nombre Cliente]" con: [Cantidad] unidades del producto "[Nombre Producto]".',
      },
      {
        title: 'Crear y confirmar pedido de venta',
        template:
          'Crea y confirma a pedido de venta una orden para el cliente "[Nombre Cliente]" con: [Cantidad] x "[Nombre Producto]" a precio unitario [Precio].',
      },
      {
        title: 'Confirmar cotización existente',
        template:
          'Confirma la cotización [S000XX] para convertirla en pedido de venta.',
      },
      {
        title: 'Enviar cotización / pedido por correo',
        template:
          'Envía por correo electrónico al cliente la cotización/pedido [S000XX].',
      },
      {
        title: 'Crear oportunidad comercial en CRM',
        template:
          'Crea una oportunidad en CRM llamada "[Nombre Oportunidad]" para el cliente "[Nombre Cliente]" por un ingreso estimado de [Monto] COP.',
      },
    ],
  },
  {
    id: 'act_invoicing',
    icon: '🧾',
    name: 'Facturación y Notas Crédito',
    description: 'Generar facturas, facturar pedidos, publicar y enviar por email',
    actions: [
      {
        title: 'Generar factura de venta directa (borrador)',
        template:
          'Genera una factura de venta en borrador para el cliente "[Nombre Cliente]" con fecha de hoy por: [Cantidad] x "[Nombre Producto]" a [Precio] cada uno.',
      },
      {
        title: 'Facturar un pedido de venta confirmado',
        template:
          'Genera la factura de cliente correspondiente al pedido de venta confirmado [S000XX].',
      },
      {
        title: 'Publicar / confirmar factura en borrador',
        template:
          'Publica y confirma en contabilidad la factura en borrador con ID o número [Borrador / ID].',
      },
      {
        title: 'Enviar factura por correo al cliente',
        template:
          'Envía por correo electrónico al cliente la factura publicada [Número Factura, ej. FE2018 o INV/2026/0001].',
      },
      {
        title: 'Registrar factura de compra de proveedor',
        template:
          'Registra una factura de compra en borrador del proveedor "[Nombre Proveedor]", referencia "[Nro Factura Proveedor]", con: [Cantidad] x "[Producto/Servicio]" a [Costo].',
      },
      {
        title: 'Generar nota crédito sobre factura',
        template:
          'Genera una nota crédito en borrador para revertir la factura [Número Factura] por motivo "[Motivo de devolución/ajuste]".',
      },
    ],
  },
  {
    id: 'act_payments',
    icon: '💳',
    name: 'Pagos, Recibos y Conciliación',
    description: 'Reportar cobros, egresos a proveedores y cruzar con facturas',
    actions: [
      {
        title: 'Reportar pago de cliente y conciliar factura',
        template:
          'Registra y confirma un recibo de caja (pago de cliente) de "[Nombre Cliente]" por [Monto] COP en el diario "[Banco o Efectivo]" con fecha de hoy, y concílialo con la factura [Número Factura].',
      },
      {
        title: 'Reportar anticipo / recibo de caja sin factura',
        template:
          'Registra y publica un recibo de caja del cliente "[Nombre Cliente]" por [Monto] COP en el diario "[Banco o Efectivo]" con referencia "[Concepto]".',
      },
      {
        title: 'Registrar comprobante de egreso a proveedor',
        template:
          'Registra y confirma un pago a proveedor (egreso) para "[Nombre Proveedor]" por [Monto] COP desde el diario "[Banco o Efectivo]" y crúzalo con la factura [Número Factura].',
      },
      {
        title: 'Conciliar extractos bancarios pendientes',
        template:
          'Revisa las líneas de extracto bancario pendientes por conciliar y cruza las que tengan contrapartida exacta en contabilidad.',
      },
    ],
  },
  {
    id: 'act_projects',
    icon: '⏱️',
    name: 'Proyectos, Tareas y Tiempos',
    description: 'Reportar horas ejecutadas, crear tareas, proyectos y cambiar etapas',
    actions: [
      {
        title: 'Reportar horas ejecutadas en tarea (Timesheet)',
        template:
          'Registra [2.5] horas hoy para el empleado "[Nombre Empleado]" en el proyecto "[Nombre Proyecto]", tarea "[Nombre Tarea]": "[Descripción del trabajo realizado]".',
      },
      {
        title: 'Crear nueva tarea en un proyecto',
        template:
          'Crea una tarea llamada "[Título Tarea]" dentro del proyecto "[Nombre Proyecto]", asignada a "[Nombre Usuario]", con [Horas] horas asignadas y fecha límite [YYYY-MM-DD].',
      },
      {
        title: 'Cambiar estado o etapa de una tarea',
        template:
          'Actualiza la tarea "[Nombre Tarea]" del proyecto "[Nombre Proyecto]" al estado finalizada (hecha).',
      },
      {
        title: 'Crear nuevo proyecto',
        template:
          'Crea un nuevo proyecto llamado "[Nombre Proyecto]" para el cliente "[Nombre Cliente]" con registro de hojas de horas habilitado.',
      },
    ],
  },
  {
    id: 'act_supply',
    icon: '🏭',
    name: 'Contactos, Compras, Stock y MRP',
    description: 'Crear terceros, órdenes de compra, fabricación y notas en chatter',
    actions: [
      {
        title: 'Crear nuevo cliente o proveedor',
        template:
          'Crea un nuevo cliente empresa llamado "[Razón Social]", NIT "[900123456]", correo "[correo@empresa.com]", teléfono "[3001234567]", ciudad "[Bogotá]".',
      },
      {
        title: 'Montar orden de compra a proveedor',
        template:
          'Crea una orden de compra para el proveedor "[Nombre Proveedor]" con: [Cantidad] unidades de "[Nombre Producto]" a costo unitario [Costo].',
      },
      {
        title: 'Crear orden de fabricación (MRP)',
        template:
          'Crea y confirma una orden de fabricación para producir [Cantidad] unidades del producto "[Producto Terminado]".',
      },
      {
        title: 'Dejar nota interna en un documento',
        template:
          'Agrega una nota interna en el chatter del documento [Modelo / Número, ej. pedido S00018 o factura FE2018]: "[Texto de la nota interna]".',
      },
    ],
  },
];

