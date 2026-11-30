import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildOdooSystemPrompt } from '../src/utils/promptBuilder.js';

describe('Odoo System Prompt Builder', () => {
  it('uses Odoo 18+ field names (memo, display_type, quantity, in_process/paid)', () => {
    const prompt = buildOdooSystemPrompt({
      odoo_version: '18',
      company_name: 'Soluciones OS',
      odoo_url: 'https://odoo.solucionesos.com',
      username: 'admin',
    });

    assert.match(prompt, /Odoo 18/);
    assert.match(prompt, /display_type='product'/);
    assert.match(prompt, /memo/);
    assert.match(prompt, /'in_process'=en proceso/);
    assert.match(prompt, /asset_receivable/);
  });

  it('uses Odoo 15 legacy field names (exclude_from_invoice_tab, quantity_done, ref)', () => {
    const prompt = buildOdooSystemPrompt({
      odoo_version: '15',
      company_name: 'Empresa Legacy',
      odoo_url: 'https://legacy.example.com',
      username: 'gerente',
    });

    assert.match(prompt, /Odoo 15/);
    assert.match(prompt, /exclude_from_invoice_tab=False/);
    assert.match(prompt, /quantity_done/);
    assert.match(prompt, /account_id\.internal_type/);
  });

  it('appends custom_instructions and honors custom_prompt override', () => {
    const withInstr = buildOdooSystemPrompt({
      odoo_version: '18',
      company_name: 'ACME',
      odoo_url: 'https://acme.odoo.com',
      username: 'juan',
      custom_instructions: 'Siempre mostrar valores en COP.',
    });
    assert.match(withInstr, /Siempre mostrar valores en COP\./);

    const withOverride = buildOdooSystemPrompt({
      odoo_version: '18',
      company_name: 'ACME',
      odoo_url: 'https://acme.odoo.com',
      username: 'juan',
      custom_prompt: 'Prompt personalizado exclusivo.',
    });
    assert.match(withOverride, /Prompt personalizado exclusivo\./);
    assert.doesNotMatch(withOverride, /REGLAS ESTRICTAS DE EFICIENCIA MCP/);
  });
});
