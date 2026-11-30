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
        title: 'Liquidez: cartera por cobrar vs. por pagar',
        prompt:
          '¿Cuánto tenemos pendiente por cobrar a clientes (cartera total y vencida) vs. pendiente por pagar a proveedores?',
      },
      {
        title: 'Mapa de clientes y ventas por ciudad',
        prompt: 'Genera un mapa de clientes y ventas por ciudad.',
      },
      {
        title: 'Pulso ejecutivo de hoy',
        prompt:
          'Dame un resumen ejecutivo de hoy: ventas confirmadas, facturas emitidas y pedidos pendientes por facturar.',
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
        title: 'Top 15 clientes con cartera vencida',
        prompt:
          'Lista el top 15 de clientes con facturas de venta vencidas, indicando monto adeudado y fecha de vencimiento.',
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
        title: 'Top 10 productos más vendidos',
        prompt:
          'Genera una tabla y gráfica de barras horizontales con el top 10 de productos más vendidos este mes en monto y cantidad.',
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
        title: 'Alertas de stock bajo (≤ 5 unidades)',
        prompt:
          '¿Qué productos almacenables en ubicaciones internas tienen stock disponible igual o menor a 5 unidades?',
      },
      {
        title: 'Despachos y recepciones pendientes',
        prompt:
          '¿Cuántas entregas a clientes y recepciones de compra están pendientes o atrasadas respecto a su fecha programada?',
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
