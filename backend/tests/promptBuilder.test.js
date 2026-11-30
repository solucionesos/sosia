import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildOdooSystemPrompt } from '../src/utils/promptBuilder.js';

describe('Odoo System Prompt Builder (10-Module Precision Engine)', () => {
  it('includes all 10 modules and Odoo 18+ field names when all modules are active', () => {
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
    assert.match(prompt, /sos-chart/);
    assert.match(prompt, /sos-map/);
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

  it('injects live enabled MCP models header, custom_instructions, and honors custom_prompt override', () => {
    const enabled = new Map([
      ['account.move', { operations: { read: true, create: true, write: false } }],
      ['res.partner', { operations: { read: true } }],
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
      { enabledModelsMap: enabled, timeZone: 'America/Bogota', userMessage: 'facturas de hoy' }
    );

    assert.match(withInstr, /MODELOS HABILITADOS EN MCP PARA ESTA EMPRESA: account\.move\[read,create\], res\.partner\[read\]/);
    assert.match(withInstr, /Siempre mostrar valores en COP\./);

    const withOverride = buildOdooSystemPrompt({
      odoo_version: '18',
      company_name: 'ACME',
      odoo_url: 'https://acme.odoo.com',
      username: 'juan',
      custom_prompt: 'Prompt personalizado exclusivo.',
    });
    assert.match(withOverride, /Prompt personalizado exclusivo\./);
    assert.doesNotMatch(withOverride, /REGLAS INFALIBLES DE EJECUCIÓN MCP/);
  });
});
