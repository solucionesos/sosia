/**
 * Deterministic guardrails, domain parser, schema normalizer, and version-aware
 * field/model translator for Odoo MCP (Odoo 14 through 19+).
 */

const STOCK_DEPENDENT_PRODUCT_FIELDS = new Set([
  'qty_available',
  'virtual_available',
  'free_qty',
  'incoming_qty',
  'outgoing_qty',
  'is_storable',
  'nbr_reordering_rules',
  'reordering_min_qty',
  'reordering_max_qty',
]);

const OPERATOR_MAP = {
  '==': '=',
  '===': '=',
  EQ: '=',
  '!==': '!=',
  '<>': '!=',
  NE: '!=',
  NEQ: '!=',
  '=>=': '>=',
  '=<=': '<=',
  '=>': '>=',
  '=<': '<=',
  GE: '>=',
  GTE: '>=',
  LE: '<=',
  LTE: '<=',
  GT: '>',
  LT: '<',
  LIKE: 'like',
  ILIKE: 'ilike',
  IN: 'in',
  'NOT IN': 'not in',
};

const HUMAN_NAME_MODELS = new Set([
  'res.partner',
  'product.product',
  'product.template',
  'project.project',
  'project.task',
  'hr.employee',
  'crm.team',
  'res.users',
  'res.country',
  'res.country.state',
]);

/**
 * Turns a phone number or NIT/VAT into a format-agnostic SQL ILIKE wildcard pattern
 * (e.g. "3144339213" -> "3%1%4%4%3%3%9%2%1%3") so Odoo matches "+57 314 4339213",
 * "(314) 433-9213", "93.137.425-4", etc. regardless of spaces, dashes, dots, or country prefix.
 */
export function buildDigitWildcardPattern(rawVal, { isPhone = false } = {}) {
  const str = String(rawVal || '').trim();
  if (!str) return null;
  if (str.includes('%')) return str;

  const base = !isPhone && str.includes('-') ? str.split('-')[0] : str;
  let digits = base.replace(/\D/g, '');

  if (isPhone) {
    // Strip Colombian country code (+57) when full 12-digit mobile is provided
    if (digits.length >= 12 && digits.startsWith('57')) {
      digits = digits.slice(2);
    }
    if (digits.length < 6) return null;
  } else if (digits.length < 5) {
    return null;
  }

  return digits.split('').join('%');
}

function pushOrLeaves(target, leaves) {
  if (!Array.isArray(leaves) || leaves.length === 0) return;
  for (let i = 0; i < leaves.length - 1; i++) {
    target.push('|');
  }
  for (const leaf of leaves) {
    target.push(leaf);
  }
}

/**
 * Repairs domains where an LLM listed multiple phone/mobile or VAT filters with
 * missing or insufficient '|' Polish-notation operators (e.g. ['|', P1, P2, P3] -> (P1|P2)&P3).
 */
function repairInsufficientOrOperators(clauses) {
  if (!Array.isArray(clauses) || clauses.length < 2) return clauses;
  if (clauses.some((c) => c === '&' || c === '!')) return clauses;

  const orCount = clauses.filter((c) => c === '|').length;
  const leaves = clauses.filter((c) => Array.isArray(c) && c.length === 3);
  if (leaves.length < 2) return clauses;

  const isPhoneLeaf = (c) => c[0] === 'phone' || c[0] === 'mobile' || c[0].endsWith('.phone') || c[0].endsWith('.mobile');
  const isVatLeaf = (c) => c[0] === 'vat' || c[0].endsWith('.vat');

  const phoneLeaves = leaves.filter(isPhoneLeaf);
  const vatLeaves = leaves.filter(isVatLeaf);

  if (phoneLeaves.length >= 2 && orCount < phoneLeaves.length - 1) {
    const otherLeaves = leaves.filter((c) => !isPhoneLeaf(c));
    const repaired = [...otherLeaves];
    pushOrLeaves(repaired, phoneLeaves);
    return repaired;
  }

  if (vatLeaves.length >= 2 && orCount < vatLeaves.length - 1) {
    const otherLeaves = leaves.filter((c) => !isVatLeaf(c));
    const repaired = [...otherLeaves];
    pushOrLeaves(repaired, vatLeaves);
    return repaired;
  }

  return clauses;
}

/**
 * Builds a relaxed fuzzy search domain when an initial search_records returns 0 rows:
 * - Splits multi-word name phrases into separate word-level `ilike` clauses (handles extra spaces & inverted order).
 * - Drops `customer_rank`/`supplier_rank` filters on res.partner in case the contact has rank = 0.
 * Returns null if no relaxation applies.
 */
