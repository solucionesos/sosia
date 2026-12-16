import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDigitWildcardPattern,
  buildRelaxedSearchDomain,
  computeOdooDateContext,
  extractInvalidFieldFromError,
  normalizeDomainForVersion,
  normalizeOpenAiToolSchema,
  parseOdooDomain,
  sanitizeMcpToolArgs,
  sanitizeWriteValues,
} from '../src/utils/odooGuardrails.js';
import { ODOO_MODULES, selectRelevantModules } from '../src/utils/odooSchemas.js';
import { buildOperationalPlaybooks, hasActionIntent } from '../src/utils/odooActions.js';

describe('Odoo MCP Guardrails & Cross-Version Translators', () => {
  it('flattens union JSON schemas for OpenAI/LM Studio compatibility', () => {
    const raw = {
      type: 'object',
      properties: {
        domain: { type: ['array', 'string', 'null'] },
        limit: { type: ['integer', 'null'] },
        fields: { type: ['array', 'null'], items: { type: 'string' } },
      },
    };
    const clean = normalizeOpenAiToolSchema(raw);
    assert.equal(clean.properties.domain.type, 'array');
    assert.equal(clean.properties.limit.type, 'integer');
    assert.equal(clean.properties.fields.type, 'array');
  });

  it('parses Python-style tuple domains with True/False/None into valid JSON arrays', () => {
    const py = "[('move_type', '=', 'out_invoice'), ('state', '=', 'posted'), ('is_move_sent', '=', False)]";
    const parsed = parseOdooDomain(py);
    assert.deepEqual(parsed, [
      ['move_type', '=', 'out_invoice'],
      ['state', '=', 'posted'],
      ['is_move_sent', '=', false],
    ]);
  });

  it('auto-translates account.move.line invoice line & receivable filters between Odoo 15 and 18', () => {
    const v15Domain = normalizeDomainForVersion(
      'account.move.line',
      [
        ['display_type', '=', 'product'],
        ['account_type', 'in', ['asset_receivable', 'liability_payable']],
      ],
      15
    );
    assert.deepEqual(v15Domain, [
      ['exclude_from_invoice_tab', '=', false],
      ['display_type', '=', false],
      ['move_id.move_type', 'in', ['out_invoice', 'out_refund', 'in_invoice', 'in_refund']],
      ['account_id.internal_type', 'in', ['receivable', 'payable']],
    ]);

    const v18Domain = normalizeDomainForVersion(
      'account.move.line',
      [
        ['exclude_from_invoice_tab', '=', false],
        ['account_id.internal_type', 'in', ['receivable', 'payable']],
      ],
      18
    );
    assert.deepEqual(v18Domain, [
      ['display_type', '=', 'product'],
      ['account_type', 'in', ['asset_receivable', 'liability_payable']],
    ]);
  });

  it('auto-translates account.payment ref/memo and posted/paid states between Odoo 15 and 18', () => {
    const v18Args = sanitizeMcpToolArgs(
      'search_records',
      {
        model: 'account.payment',
        domain: [['state', '=', 'posted'], ['ref', 'ilike', 'FAC']],
        fields: ['name', 'amount', 'ref', 'state'],
      },
      { verNum: 18 }
    );
    assert.deepEqual(v18Args.domain, [
      ['state', 'in', ['in_process', 'paid']],
      ['memo', 'ilike', 'FAC'],
    ]);
    assert.ok(v18Args.fields.includes('memo'));
    assert.ok(v18Args.fields.includes('id'));

    const v15Args = sanitizeMcpToolArgs(
      'search_records',
      {
        model: 'account.payment',
        domain: [['state', '=', 'paid'], ['memo', 'ilike', 'RC']],
        fields: ['name', 'amount', 'memo'],
      },
      { verNum: 15 }
    );
    assert.deepEqual(v15Args.domain, [
      ['state', '=', 'posted'],
      ['ref', 'ilike', 'RC'],
    ]);
    assert.ok(v15Args.fields.includes('ref'));
  });

  it('auto-translates MRP, Stock, Lots, and Project/Task fields across versions', () => {
    // Odoo 15 lot model + stock.move quantity_done + mrp date_planned_start + project.task user_ids
    const lotArgsV15 = sanitizeMcpToolArgs('search_records', { model: 'stock.lot' }, { verNum: 15 });
    assert.equal(lotArgsV15.model, 'stock.production.lot');

    const mrpV16 = sanitizeMcpToolArgs(
      'search_records',
      { model: 'mrp.production', fields: ['name', 'date_start', 'date_finished'] },
      { verNum: 16 }
    );
    assert.deepEqual(mrpV16.fields, ['id', 'name', 'date_planned_start', 'date_planned_finished']);

    const taskV18 = sanitizeMcpToolArgs(
      'search_records',
      {
        model: 'project.task',
        domain: [['user_id.name', 'ilike', 'Carlos'], ['is_closed', '=', false]],
        fields: ['name', 'user_id', 'planned_hours'],
      },
      { verNum: 18 }
    );
    assert.deepEqual(taskV18.domain, [
      ['user_ids.name', 'ilike', 'Carlos'],
      ['state', 'not in', ['1_done', '1_canceled']],
    ]);
    assert.deepEqual(taskV18.fields, ['id', 'name', 'user_ids', 'allocated_hours']);
  });

  it('strips stock-only fields from product.product when tenant has no stock models enabled', () => {
    const enabledNoStock = new Map([
      ['product.product', { operations: { read: true } }],
      ['sale.order', { operations: { read: true } }],
    ]);

    const args = sanitizeMcpToolArgs(
      'search_records',
      {
        model: 'product.product',
        domain: [['detailed_type', '=', 'product']],
        fields: ['name', 'list_price', 'qty_available', 'is_storable'],
      },
      { verNum: 18, enabledModelsMap: enabledNoStock }
    );

    assert.deepEqual(args.domain, [['type', '=', 'consu']]);
    assert.deepEqual(args.fields, ['id', 'name', 'list_price']);
  });

  it('guards empty groupby=[] and strips __count from aggregates in aggregate_records', () => {
    const agg = sanitizeMcpToolArgs(
      'aggregate_records',
      { model: 'sale.order', groupby: [], aggregates: ['amount_total:sum', '__count'] },
      { verNum: 18 }
    );
    assert.deepEqual(agg.groupby, ['company_id']);
    assert.deepEqual(agg.aggregates, ['amount_total:sum']);

    const aggPartner = sanitizeMcpToolArgs(
      'aggregate_records',
      { model: 'res.partner', groupby: ['city'], aggregates: ['__count'] },
      { verNum: 15 }
    );
    assert.equal(aggPartner.aggregates, undefined);

    assert.equal(
      extractInvalidFieldFromError("ValueError: Invalid field 'qty_available' on model 'product.product'"),
      'qty_available'
    );
  });

  it('calculates exact UTC boundaries for America/Bogota (UTC-5)', () => {
    const sampleUtc = new Date('2026-11-30T18:00:00Z'); // 2026-11-30 13:00 Bogota
    const ctx = computeOdooDateContext(sampleUtc, 'America/Bogota');
    assert.equal(ctx.todayDate, '2026-11-30');
    assert.equal(ctx.todayUtcStart, '2026-11-30 05:00:00');
    assert.equal(ctx.todayUtcEnd, '2026-12-01 04:59:59');
    assert.equal(ctx.monthStartDate, '2026-11-01');
    assert.equal(ctx.monthEndDate, '2026-11-30');
    assert.equal(ctx.monthUtcStart, '2026-11-01 05:00:00');
    assert.equal(ctx.monthUtcEnd, '2026-12-01 04:59:59');
  });

  it('registers all 10 required Odoo modules and selects relevant ones accurately', () => {
    assert.equal(ODOO_MODULES.length, 10);
    const ids = ODOO_MODULES.map((m) => m.id);
    assert.deepEqual(ids, [
      'contacts',
      'invoicing',
      'sales',
      'purchases',
      'inventory',
      'mrp',
      'pos',
      'payments',
      'projects',
      'tasks_timesheets',
    ]);

    const enabled = new Map([['sale.order', { operations: { read: true } }]]);
    const selected = selectRelevantModules(enabled, '¿Cuánto vendimos hoy en el punto de venta POS?');
    const selIds = selected.map((m) => m.id);
    assert.ok(selIds.includes('pos'));
    assert.equal(selIds.includes('mrp'), false);
  });

  it('normalizes write payloads (One2many [0,0,{}], Many2many [[6,0,[]]], HH:MM hours, and line qty aliases)', () => {
    // 1. Sale order with plain objects & 'quantity' alias -> auto-wrapped [0,0,{product_uom_qty}]
    const soVals = sanitizeWriteValues(
      'sale.order',
      {
        partner_id: 42,
        order_line: [{ product_id: 7, name: 'Licencia Odoo', quantity: 3, price_unit: 150000 }],
      },
      18
    );
    assert.deepEqual(soVals, {
      partner_id: 42,
      order_line: [[0, 0, { product_id: 7, name: 'Licencia Odoo', product_uom_qty: 3, price_unit: 150000 }]],
    });

    // 2. Invoice with 'product_uom_qty' alias & flat sale_line_ids -> [0,0,{quantity, sale_line_ids: [[6,0,[...]]]}]
    const invVals = sanitizeWriteValues(
      'account.move',
      {
        move_type: 'out_invoice',
        partner_id: 42,
        invoice_line_ids: [
          { product_id: 7, name: 'Licencia Odoo', product_uom_qty: 2, price_unit: 150000, sale_line_ids: [99] },
        ],
      },
      18
    );
    assert.deepEqual(invVals.invoice_line_ids, [
      [0, 0, { product_id: 7, name: 'Licencia Odoo', quantity: 2, price_unit: 150000, sale_line_ids: [[6, 0, [99]]] }],
    ]);

    // 3. Task on Odoo 18 with user_id=[56], planned_hours="02:30" -> user_ids=[[6,0,[56]]], allocated_hours=2.5
    const taskVals = sanitizeWriteValues(
      'project.task',
      { name: 'Configurar DIAN', project_id: 5, user_id: [56], planned_hours: '02:30' },
      18
    );
    assert.deepEqual(taskVals, {
      name: 'Configurar DIAN',
      project_id: 5,
      user_ids: [[6, 0, [56]]],
      allocated_hours: 2.5,
    });

    // 4. Timesheet with HH:MM string "01:15" -> unit_amount = 1.25
    const tsVals = sanitizeWriteValues(
      'account.analytic.line',
      { project_id: 5, task_id: 10, employee_id: 3, unit_amount: '01:15', name: 'Desarrollo' },
      18
    );
    assert.equal(tsVals.unit_amount, 1.25);
  });

  it('detects transactional action intents and builds version-specific operational playbooks', () => {
    assert.equal(hasActionIntent('Monta una cotización para Casa Vegetariana'), true);
    assert.equal(hasActionIntent('Registra 3 horas en la tarea de nómina'), true);
    assert.equal(hasActionIntent('Envía la factura FE2018 por correo'), true);
    assert.equal(hasActionIntent('¿Cuánto vendimos ayer?'), false);
    assert.equal(hasActionIntent('¿Cuántas órdenes de venta confirmadas hay este mes?'), false);
    assert.equal(hasActionIntent('Genera una gráfica de horas por empleado'), false);

    const pb15 = buildOperationalPlaybooks(15, 'registra un pago');
    const pb18 = buildOperationalPlaybooks(18, 'registra un pago y envia factura');
    assert.match(pb15, /"ref":"\.\.\."/);
    assert.match(pb18, /"memo":"\.\.\."/);
    assert.match(pb18, /action_invoice_sent/);
  });

  it('normalizes phone, mobile, NIT/VAT, email, and human names into format-agnostic ilike filters', () => {
    assert.equal(buildDigitWildcardPattern('3144339213', { isPhone: true }), '3%1%4%4%3%3%9%2%1%3');
    assert.equal(buildDigitWildcardPattern('+57 314 433-9213', { isPhone: true }), '3%1%4%4%3%3%9%2%1%3');
    assert.equal(buildDigitWildcardPattern('93.137.425-4', { isPhone: false }), '9%3%1%3%7%4%2%5');

    // Phone search expands across BOTH phone and mobile with digit wildcards
    const phoneDom = normalizeDomainForVersion('res.partner', [['phone', '=', '3144339213']], 15);
    assert.deepEqual(phoneDom, [
      '|',
      ['phone', 'ilike', '3%1%4%4%3%3%9%2%1%3'],
      ['mobile', 'ilike', '3%1%4%4%3%3%9%2%1%3'],
    ]);

    // Name, email, and NIT auto-convert '=' to 'ilike'
    const partnerDom = normalizeDomainForVersion(
      'res.partner',
      [
        ['name', '=', 'Leonardo Rojas Ortiz'],
        ['email', '=', 'leonardo.rojas3457@correo.policia.gov.co'],
        ['vat', '=', '93.137.425-4'],
      ],
      15
    );
    assert.deepEqual(partnerDom, [
      ['name', 'ilike', 'Leonardo Rojas Ortiz'],
      ['email', 'ilike', 'leonardo.rojas3457@correo.policia.gov.co'],
      ['vat', 'ilike', '9%3%1%3%7%4%2%5'],
    ]);

    // Relaxed fallback splits multi-word name and drops customer_rank
    const relaxed = buildRelaxedSearchDomain('res.partner', [
      ['name', 'ilike', 'Leonardo Rojas Ortiz'],
      ['customer_rank', '>', 0],
      ['active', '=', true],
    ]);
    assert.deepEqual(relaxed, [
      ['name', 'ilike', 'Leonardo'],
      ['name', 'ilike', 'Rojas'],
      ['name', 'ilike', 'Ortiz'],
      ['active', '=', true],
    ]);

    // Multi-value `in` on phone expands to valid Polish-notation OR tree across phone + mobile
    const multiPhoneDom = normalizeDomainForVersion(
      'res.partner',
      [['phone', 'in', ['3105460628', '3144339213']]],
      15
    );
    assert.deepEqual(multiPhoneDom, [
      '|',
      '|',
      '|',
      ['phone', 'ilike', '3%1%0%5%4%6%0%6%2%8'],
      ['mobile', 'ilike', '3%1%0%5%4%6%0%6%2%8'],
      ['phone', 'ilike', '3%1%4%4%3%3%9%2%1%3'],
      ['mobile', 'ilike', '3%1%4%4%3%3%9%2%1%3'],
    ]);

    // Broken Polish notation (single '|' with 3 phone filters) is repaired automatically
    const brokenOrDom = normalizeDomainForVersion(
      'res.partner',
      [
        '|',
        ['phone', 'ilike', '3105460628'],
        ['phone', 'ilike', '3144339213'],
        ['phone', 'ilike', '3217594394'],
      ],
      15
    );
    const orCount = brokenOrDom.filter((x) => x === '|').length;
    const leafCount = brokenOrDom.filter((x) => Array.isArray(x)).length;
    assert.equal(leafCount, 6);
    assert.equal(orCount, 5);

    // Relaxed fallback on account.move for a specific partner expands in_invoice -> ['out_invoice', 'in_invoice']
    const relaxedMove = buildRelaxedSearchDomain('account.move', [
      ['partner_id', 'in', [6671]],
      ['move_type', '=', 'in_invoice'],
      ['state', '=', 'posted'],
      ['payment_state', 'in', ['not_paid', 'partial']],
    ]);
    assert.deepEqual(relaxedMove, [
      ['partner_id', 'in', [6671]],
      ['move_type', 'in', ['out_invoice', 'in_invoice']],
      ['state', '=', 'posted'],
      ['payment_state', 'in', ['not_paid', 'partial']],
    ]);

    // Odoo 19 aggregate_records auto-injects '__count' AND rewrites bare order terms to `:sum`
    const agg19 = sanitizeMcpToolArgs(
      'aggregate_records',
      {
        model: 'sale.order',
        groupby: ['state', 'date_order:month'],
        aggregates: ['amount_total:sum'],
        order: 'amount_total desc, date_order asc',
      },
      { verNum: 19, isMultiCurrency: true }
    );
    assert.deepEqual(agg19.aggregates, ['__count', 'amount_total:sum']);
    assert.deepEqual(agg19.groupby, ['state', 'date_order:month', 'currency_id']);
    assert.equal(agg19.order, 'amount_total:sum desc, date_order:month asc');

    // Product variant relaxed fallback matches template name, default_code, attribute values, and 1.20 -> 120
    const relaxedProd = buildRelaxedSearchDomain('product.product', [
      ['name', 'ilike', 'tubular especial negro 1.20'],
    ]);
    assert.ok(Array.isArray(relaxedProd));
    assert.ok(
      relaxedProd.some(
        (c) => Array.isArray(c) && c[0] === 'product_template_attribute_value_ids.name' && c[2] === 'negro'
      )
    );
    assert.ok(
      relaxedProd.some(
        (c) => Array.isArray(c) && c[0] === 'product_template_attribute_value_ids.name' && c[2] === '120'
      )
    );

    // Date range written with `in` [start, end] is rewritten to >= start AND <= end
    const dateRangeDom = normalizeDomainForVersion(
      'account.move.line',
      [['date', 'in', ['2026-10-01', '2026-12-31']]],
      18
    );
    assert.deepEqual(dateRangeDom, [
      ['date', '>=', '2026-10-01'],
      ['date', '<=', '2026-12-31'],
    ]);

    // product.product search with limit:1 bumps to 25 and includes display_name
    const prodSearchArgs = sanitizeMcpToolArgs(
      'search_records',
      { model: 'product.product', domain: [['name', 'ilike', 'tubular']], fields: ['id'], limit: 1 },
      { verNum: 18 }
    );
    assert.equal(prodSearchArgs.limit, 25);
    assert.ok(prodSearchArgs.fields.includes('display_name'));

    // Object-style domain clauses hallucinated by LLMs are recovered into valid 3-tuples
    const objDom = normalizeDomainForVersion(
      'account.move.line',
      [
        { product_id: 'in', values: [1018, 25984] },
        { field: 'partner_id', operator: 'in', value: [61] },
        { date: '>=', value: '2026-09-17' },
      ],
      18
    );
    assert.deepEqual(objDom, [
      ['product_id', 'in', [1018, 25984]],
      ['partner_id', 'in', [61]],
      ['date', '>=', '2026-09-17'],
    ]);

    // account.move.line relaxed fallback expands in_invoice -> all invoice/refund move_types for a partner
    const relaxedAml = buildRelaxedSearchDomain('account.move.line', [
      ['partner_id', '=', 61],
      ['move_id.move_type', '=', 'in_invoice'],
      ['parent_state', '=', 'posted'],
    ]);
    assert.deepEqual(relaxedAml, [
      ['partner_id', '=', 61],
      ['move_id.move_type', 'in', ['out_invoice', 'out_refund', 'in_invoice', 'in_refund']],
      ['parent_state', '=', 'posted'],
    ]);

    // aggregate_records recovers reversed sum:product_uom_qty -> quantity:sum, drops bare field, rewrites & date range and order
    const badAgg18 = sanitizeMcpToolArgs(
      'aggregate_records',
      {
        model: 'account.move.line',
        groupby: ['date:month'],
        aggregates: ['product_id', 'sum:product_uom_qty'],
        domain: [
          ['partner_id', 'in', [61]],
          ['date', '&', ['2026-06-01', '2026-12-31']],
        ],
        order: 'date asc',
      },
      { verNum: 18 }
    );
    assert.deepEqual(badAgg18.aggregates, ['quantity:sum']);
    assert.deepEqual(badAgg18.domain, [
      ['partner_id', 'in', [61]],
      ['date', '>=', '2026-06-01'],
      ['date', '<=', '2026-12-31'],
    ]);
    assert.equal(badAgg18.order, 'date:month asc');

    // SQL-style sum(product_uom_qty), 4-element tuple ["date","=",">=",...], and =>= / =<= operators are recovered
    const sqlAgg18 = sanitizeMcpToolArgs(
      'aggregate_records',
      {
        model: 'account.move.line',
        groupby: ['product_id'],
        aggregates: ['sum(product_uom_qty)'],
        domain: [
          ['partner_id', '=', 61],
          ['date', '=', '>=', '2026-06-16'],
          ['date', '=<=', '2026-12-16'],
        ],
        order: 'sum(product_uom_qty) desc',
      },
      { verNum: 18 }
    );
    assert.deepEqual(sqlAgg18.aggregates, ['quantity:sum']);
    assert.deepEqual(sqlAgg18.domain, [
      ['partner_id', '=', 61],
      ['date', '>=', '2026-06-16'],
      ['date', '<=', '2026-12-16'],
    ]);
    assert.equal(sqlAgg18.order, 'quantity:sum desc');

    // Dot-separated order "product_uom_qty.sum desc" and sale.order.line partner_id/date_order aliases
    const solAgg18 = sanitizeMcpToolArgs(
      'aggregate_records',
      {
        model: 'sale.order.line',
        groupby: ['product_id'],
        aggregates: ['product_uom_qty.sum'],
        domain: [
          ['partner_id', '=', 61],
          ['date_order', '>=', '2026-06-16'],
        ],
        order: 'product_uom_qty.sum desc',
      },
      { verNum: 18 }
    );
    assert.deepEqual(solAgg18.aggregates, ['product_uom_qty:sum']);
    assert.deepEqual(solAgg18.domain, [
      ['order_partner_id', '=', 61],
      ['order_id.date_order', '>=', '2026-06-16'],
    ]);
    assert.equal(solAgg18.order, 'product_uom_qty:sum desc');

    // 4-element ["date", "between", start, end] tuple is rewritten to >= start AND <= end
    const betweenDom = normalizeDomainForVersion(
      'account.move.line',
      [['date', 'between', '2026-07-01', '2026-12-31']],
      18
    );
    assert.deepEqual(betweenDom, [
      ['date', '>=', '2026-07-01'],
      ['date', '<=', '2026-12-31'],
    ]);

    // sale.order.line groupby by date_order:month / order_id.date_order:month rewrites to stored create_date:month
    const solMonthly = sanitizeMcpToolArgs(
      'aggregate_records',
      {
        model: 'sale.order.line',
        groupby: ['product_id', 'order_id.date_order:month'],
        aggregates: ['product_uom_qty:sum'],
        order: 'order_id.date_order:month asc',
      },
      { verNum: 18 }
    );
    assert.deepEqual(solMonthly.groupby, ['product_id', 'create_date:month']);
    assert.equal(solMonthly.order, 'create_date:month asc');

    // Textual comparison operators (ge, le, gt, lt, eq, ne, gte, lte) map to Odoo symbols
    const opDom = normalizeDomainForVersion(
      'account.move.line',
      [
        ['date', 'ge', '2026-06-01'],
        ['date', 'le', '2026-12-31'],
        ['quantity', 'gt', 0],
      ],
      18
    );
    assert.deepEqual(opDom, [
      ['date', '>=', '2026-06-01'],
      ['date', '<=', '2026-12-31'],
      ['quantity', '>', 0],
    ]);
  });
});
