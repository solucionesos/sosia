import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createEmptySessionState,
  captureWorkingContextFromTool,
  mergeSessionWorkingContext,
  formatWorkingContextSummary,
  getContextToolDefinition,
  executeContextLookup,
} from '../src/services/sessionContext.js';

describe('Session Working Context (Layers 1, 2 & 3)', () => {
  it('captures entities across models, active date range, and structured datasets from composite and MCP tools', () => {
    const state0 = createEmptySessionState();
    const turnEntities = {};
    const lineEntities = {};
    const capturedDatasets = [];
    const capturedDates = [];

    captureWorkingContextFromTool({
      toolName: 'ventas_producto_cliente',
      parsedArgs: { cliente_query: 'ALQUERIA', producto_query: 'tubular', fecha_desde: '2026-09-17', fecha_hasta: '2026-12-16' },
      toolOutput: JSON.stringify({
        cliente: { id: 61, nombre: 'LA CASA DE LOS CORDONES ALQUERIA SAS' },
        rango_fechas: { desde: '2026-09-17', hasta: '2026-12-16' },
        resumen_por_variante: [
          { product_id: 1018, producto: '[CTESP120_2] CORDON TUBULAR ESPECIAL', unidades: 40 },
        ],
        facturas_detalle: [
          { factura: 'CM3724', fecha: '2026-12-16', producto: '[CTESP120_2]', cantidad: 19, subtotal: 895711.3 },
          { factura: 'CM3687', fecha: '2026-12-02', producto: '[CTESP120_2]', cantidad: 4, subtotal: 188570.8 },
        ],
      }),
      turnEntities,
      lineEntities,
      capturedDatasets,
      capturedDates,
    });

    const state1 = mergeSessionWorkingContext(state0, {
      turnEntities,
      lineEntities,
      capturedDatasets,
      capturedDates,
    });

    assert.deepEqual(state1.activeDateRange, { desde: '2026-09-17', hasta: '2026-12-16' });
    assert.deepEqual(state1.entities['res.partner'], [[61, 'LA CASA DE LOS CORDONES ALQUERIA SAS']]);
    assert.deepEqual(state1.entities['product.product'], [[1018, '[CTESP120_2] CORDON TUBULAR ESPECIAL']]);
    assert.equal(state1.recentDatasets.length, 1);
    assert.equal(state1.recentDatasets[0].rowCount, 2);

    const summary = formatWorkingContextSummary(state1);
    assert.match(summary, /PERIODO ACTIVO EN CONVERSACIÓN.*2026-09-17.*2026-12-16/);
    assert.match(summary, /res\.partner: \[61="LA CASA DE LOS CORDONES ALQUERIA SAS"\]/);
    assert.match(summary, /DATASETS EN CACHÉ DE SESIÓN/);

    const tools = getContextToolDefinition(state1.recentDatasets);
    assert.equal(tools.length, 1);
    assert.equal(tools[0].function.name, 'consultar_contexto_previo');

    const lookup = executeContextLookup({ dataset_index: 0 }, state1);
    const parsed = JSON.parse(lookup.output);
    assert.equal(parsed.found, true);
    assert.equal(parsed.rows.length, 2);
    assert.equal(parsed.rows[0].factura, 'CM3724');
  });

  it('caches analisis_inventario_rentabilidad results into session context', () => {
    const state0 = createEmptySessionState();
    const turnEntities = {};
    const lineEntities = {};
    const capturedDatasets = [];
    const capturedDates = [];

    captureWorkingContextFromTool({
      toolName: 'analisis_inventario_rentabilidad',
      parsedArgs: { modo: 'rentabilidad', dias: 90 },
      toolOutput: JSON.stringify({
        modo: 'rentabilidad',
        periodo: { desde: '2026-09-23', hasta: '2026-12-22', dias: 90 },
        top_productos_rentables: [
          { product_id: 501, producto: 'TORNILLO HEX 1/4', utilidad_bruta: 450000, margen_pct: 42.5 },
        ],
      }),
      turnEntities,
      lineEntities,
      capturedDatasets,
      capturedDates,
    });

    const state1 = mergeSessionWorkingContext(state0, {
      turnEntities,
      lineEntities,
      capturedDatasets,
      capturedDates,
    });
    assert.equal(state1.recentDatasets.length, 1);
    assert.deepEqual(state1.entities['product.product'], [[501, 'TORNILLO HEX 1/4']]);
    assert.deepEqual(state1.activeDateRange, { desde: '2026-09-23', hasta: '2026-12-22' });
  });
});