export function buildRelaxedSearchDomain(model, domain) {
  if (!Array.isArray(domain) || domain.length === 0) return null;
  const relaxed = [];
  let changed = false;

  // For account.move / account.move.line filtered by a specific partner_id: if the LLM guessed only
  // 'in_invoice' (e.g. Spanish "pendientes por pagar" or "productos comprados POR un cliente") or only
  // 'out_invoice' and got 0 rows, expand move_type to cover both customer and vendor invoices.
  const hasPartnerFilter =
    (model === 'account.move' || model === 'account.move.line') &&
    domain.some(
      (c) =>
        Array.isArray(c) &&
        (c[0] === 'partner_id' || c[0] === 'commercial_partner_id' || c[0] === 'move_id.partner_id')
    );

  for (const item of domain) {
    if (!Array.isArray(item) || item.length !== 3) {
      relaxed.push(item);
      continue;
    }

    const [field, op, val] = item;

    if (
      hasPartnerFilter &&
      ((model === 'account.move' && field === 'move_type') ||
        (model === 'account.move.line' && (field === 'move_id.move_type' || field === 'move_type')))
    ) {
      const vals = op === '=' ? [val] : op === 'in' && Array.isArray(val) ? val : [];
      const isOnlyIn = vals.length > 0 && vals.every((v) => v === 'in_invoice' || v === 'in_refund');
      const isOnlyOut = vals.length > 0 && vals.every((v) => v === 'out_invoice' || v === 'out_refund');
      if (isOnlyIn || isOnlyOut) {
        const expanded =
          model === 'account.move.line'
            ? ['out_invoice', 'out_refund', 'in_invoice', 'in_refund']
            : ['out_invoice', 'in_invoice'];
        relaxed.push([field, 'in', expanded]);
        changed = true;
        continue;
      }
    }

    if (model === 'res.partner' && (field === 'customer_rank' || field === 'supplier_rank')) {
      changed = true;
      continue;
    }

    // Product variant attribute decimal-to-cm fallback (e.g. "1.20" -> "120" for "120 CM")
    if (
      model === 'product.product' &&
      field === 'product_template_attribute_value_ids.name' &&
      (op === 'ilike' || op === 'like' || op === '=') &&
      typeof val === 'string'
    ) {
      const mDec = val.trim().match(/^(\d+)[.,](\d{2})$/);
      if (mDec) {
        const cmStr = String(Number(mDec[1]) * 100 + Number(mDec[2]));
        relaxed.push('|', [field, 'ilike', val.trim()], [field, 'ilike', cmStr]);
        changed = true;
        continue;
      }
    }

    // Product variant fallback: in Odoo, product.product.name only holds template name,
    // while color/size/length live in product_template_attribute_value_ids.name.
    // Also handle default_code with decimal meter like "1.20" -> "120".
    if (
      model === 'product.product' &&
      field === 'default_code' &&
      (op === 'ilike' || op === 'like' || op === '=') &&
      typeof val === 'string'
    ) {
      const mDec = val.trim().match(/^(\d+)[.,](\d{2})$/);
      if (mDec) {
        const cmStr = String(Number(mDec[1]) * 100 + Number(mDec[2]));
        relaxed.push(
          '|',
          ['default_code', 'ilike', cmStr],
          ['product_template_attribute_value_ids.name', 'ilike', cmStr]
        );
        changed = true;
        continue;
      }
    }

    if (
      model === 'product.product' &&
      (field === 'name' || field === 'display_name') &&
      (op === 'ilike' || op === 'like' || op === '=') &&
      typeof val === 'string'
    ) {
      const stopWords = new Set([
        'de', 'del', 'en', 'el', 'la', 'los', 'las', 'con', 'para', 'por', 'un', 'una',
        'color', 'principal', 'medida', 'largo', 'tamano', 'tamaño', 'talla', 'cm', 'mt', 'mts', 'metros',
      ]);
      const rawTokens = val
        .trim()
        .split(/[\s,:;/-]+/)
        .map((t) => t.replace(/^%+|%+$/g, ''))
        .filter((t) => t.length >= 2 && !stopWords.has(t.toLowerCase()))
        .slice(0, 6);

      if (rawTokens.length >= 1) {
        for (const tok of rawTokens) {
          const mDec = tok.match(/^(\d+)[.,](\d{2})$/);
          const leaves = [
            ['name', 'ilike', tok],
            ['default_code', 'ilike', tok],
            ['product_template_attribute_value_ids.name', 'ilike', tok],
          ];
          if (mDec) {
            const cmStr = String(Number(mDec[1]) * 100 + Number(mDec[2]));
            leaves.push(['product_template_attribute_value_ids.name', 'ilike', cmStr]);
          }
          pushOrLeaves(relaxed, leaves);
        }
        changed = true;
        continue;
      }
    }

    const isNameField =
      field === 'name' ||
      field === 'display_name' ||
      field.endsWith('.name') ||
      (field === 'partner_id' && typeof val === 'string');

    if (isNameField && (op === 'ilike' || op === 'like' || op === '=') && typeof val === 'string') {
      const tokens = val
        .trim()
        .split(/\s+/)
        .map((t) => t.replace(/^%+|%+$/g, ''))
        .filter((t) => t.length >= 2)
        .slice(0, 4);

      if (tokens.length >= 2) {
        const targetField = field === 'partner_id' ? 'partner_id.name' : field;
        for (const tok of tokens) {
          relaxed.push([targetField, 'ilike', tok]);
        }
        changed = true;
        continue;
      }
    }

    relaxed.push(item);
  }

  return changed ? relaxed : null;
}

/**
 * Flattens JSON Schema union types (e.g. ["array", "string", "null"]) into clean
 * single-type schemas compatible with all OpenAI/LM Studio/Ollama tool-calling engines.
 */
export function normalizeOpenAiToolSchema(schema) {
  if (!schema || typeof schema !== 'object') {
    return { type: 'object', properties: {} };
  }

  const clone = Array.isArray(schema) ? [...schema] : { ...schema };

  if (Array.isArray(clone.type)) {
    const nonNull = clone.type.filter((t) => t !== 'null');
    // Prefer 'array' when ["array", "string"] (e.g. Odoo domain parameter)
    if (nonNull.includes('array')) {
      clone.type = 'array';
      if (!clone.items) {
        clone.items = {};
      }
    } else {
      clone.type = nonNull[0] || 'string';
    }
  }

  if (clone.properties && typeof clone.properties === 'object') {
    const cleanProps = {};
    for (const [k, v] of Object.entries(clone.properties)) {
      cleanProps[k] = normalizeOpenAiToolSchema(v);
    }
    clone.properties = cleanProps;
  }

  if (clone.items && typeof clone.items === 'object') {
    clone.items = normalizeOpenAiToolSchema(clone.items);
  }

  return clone;
}

/**
 * Parses a stringified Odoo domain (supporting both JSON and Python tuple/literal syntax
 * like "[('state', '=', 'posted'), ('is_move_sent', '=', False)]") into a valid JS Array.
 */
export function parseOdooDomain(rawDomain) {
  if (rawDomain == null || rawDomain === '') return [];
  if (Array.isArray(rawDomain)) return rawDomain;

  if (typeof rawDomain === 'string') {
    const trimmed = rawDomain.trim();
    if (!trimmed || trimmed === '[]') return [];

    // 1. Try direct JSON.parse first
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // Fall through to Python-literal conversion
    }

    // 2. Convert Python domain syntax: tuples (...), single quotes, True/False/None
    const converted = convertPythonDomainToJson(trimmed);
    try {
      const parsed = JSON.parse(converted);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // Return original string if unparseable so Odoo can report syntax error
      return rawDomain;
    }
  }

  return [];
}

