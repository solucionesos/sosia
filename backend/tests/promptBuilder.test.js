import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildOdooSystemPrompt, hasChartIntent, hasMapIntent } from '../src/utils/promptBuilder.js';

describe('Odoo System Prompt Builder (Token-Optimized 10-Module Engine)', () => {
  it('includes all 10 modules and Odoo 18+ field names on broad queries', () => {
    const prompt = buildOdooSystemPrompt({
      odoo_version: '18',
      company_name: 'Soluciones OS',
      odoo_url: 'https://odoo.solucionesos.com',
      username: 'admin',
    });

    assert.match(prompt, /Odoo 18/);
    assert.match(prompt, /\["display_type","=","product"\]/);
    assert.match(prompt, /memo/);
    assert.match(prompt, /"in_process"/);
    assert.match(prompt, /asset_receivable/);
    assert.match(prompt, /pos\.order/);
    assert.match(prompt, /purchase\.order/);
    assert.match(prompt, /stock\.quant/);
    assert.match(prompt, /mrp\.production/);
    assert.match(prompt, /project\.project/);
    assert.match(prompt, /project\.task/);
    assert.match(prompt, /account\.analytic\.line/);
    // Chart & map specs should NOT be injected on plain queries
    assert.doesNotMatch(prompt, /```sos-chart/);
    assert.doesNotMatch(prompt, /```sos-map/);
  });

  it('injects sos-chart and sos-map specs ONLY on demand', () => {
    assert.equal(hasChartIntent('Genera una gráfica de ventas'), true);
    assert.equal(hasChartIntent('¿Cuánto vendimos ayer?'), false);
    assert.equal(hasMapIntent('Mapa de clientes por ciudad'), true);
    assert.equal(hasMapIntent('¿Cuánto vendimos ayer?'), false);

    const pViz = buildOdooSystemPrompt(
      { odoo_version: '18', company_name: 'SOS', odoo_url: 'https://x', username: 'u' },
      new Date(),
      { userMessage: 'Genera una gráfica y un mapa de ventas por ciudad' }
    );
    assert.match(pViz, /```sos-chart/);
    assert.match(pViz, /```sos-map/);
  });

  it('uses Odoo 15 legacy field names (exclude_from_invoice_tab, quantity_done, ref, planned_hours)', () => {
    const prompt = buildOdooSystemPrompt({
      odoo_version: '15',
      company_name: 'Empresa Legacy',
      odoo_url: 'https://legacy.example.com',
      username: 'gerente',
    });

    assert.match(prompt, /Odoo 15/);
    assert.match(prompt, /\["exclude_from_invoice_tab","=",false\]/);
    assert.match(prompt, /quantity_done/);
    assert.match(prompt, /account_id\.internal_type/);
    assert.match(prompt, /planned_hours/);
    assert.match(prompt, /stock\.production\.lot/);
  });

  it('injects compact enabled MCP models, scopes modules by intent, and honors custom_prompt override', () => {
    const enabled = new Map([
      ['account.move', { operations: { read: true, create: true, write: false } }],
      ['res.partner', { operations: { read: true } }],
      ['sale.order', { operations: { read: true } }],
      ['project.task', { operations: { read: true } }],
    ]);

    const withInstr = buildOdooSystemPrompt(
      {
        odoo_version: '18',
        company_name: 'ACME',
        odoo_url: 'https://acme.odoo.com',
        username: 'juan',
        custom_instructions: 'Siempre mostrar valores en COP.',
      },
      new Date('2026-11-30T18:00:00Z'),
      { enabledModelsMap: enabled, timeZone: 'America/Bogota', userMessage: 'facturas publicadas de hoy' }
    );

    assert.match(withInstr, /account\.move\[rc\]/);
    assert.match(withInstr, /\[FACTURACIÓN/);
    // Should NOT waste tokens injecting unrelated modules like project.task on an invoice query!
    assert.doesNotMatch(withInstr, /\[TAREAS Y HORAS/);
    // Should NOT inject write playbooks on read-only query ("publicadas" is a past participle!)
    assert.doesNotMatch(withInstr, /\[ÓRDENES Y ESCRITURA/);
    assert.match(withInstr, /Siempre mostrar valores en COP\./);

    const withOverride = buildOdooSystemPrompt({
      odoo_version: '18',
      company_name: 'ACME',
      odoo_url: 'https://acme.odoo.com',
      username: 'juan',
      custom_prompt: 'Prompt personalizado exclusivo.',
    });
    assert.match(withOverride, /Prompt personalizado exclusivo\./);
    assert.doesNotMatch(withOverride, /REGLAS MCP:/);
  });
});