function convertPythonDomainToJson(str) {
  let out = '';
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    const prev = i > 0 ? str[i - 1] : '';

    if (ch === "'" && !inDouble && prev !== '\\') {
      inSingle = !inSingle;
      out += '"';
      continue;
    }
    if (ch === '"' && !inSingle && prev !== '\\') {
      inDouble = !inDouble;
      out += '"';
      continue;
    }
    if (inSingle && ch === '"') {
      out += '\\"';
      continue;
    }
    if (!inSingle && !inDouble) {
      if (ch === '(') {
        out += '[';
        continue;
      }
      if (ch === ')') {
        out += ']';
        continue;
      }
    }
    out += ch;
  }

  // Replace standalone Python keywords outside quotes
  return out
    .replace(/\bTrue\b/g, 'true')
    .replace(/\bFalse\b/g, 'false')
    .replace(/\bNone\b/g, 'null')
    .replace(/,\s*]/g, ']');
}

/**
 * Translates model names across Odoo versions (e.g. stock.production.lot <-> stock.lot).
 */
export function translateModelName(model, verNum = 18) {
  const m = String(model || '').trim();
  if (verNum <= 15 && m === 'stock.lot') return 'stock.production.lot';
  if (verNum >= 16 && m === 'stock.production.lot') return 'stock.lot';
  return m;
}

/**
 * Translates a single field name for a given model and Odoo version.
 */
export function translateFieldName(model, fieldExpr, verNum = 18) {
  const raw = String(fieldExpr || '').trim();
  if (!raw) return raw;

  // Preserve :granularity or :agg operator suffix (e.g. "date_planned_start:month" or "planned_hours:sum")
  const colonIdx = raw.indexOf(':');
  const baseField = colonIdx === -1 ? raw : raw.slice(0, colonIdx);
  const suffix = colonIdx === -1 ? '' : raw.slice(colonIdx);

  let mapped = baseField;

  if (model === 'account.move') {
    if (mapped === 'invoice_payment_state') mapped = 'payment_state';
    if (mapped === 'mail_sent' || mapped === 'is_sent' || mapped === 'sent') mapped = 'is_move_sent';
  } else if (model === 'account.move.line') {
    if (mapped === 'product_uom_qty') mapped = 'quantity';
    if (mapped === 'state') mapped = 'parent_state';
    if (mapped === 'move_type') mapped = 'move_id.move_type';
    if (verNum <= 15) {
      if (mapped === 'account_type') mapped = 'account_id.internal_type';
    } else {
      if (mapped === 'exclude_from_invoice_tab') mapped = 'display_type';
      if (mapped === 'account_id.internal_type' || mapped === 'internal_type') mapped = 'account_type';
    }
  } else if (model === 'sale.order.line') {
    if (mapped === 'partner_id') mapped = 'order_partner_id';
    if (mapped === 'date_order' || mapped === 'date') mapped = 'order_id.date_order';
    if (mapped === 'quantity') mapped = 'product_uom_qty';
  } else if (model === 'account.payment') {
    if (verNum >= 18 && mapped === 'ref') mapped = 'memo';
    if (verNum <= 17 && mapped === 'memo') mapped = 'ref';
  } else if (model === 'product.product' || model === 'product.template') {
    if (verNum >= 18 && mapped === 'detailed_type') mapped = 'type';
    if (verNum <= 17 && mapped === 'is_storable') mapped = verNum >= 15 ? 'detailed_type' : 'type';
  } else if (model === 'stock.move') {
    if (verNum <= 16 && mapped === 'quantity') mapped = 'quantity_done';
    if (verNum >= 17 && mapped === 'quantity_done') mapped = 'quantity';
  } else if (model === 'stock.move.line') {
    if (verNum <= 16 && mapped === 'quantity') mapped = 'qty_done';
    if (verNum >= 17 && mapped === 'qty_done') mapped = 'quantity';
  } else if (model === 'mrp.production') {
    if (verNum <= 16) {
      if (mapped === 'date_start') mapped = 'date_planned_start';
      if (mapped === 'date_finished') mapped = 'date_planned_finished';
    } else {
      if (mapped === 'date_planned_start') mapped = 'date_start';
      if (mapped === 'date_planned_finished') mapped = 'date_finished';
    }
  } else if (model === 'project.project') {
    if (verNum <= 16 && mapped === 'allocated_hours') mapped = 'planned_hours';
    if (verNum >= 17 && mapped === 'planned_hours') mapped = 'allocated_hours';
  } else if (model === 'project.task') {
    if (verNum >= 15 && mapped === 'user_id') mapped = 'user_ids';
    if (verNum >= 15 && mapped.startsWith('user_id.')) mapped = 'user_ids.' + mapped.slice(8);
    if (verNum <= 14 && mapped === 'user_ids') mapped = 'user_id';
    if (verNum <= 16 && mapped === 'allocated_hours') mapped = 'planned_hours';
    if (verNum >= 17 && mapped === 'planned_hours') mapped = 'allocated_hours';
  }

  return mapped + suffix;
}

/**
 * Normalizes and translates an Odoo domain array for the target model and Odoo version.
 */
export function normalizeDomainForVersion(model, domainInput, verNum = 18, hasStockModule = true) {
  const parsed = parseOdooDomain(domainInput);
  if (!Array.isArray(parsed)) return parsed;

  const result = [];

  for (const item of parsed) {
    // Logical Polish notation operators: '&', '|', '!'
    if (typeof item === 'string') {
      result.push(item.trim());
      continue;
    }

    // Recover object-style domain clauses hallucinated by LLMs, e.g.:
    // {"product_id": "in", "values": [25984]} or {"field": "date", "operator": ">=", "value": "2026-09-17"}
    let tuple = item;
    if (!Array.isArray(tuple) && tuple && typeof tuple === 'object') {
      if (typeof tuple.field === 'string' && (tuple.operator || tuple.op)) {
        tuple = [tuple.field, tuple.operator || tuple.op, tuple.value !== undefined ? tuple.value : tuple.values];
      } else {
        const valKey = 'value' in tuple ? 'value' : 'values' in tuple ? 'values' : null;
        const fieldKey = Object.keys(tuple).find((k) => k !== 'value' && k !== 'values');
        if (fieldKey && valKey) {
          tuple = [fieldKey, tuple[fieldKey], tuple[valKey]];
        }
      }
    }

    if (!Array.isArray(tuple)) continue;

    // Nested sub-domain (rare, e.g. [[...]]) -> flatten if someone double-wrapped a single leaf
    if (tuple.length > 0 && Array.isArray(tuple[0]) && tuple.length !== 3) {
      result.push(...normalizeDomainForVersion(model, tuple, verNum, hasStockModule));
      continue;
    }

    // Recover 4-element range tuple: ["date", "between", "2026-07-01", "2026-12-31"] -> >= start AND <= end
    if (
      tuple.length === 4 &&
      typeof tuple[0] === 'string' &&
      typeof tuple[1] === 'string' &&
      /^(between|range|in|&)$/i.test(tuple[1].trim())
    ) {
      const translated = translateFieldName(model, tuple[0].trim(), verNum);
      result.push([translated, '>=', tuple[2]], [translated, '<=', tuple[3]]);
      continue;
    }

    // Recover 4-element LLM tuple mistake: ["date", "=", ">=", "2026-06-16"] -> ["date", ">=", "2026-06-16"]
    if (
      tuple.length === 4 &&
      typeof tuple[0] === 'string' &&
      tuple[1] === '=' &&
      typeof tuple[2] === 'string' &&
      /^(>=|<=|>|<|!=|in|not in|ilike|like)$/i.test(tuple[2].trim())
    ) {
      tuple = [tuple[0], tuple[2], tuple[3]];
    }

    if (tuple.length !== 3 || typeof tuple[0] !== 'string') {
      result.push(tuple);
      continue;
    }

    let [field, op, val] = tuple;
    field = field.trim();
    op = OPERATOR_MAP[String(op).trim().toUpperCase()] || OPERATOR_MAP[String(op).trim()] || String(op).trim();

    // Normalize stringified Python/JSON booleans where appropriate
    if (val === 'True' || val === 'true') {
      if (op === '=' || op === '!=') val = true;
    } else if (val === 'False' || val === 'false' || val === 'None') {
      if (op === '=' || op === '!=') val = false;
    }

    // Special structural domain rewrites across Odoo versions:

    // 1. account.move.line: product lines vs tax/receivable/entry lines
    if (model === 'account.move.line') {
      if (verNum <= 15 && field === 'display_type' && op === '=' && val === 'product') {
        result.push(['exclude_from_invoice_tab', '=', false]);
        result.push(['display_type', '=', false]);
        const hasMoveFilter = parsed.some(
          (c) => Array.isArray(c) && typeof c[0] === 'string' && c[0].startsWith('move_id')
        );
        if (!hasMoveFilter) {
          result.push(['move_id.move_type', 'in', ['out_invoice', 'out_refund', 'in_invoice', 'in_refund']]);
        }
        continue;
      }
      if (verNum >= 16 && field === 'exclude_from_invoice_tab' && op === '=' && val === false) {
        result.push(['display_type', '=', 'product']);
        continue;
      }
      if (verNum >= 16 && field === 'exclude_from_invoice_tab' && op === '=' && val === true) {
        result.push(['display_type', '!=', 'product']);
        continue;
      }

      // Receivable / Payable account_type <-> account_id.internal_type
      if (verNum <= 15 && (field === 'account_type' || field === 'account_id.account_type')) {
        const mapVal = (v) =>
          v === 'asset_receivable'
            ? 'receivable'
            : v === 'liability_payable'
              ? 'payable'
              : v === 'asset_cash'
                ? 'liquidity'
                : v;
        val = Array.isArray(val) ? val.map(mapVal) : mapVal(val);
        result.push(['account_id.internal_type', op, val]);
        continue;
      }
      if (verNum >= 16 && (field === 'account_id.internal_type' || field === 'internal_type')) {
        const mapVal = (v) =>
          v === 'receivable'
            ? 'asset_receivable'
            : v === 'payable'
              ? 'liability_payable'
              : v === 'liquidity'
                ? 'asset_cash'
                : v;
        val = Array.isArray(val) ? val.map(mapVal) : mapVal(val);
        result.push(['account_type', op, val]);
        continue;
      }
    }

    // 2. account.payment: state values changed in Odoo 18 ('posted' -> ['in_process', 'paid'], 'cancel' -> 'canceled')
    if (model === 'account.payment' && field === 'state') {
      if (verNum >= 18) {
        if (op === '=' && val === 'posted') {
          result.push(['state', 'in', ['in_process', 'paid']]);
          continue;
        }
        if (op === '!=' && val === 'posted') {
          result.push(['state', 'not in', ['in_process', 'paid']]);
          continue;
        }
        if (val === 'cancel') val = 'canceled';
        if (Array.isArray(val)) {
          const expanded = [];
          for (const v of val) {
            if (v === 'posted') expanded.push('in_process', 'paid');
            else if (v === 'cancel') expanded.push('canceled');
            else expanded.push(v);
          }
          val = [...new Set(expanded)];
        }
      } else {
        if (val === 'paid' || val === 'in_process') val = 'posted';
        if (val === 'canceled') val = 'cancel';
        if (Array.isArray(val)) {
          val = [...new Set(val.map((v) => (v === 'paid' || v === 'in_process' ? 'posted' : v === 'canceled' ? 'cancel' : v)))];
        }
      }
    }

    // 3. product.product / product.template: detailed_type='product' -> Odoo 18 type='consu' + is_storable=true
    if ((model === 'product.product' || model === 'product.template') && verNum >= 18) {
      if ((field === 'detailed_type' || field === 'type') && op === '=' && val === 'product') {
        result.push(['type', '=', 'consu']);
        if (hasStockModule) {
          result.push(['is_storable', '=', true]);
        }
        continue;
      }
      if (!hasStockModule && field === 'is_storable') {
        continue;
      }
    }

    // 4. project.task: is_closed is non-stored on Odoo 18 -> rewrite to stored 'state' filter!
    if (model === 'project.task' && field === 'is_closed' && verNum >= 16) {
      if ((op === '=' && val === false) || (op === '!=' && val === true)) {
        result.push(['state', 'not in', ['1_done', '1_canceled']]);
        continue;
      }
      if ((op === '=' && val === true) || (op === '!=' && val === false)) {
        result.push(['state', 'in', ['1_done', '1_canceled']]);
        continue;
      }
    }

    // 4b. Date/datetime range mistake: ["date", "in"/"&"/"between", ["2026-10-01", "2026-12-31"]] -> >= start AND <= end
    if (
      (op === 'in' || op === '&' || op === 'between' || op === 'range') &&
      Array.isArray(val) &&
      val.length === 2 &&
      typeof val[0] === 'string' &&
      typeof val[1] === 'string' &&
      /^\d{4}-\d{2}-\d{2}/.test(val[0]) &&
      /^\d{4}-\d{2}-\d{2}/.test(val[1]) &&
      val[0] < val[1] &&
      /(^|\.)(date|invoice_date|invoice_date_due|date_order|date_approve|date_planned|scheduled_date|date_done|date_deadline|create_date|write_date)$/.test(
        field
      )
    ) {
      const translated = translateFieldName(model, field, verNum);
      result.push([translated, '>=', val[0]], [translated, '<=', val[1]]);
      continue;
    }

    // 5. Smart format-agnostic search for phone/mobile, NIT/VAT, emails, and human names (single OR multi-value `in`)
    if (
      op === 'in' &&
      Array.isArray(val) &&
      val.length > 0 &&
      val.every((v) => typeof v === 'string' || typeof v === 'number')
    ) {
      const cleanVals = val.map((v) => String(v).trim()).filter(Boolean);
      const isPhoneField =
        field === 'phone' || field === 'mobile' || field.endsWith('.phone') || field.endsWith('.mobile');
      if (isPhoneField && cleanVals.length > 0) {
        const patterns = cleanVals
          .map((v) => buildDigitWildcardPattern(v, { isPhone: true }))
          .filter(Boolean);
        if (patterns.length > 0) {
          const alreadyHasOtherPhoneField =
            model === 'res.partner' &&
            parsed.some(
              (c) =>
                Array.isArray(c) &&
                ((field === 'phone' && c[0] === 'mobile') || (field === 'mobile' && c[0] === 'phone'))
            );
          const leaves = [];
          const translated = translateFieldName(model, field, verNum);
          for (const pat of patterns) {
            if (model === 'res.partner' && (field === 'phone' || field === 'mobile') && !alreadyHasOtherPhoneField) {
              leaves.push(['phone', 'ilike', pat], ['mobile', 'ilike', pat]);
            } else {
              leaves.push([translated, 'ilike', pat]);
            }
          }
          pushOrLeaves(result, leaves);
          continue;
        }
      }

      const isVatField = field === 'vat' || field.endsWith('.vat');
      if (isVatField && cleanVals.length > 0) {
        const patterns = cleanVals
          .map((v) => buildDigitWildcardPattern(v, { isPhone: false }))
          .filter(Boolean);
        if (patterns.length > 0) {
          const translated = translateFieldName(model, field, verNum);
          pushOrLeaves(
            result,
            patterns.map((pat) => [translated, 'ilike', pat])
          );
          continue;
        }
      }

      const isHumanTextField =
        field === 'email' ||
        field.endsWith('.email') ||
        field === 'display_name' ||
        field.endsWith('.name') ||
        (field === 'name' && HUMAN_NAME_MODELS.has(model));
      if (isHumanTextField && cleanVals.length > 0) {
        const translated = translateFieldName(model, field, verNum);
        pushOrLeaves(
          result,
          cleanVals.map((v) => [translated, 'ilike', v])
        );
        continue;
      }
    }

    if (
      (op === '=' || op === 'ilike' || op === 'like') &&
      (typeof val === 'string' || typeof val === 'number') &&
      String(val).trim().length > 0
    ) {
      const strVal = String(val).trim();
      const isPhoneField =
        field === 'phone' || field === 'mobile' || field.endsWith('.phone') || field.endsWith('.mobile');
      if (isPhoneField) {
        const pattern = buildDigitWildcardPattern(strVal, { isPhone: true });
        if (pattern) {
          const alreadyHasOtherPhoneField =
            model === 'res.partner' &&
            parsed.some(
              (c) =>
                Array.isArray(c) &&
                ((field === 'phone' && c[0] === 'mobile') || (field === 'mobile' && c[0] === 'phone'))
            );
          if (model === 'res.partner' && (field === 'phone' || field === 'mobile') && !alreadyHasOtherPhoneField) {
            result.push('|', ['phone', 'ilike', pattern], ['mobile', 'ilike', pattern]);
          } else {
            result.push([translateFieldName(model, field, verNum), 'ilike', pattern]);
          }
          continue;
        }
      }

      const isVatField = field === 'vat' || field.endsWith('.vat');
      if (isVatField) {
        const pattern = buildDigitWildcardPattern(strVal, { isPhone: false });
        if (pattern) {
          result.push([translateFieldName(model, field, verNum), 'ilike', pattern]);
          continue;
        }
      }

      if (op === '=' && typeof val === 'string') {
        if (field === 'email' || field.endsWith('.email')) {
          op = 'ilike';
        } else if (field === 'partner_id') {
          field = 'partner_id.name';
          op = 'ilike';
        } else if (
          field === 'display_name' ||
          field.endsWith('.name') ||
          (field === 'name' && HUMAN_NAME_MODELS.has(model))
        ) {
          op = 'ilike';
        }
      }
    }

    const translatedField = translateFieldName(model, field, verNum);
    result.push([translatedField, op, val]);
  }

  return repairInsufficientOrOperators(result);
}

/**
 * Sanitizes MCP tool arguments before sending to Odoo MCP server.
 */
export function sanitizeMcpToolArgs(
  toolName,
  rawArgs,
  { verNum = 18, enabledModelsMap = null, isMultiCurrency = false } = {}
) {
  const args = rawArgs && typeof rawArgs === 'object' ? { ...rawArgs } : {};

  // Strip null/undefined optional parameters so MCP server uses clean defaults
  for (const key of Object.keys(args)) {
    if (args[key] === null || args[key] === undefined) {
      delete args[key];
    }
  }

  if (!args.model) return args;

  args.model = translateModelName(args.model, verNum);
  const model = args.model;

  // Detect whether stock module models are present when enabledModelsMap is known
  const hasStockModule =
    !enabledModelsMap ||
    enabledModelsMap.size === 0 ||
    enabledModelsMap.has('stock.quant') ||
    enabledModelsMap.has('stock.picking') ||
    enabledModelsMap.has('stock.move');

  // 1. Domain sanitization
  if (args.domain !== undefined) {
    args.domain = normalizeDomainForVersion(model, args.domain, verNum, hasStockModule);
  }

  // 2. Fields array sanitization
  if (Array.isArray(args.fields)) {
    const isAll = args.fields.includes('__all__');
    if (!isAll) {
      let cleaned = args.fields
        .map((f) => translateFieldName(model, f, verNum))
        .filter(Boolean);

      // Remove stock-only product fields if tenant clearly has no stock models enabled
      if (
        (model === 'product.product' || model === 'product.template') &&
        enabledModelsMap &&
        enabledModelsMap.size > 0 &&
        !hasStockModule
      ) {
        cleaned = cleaned.filter((f) => !STOCK_DEPENDENT_PRODUCT_FIELDS.has(f));
      }

      // Remove v15-only or v18-only invalid fields
      if (model === 'account.move' && verNum <= 16) {
        cleaned = cleaned.filter((f) => f !== 'delivery_date');
      }

      if (!cleaned.includes('id')) {
        cleaned.unshift('id');
      }
      if (
        toolName === 'search_records' &&
        model === 'product.product' &&
        !cleaned.includes('display_name') &&
        !cleaned.includes('name')
      ) {
        cleaned.push('display_name');
      }
      args.fields = [...new Set(cleaned)];
    }
  }

  // 3. Limit clamping (Odoo MCP server caps at 100)
  if (args.limit !== undefined) {
    const n = Number(args.limit);
    args.limit = Number.isFinite(n) ? Math.min(100, Math.max(1, Math.floor(n))) : 25;
  } else if (toolName === 'search_records' || toolName === 'aggregate_records') {
    args.limit = 25;
  }

  // Prevent LLM from passing limit=1 when searching product.product variants by name/attributes
  if (
    toolName === 'search_records' &&
    model === 'product.product' &&
    args.limit < 25 &&
    Array.isArray(args.domain) &&
    !args.domain.some((c) => Array.isArray(c) && c[0] === 'id')
  ) {
    args.limit = 25;
  }

  // 4. Order translation
  if (typeof args.order === 'string' && args.order.trim() !== '') {
    args.order = args.order
      .split(',')
      .map((clause) => {
        const parts = clause.trim().split(/\s+/);
        if (parts.length === 0 || !parts[0]) return '';
        parts[0] = translateFieldName(model, parts[0], verNum);
        return parts.join(' ');
      })
      .filter(Boolean)
      .join(', ');
  }

  // 5. aggregate_records guardrails
  if (toolName === 'aggregate_records') {
    if (!Array.isArray(args.groupby) || args.groupby.length === 0) {
      // Odoo MCP rejects empty groupby=[]; fallback to company_id (or active/create_uid) for grand totals
      args.groupby = ['company_id'];
    } else {
      args.groupby = args.groupby.map((g) => {
        const mapped = translateFieldName(model, g, verNum);
        // Odoo read_group rejects dotted related fields like order_id.date_order:month in groupby on sale.order.line!
        if (model === 'sale.order.line' && /^order_id\.date_order(:|$)/.test(mapped)) {
          return mapped.replace(/^order_id\.date_order/, 'create_date');
        }
        return mapped;
      });
    }

    const normalizeAggExpr = (rawAgg) => {
      let expr = String(rawAgg || '').trim();
      if (!expr) return '';
      if (expr === '__count') return '__count';
      // Recover SQL-style LLM syntax: "sum(product_uom_qty)" -> "product_uom_qty:sum"
      const sqlMatch = expr.match(/^(sum|avg|min|max|count|count_distinct|array_agg|bool_and|bool_or)\s*\(\s*([a-zA-Z0-9_.]+)\s*\)$/i);
      if (sqlMatch) {
        expr = `${sqlMatch[2]}:${sqlMatch[1].toLowerCase()}`;
      }
      // Flip reversed LLM syntax: "sum:product_uom_qty" -> "product_uom_qty:sum"
      const revMatch = expr.match(/^(sum|avg|min|max|count|count_distinct|array_agg|bool_and|bool_or):([a-zA-Z0-9_.]+)$/i);
      if (revMatch) {
        expr = `${revMatch[2]}:${revMatch[1].toLowerCase()}`;
      }
      // Recover dot-separated LLM syntax: "product_uom_qty.sum" -> "product_uom_qty:sum"
      const dotMatch = expr.match(/^([a-zA-Z0-9_]+)\.(sum|avg|min|max|count|count_distinct)$/i);
      if (dotMatch) {
        expr = `${dotMatch[1]}:${dotMatch[2].toLowerCase()}`;
      }
      // Drop bare field names without an aggregate operator (e.g. "product_id") that crash Odoo read_group
      if (!expr.includes(':')) return '';
      return translateFieldName(model, expr, verNum);
    };

    if (verNum >= 19) {
      // Odoo 19 formatted_read_group requires '__count' explicitly to return record counts per group!
      const cleanedAggs = Array.isArray(args.aggregates)
        ? args.aggregates.map(normalizeAggExpr).filter(Boolean)
        : [];
      if (!cleanedAggs.includes('__count')) {
        cleanedAggs.unshift('__count');
      }
      args.aggregates = [...new Set(cleanedAggs)];
    } else if (Array.isArray(args.aggregates)) {
      const cleanedAggs = args.aggregates
        .filter((a) => String(a || '').trim() !== '__count')
        .map(normalizeAggExpr)
        .filter(Boolean);
      if (cleanedAggs.length === 0) {
        delete args.aggregates;
      } else {
        args.aggregates = [...new Set(cleanedAggs)];
      }
    }

    if (Array.isArray(args.aggregates)) {
      const hasMonetaryAgg = args.aggregates.some((a) =>
        /^(amount_total|amount_untaxed|amount_tax|amount_residual|price_total|price_subtotal)(:|$)/.test(
          String(a || '').trim()
        )
      );
      if (
        isMultiCurrency &&
        hasMonetaryAgg &&
        (model === 'sale.order' || model === 'purchase.order') &&
        !args.groupby.includes('currency_id')
      ) {
        args.groupby = [...args.groupby, 'currency_id'];
      }
    }

    // Odoo 18+ read_group / formatted_read_group requires `order` terms to match an exact aggregate (e.g. `price_subtotal:sum desc`)
    // or an exact groupby spec (e.g. `date:month asc`). Auto-rewrite bare field names to prevent retry loops!
    if (verNum >= 18 && typeof args.order === 'string' && args.order.trim() !== '') {
      const validGroupby = new Set(args.groupby || []);
      const validAggs = Array.isArray(args.aggregates) ? args.aggregates : [];
      const fixedClauses = [];
      for (const rawClause of args.order.split(',')) {
        const parts = rawClause.trim().split(/\s+/);
        let term = parts[0];
        const dir = parts[1] ? parts[1].toLowerCase() : '';
        if (!term) continue;

        const sqlOrder = term.match(/^(sum|avg|min|max|count|count_distinct)\s*\(\s*([a-zA-Z0-9_.]+)\s*\)$/i);
        if (sqlOrder) {
          term = translateFieldName(model, `${sqlOrder[2]}:${sqlOrder[1].toLowerCase()}`, verNum);
        } else {
          const revOrder = term.match(/^(sum|avg|min|max|count|count_distinct):([a-zA-Z0-9_.]+)$/i);
          const dotOrder = term.match(/^([a-zA-Z0-9_]+)\.(sum|avg|min|max|count|count_distinct)$/i);
          if (revOrder) {
            term = translateFieldName(model, `${revOrder[2]}:${revOrder[1].toLowerCase()}`, verNum);
          } else if (dotOrder) {
            term = translateFieldName(model, `${dotOrder[1]}:${dotOrder[2].toLowerCase()}`, verNum);
          }
        }

        if (model === 'sale.order.line' && /^order_id\.date_order(:|$)/.test(term)) {
          term = term.replace(/^order_id\.date_order/, 'create_date');
        }

        if (validGroupby.has(term) || validAggs.includes(term)) {
          fixedClauses.push(dir ? `${term} ${dir}` : term);
          continue;
        }
        const matchedAgg = validAggs.find((a) => a.startsWith(`${term}:`));
        if (matchedAgg) {
          fixedClauses.push(dir ? `${matchedAgg} ${dir}` : matchedAgg);
          continue;
        }
        const matchedGroup = (args.groupby || []).find((g) => g.startsWith(`${term}:`));
        if (matchedGroup) {
          fixedClauses.push(dir ? `${matchedGroup} ${dir}` : matchedGroup);
        }
      }
      if (fixedClauses.length > 0) {
        args.order = fixedClauses.join(', ');
      } else {
        delete args.order;
      }
    }
  }

  // 6. create_record / update_record values translation & ORM command normalization
  if ((toolName === 'create_record' || toolName === 'update_record') && args.values && typeof args.values === 'object') {
    args.values = sanitizeWriteValues(model, args.values, verNum);
  }

  return args;
}

const ONE2MANY_CHILD_MODEL = {
  'sale.order:order_line': 'sale.order.line',
  'purchase.order:order_line': 'purchase.order.line',
  'account.move:invoice_line_ids': 'account.move.line',
  'mrp.bom:bom_line_ids': 'mrp.bom.line',
  'mrp.production:move_raw_ids': 'stock.move',
};

const MANY2MANY_FIELDS = new Set([
  'user_ids',
  'tag_ids',
  'category_id',
  'tax_ids',
  'taxes_id',
  'tax_id',
  'partner_ids',
  'sale_line_ids',
]);

const FLOAT_HOUR_FIELDS = new Set([
  'unit_amount',
  'allocated_hours',
  'planned_hours',
  'effective_hours',
]);

/**
 * Normalizes `values` payload for `create_record` and `update_record`:
 * - Translates version-specific field names (e.g. ref <-> memo, planned_hours <-> allocated_hours, user_id -> user_ids).
 * - Converts "HH:MM" strings on hour fields (e.g. "02:30" -> 2.5).
 * - Wraps flat integer arrays on Many2many fields into `[[6, 0, [...]]]` for universal Odoo 14–19 compatibility.
 * - Wraps plain dicts inside One2many line fields (`order_line`, `invoice_line_ids`, etc.) into `[0, 0, {...}]`
 *   and normalizes line quantity field names (`product_uom_qty` vs `product_qty` vs `quantity`).
 */
export function sanitizeWriteValues(model, rawValues, verNum = 18) {
  if (!rawValues || typeof rawValues !== 'object' || Array.isArray(rawValues)) {
    return rawValues;
  }

  const cleanValues = {};

  for (const [rawKey, rawVal] of Object.entries(rawValues)) {
    const key = translateFieldName(model, rawKey, verNum);
    let val = rawVal;

    // Normalize line quantity aliases inside child line models
    let finalKey = key;
    if (model === 'sale.order.line' && (key === 'quantity' || key === 'qty' || key === 'product_qty')) {
      finalKey = 'product_uom_qty';
    } else if (model === 'purchase.order.line' && (key === 'quantity' || key === 'qty' || key === 'product_uom_qty')) {
      finalKey = 'product_qty';
    } else if (model === 'account.move.line' && (key === 'product_uom_qty' || key === 'product_qty' || key === 'qty')) {
      finalKey = 'quantity';
    }

    // Convert "HH:MM" strings to decimal hours on float_time fields
    if (FLOAT_HOUR_FIELDS.has(finalKey) && typeof val === 'string' && /^\d{1,4}:\d{2}$/.test(val.trim())) {
      const [h, m] = val.trim().split(':').map(Number);
      val = Math.round((h + m / 60) * 10000) / 10000;
    }

    // Wrap flat integer list [1, 2] into Many2many command [[6, 0, [1, 2]]]
    if (MANY2MANY_FIELDS.has(finalKey) && Array.isArray(val)) {
      if (val.length === 0) {
        val = [[6, 0, []]];
      } else if (val.every((item) => Number.isInteger(item))) {
        val = [[6, 0, val]];
      }
    }

    // Wrap & sanitize One2many nested line commands (order_line, invoice_line_ids, etc.)
    const childModel = ONE2MANY_CHILD_MODEL[`${model}:${finalKey}`];
    if (childModel && Array.isArray(val)) {
      val = val.map((entry) => {
        // Plain object -> wrap in [0, 0, {...}]
        if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
          return [0, 0, sanitizeWriteValues(childModel, entry, verNum)];
        }
        // ORM command tuple [0, 0, {...}] or [1, id, {...}]
        if (Array.isArray(entry) && entry.length === 3 && entry[2] && typeof entry[2] === 'object' && !Array.isArray(entry[2])) {
          return [entry[0], entry[1], sanitizeWriteValues(childModel, entry[2], verNum)];
        }
        return entry;
      });
    }

    cleanValues[finalKey] = val;
  }

  return cleanValues;
}

/**
 * Extracts invalid field name from an Odoo ValueError / MCP error message if present.
 * Examples:
 * - "Invalid field 'qty_available' on model 'product.product'"
 * - "Invalid field product.product.qty_available in leaf ..."
 */
export function extractInvalidFieldFromError(errorText) {
  const text = String(errorText || '');
  const m1 = text.match(/Invalid field ['"]([^'"]+)['"]/i);
  if (m1) {
    const parts = m1[1].split('.');
    return parts[parts.length - 1];
  }
  const m2 = text.match(/Invalid field [a-z0-9_.]+\.([a-z0-9_]+)/i);
  if (m2) return m2[1];
  return null;
}

/**
 * Computes exact local dates and UTC datetime boundaries for a given IANA timezone
 * (default America/Bogota, UTC-5) so Odoo datetime queries (which are always stored in UTC)
 * are 100% accurate to the second.
 */
export function computeOdooDateContext(now = new Date(), timeZone = 'America/Bogota') {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  const parts = fmt.formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t)?.value || '00';
  const year = Number(get('year'));
  const month = Number(get('month'));
  const day = Number(get('day'));
  const hourStr = get('hour') === '24' ? '00' : get('hour');
  const localNowStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')} ${hourStr}:${get('minute')}`;
  const todayDate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

  // Determine timezone offset in minutes at `now`
  const asUtcMs = Date.UTC(year, month - 1, day, Number(hourStr), Number(get('minute')), Number(get('second')));
  const offsetMinutes = Math.round((asUtcMs - now.getTime()) / 60000); // e.g. -300 for America/Bogota

  function localMidnightToUtcString(y, m1, d, endOfDay = false) {
    const baseUtc = Date.UTC(y, m1 - 1, d, endOfDay ? 23 : 0, endOfDay ? 59 : 0, endOfDay ? 59 : 0);
    const actualUtc = new Date(baseUtc - offsetMinutes * 60000);
    return actualUtc.toISOString().slice(0, 19).replace('T', ' ');
  }

  const lastDayThisMonth = new Date(year, month, 0).getDate();
  const monthStartDate = `${year}-${String(month).padStart(2, '0')}-01`;
  const monthEndDate = `${year}-${String(month).padStart(2, '0')}-${String(lastDayThisMonth).padStart(2, '0')}`;

  const prevMonth = month === 1 ? 12 : month - 1;
  const prevMonthYear = month === 1 ? year - 1 : year;
  const lastDayPrevMonth = new Date(prevMonthYear, prevMonth, 0).getDate();
  const prevMonthStartDate = `${prevMonthYear}-${String(prevMonth).padStart(2, '0')}-01`;
  const prevMonthEndDate = `${prevMonthYear}-${String(prevMonth).padStart(2, '0')}-${String(lastDayPrevMonth).padStart(2, '0')}`;

  const yearStartDate = `${year}-01-01`;
  const yearEndDate = `${year}-12-31`;

  function dateMinusDays(days) {
    const dt = new Date(Date.UTC(year, month - 1, day - days));
    return dt.toISOString().slice(0, 10);
  }

  return {
    timeZone,
    localNowStr,
    todayDate,
    daysAgo30: dateMinusDays(30),
    daysAgo45: dateMinusDays(45),
    daysAgo60: dateMinusDays(60),
    daysAgo90: dateMinusDays(90),
    todayUtcStart: localMidnightToUtcString(year, month, day, false),
    todayUtcEnd: localMidnightToUtcString(year, month, day, true),
    monthStartDate,
    monthEndDate,
    monthUtcStart: localMidnightToUtcString(year, month, 1, false),
    monthUtcEnd: localMidnightToUtcString(year, month, lastDayThisMonth, true),
    prevMonthStartDate,
    prevMonthEndDate,
    prevMonthUtcStart: localMidnightToUtcString(prevMonthYear, prevMonth, 1, false),
    prevMonthUtcEnd: localMidnightToUtcString(prevMonthYear, prevMonth, lastDayPrevMonth, true),
    yearStartDate,
    yearEndDate,
    yearUtcStart: localMidnightToUtcString(year, 1, 1, false),
    yearUtcEnd: localMidnightToUtcString(year, 12, 31, true),
  };
}
