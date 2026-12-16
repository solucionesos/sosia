import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { calculateNextResetDate, clampCutoffDay, toIsoDate } from '../utils/billing.js';
import { runMonthlyQuotaResetCheck } from '../services/cronService.js';
import { parseCsv, parseBool, parseIntSafe } from '../utils/csvParser.js';
import { invalidateTenantMcpCache } from '../services/mcpClient.js';

const router = Router();

router.use(requireAuth, requireAdmin);

const createTenantSchema = z.object({
  username: z.string().trim().min(2).max(120),
  password: z.string().min(6).max(200),
  role: z.enum(['user', 'admin']).default('user'),
  company_name: z.string().trim().min(1).max(255),
  odoo_url: z.string().trim().max(500).default(''),
  odoo_version: z.string().trim().max(20).default('18'),
  mcp_endpoint: z.string().trim().max(500).default(''),
  mcp_token: z.string().trim().max(1000).default(''),
  llm_model: z.string().trim().max(120).default(''),
  llm_base_url: z.string().trim().max(500).default(''),
  custom_prompt: z.string().default(''),
  custom_instructions: z.string().default(''),
  active: z.boolean().default(true),
  shared_pool: z.boolean().default(true),
  billing_cutoff_day: z.coerce.number().int().min(1).max(31).default(1),
  token_limit: z.coerce.number().int().min(0).default(0),
});

const updateTenantSchema = createTenantSchema.partial().extend({
  password: z.string().min(6).max(200).optional().or(z.literal('')),
});

function sanitizeTenantRow(row) {
  const cutoff = clampCutoffDay(row.billing_cutoff_day);
  return {
    id: row.id,
    username: row.username,
    role: row.role,
    company_name: row.company_name,
    odoo_url: row.odoo_url,
    odoo_version: row.odoo_version,
    mcp_endpoint: row.mcp_endpoint,
    has_mcp_token: Boolean(row.mcp_token && row.mcp_token.trim() !== ''),
    llm_model: row.llm_model,
    llm_base_url: row.llm_base_url,
    custom_prompt: row.custom_prompt,
    custom_instructions: row.custom_instructions,
    active: row.active,
    shared_pool: row.shared_pool,
    billing_cutoff_day: cutoff,
    next_reset_date: calculateNextResetDate(cutoff),
    last_reset_date: row.last_reset_date,
    token_limit: Number(row.token_limit || 0),
    user_tokens: Number(row.user_tokens || 0),
    prompt_tokens: Number(row.prompt_tokens || 0),
    completion_tokens: Number(row.completion_tokens || 0),
    total_tokens: Number(row.total_tokens || 0),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

router.get('/tenants', async (_req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM tenants ORDER BY company_name ASC, username ASC');
    return res.json({ success: true, tenants: rows.map(sanitizeTenantRow) });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

router.post('/tenants/import-csv', async (req, res) => {
  const csvText = String(req.body?.csv || '');
  if (!csvText.trim()) {
    return res.status(400).json({ success: false, message: 'Contenido CSV vacío.' });
  }

  const parsedRows = parseCsv(csvText);
  if (parsedRows.length === 0) {
    return res.status(400).json({
      success: false,
      message: 'No se encontraron filas válidas en el CSV.',
    });
  }

  const imported = [];
  const errors = [];

  for (let i = 0; i < parsedRows.length; i++) {
    const r = parsedRows[i];
    const username = String(r.username || '').trim();
    const companyName = String(r.company_name || '').trim();
    if (!username || !companyName) {
      errors.push(`Fila ${i + 2}: username y company_name son obligatorios.`);
      continue;
    }

    const rawPassword = String(r.password || '').trim();
    const odooUrl = String(r.odoo_url || '').trim();
    const odooVersion = String(r.odoo_version || '18').trim() || '18';
    const mcpEndpoint = String(r.mcp_endpoint || '').trim();
    const mcpToken = String(r.mcp_bearer_token || r.mcp_token || '').trim();
    const llmModel = String(r.llm_model || '').trim();
    const llmBaseUrl = String(r.llm_base_url || '').trim();
    const customPrompt = String(r.custom_prompt || '');
    const customInstructions = String(r.custom_instructions || '');
    const active = parseBool(r.active, true);
    const sharedPool = parseBool(r.shared_pool, true);
    const billingCutoffDay = clampCutoffDay(r.billing_cutoff_day || 1);
    const lastResetDate = String(r.last_reset_date || '').trim();
    const tokenLimit = Math.max(0, parseIntSafe(r.token_limit, 0));
    const promptTokens = Math.max(0, parseIntSafe(r.prompt_tokens, 0));
    const completionTokens = Math.max(0, parseIntSafe(r.completion_tokens, 0));
    const totalTokens = Math.max(0, parseIntSafe(r.total_tokens, promptTokens + completionTokens));
    const userTokens = Math.max(0, parseIntSafe(r.user_tokens, totalTokens));
    const role = String(r.role || '').trim() === 'admin' ? 'admin' : 'user';

    try {
      const existingRes = await pool.query('SELECT id, password_hash FROM tenants WHERE username = $1', [
        username,
      ]);

      if (existingRes.rows[0]) {
        const passwordHash = rawPassword
          ? await bcrypt.hash(rawPassword, 12)
          : existingRes.rows[0].password_hash;

        const { rows } = await pool.query(
          `UPDATE tenants SET
            password_hash = $1,
            company_name = $2,
            odoo_url = $3,
            odoo_version = $4,
            mcp_endpoint = $5,
            mcp_token = CASE WHEN $6 <> '' THEN $6 ELSE mcp_token END,
            llm_model = $7,
            llm_base_url = $8,
            custom_prompt = $9,
            custom_instructions = $10,
            active = $11,
            shared_pool = $12,
            billing_cutoff_day = $13,
            last_reset_date = $14,
            token_limit = $15,
            prompt_tokens = $16,
            completion_tokens = $17,
            total_tokens = $18,
            user_tokens = $19,
            updated_at = NOW()
          WHERE id = $20
          RETURNING *`,
          [
            passwordHash,
            companyName,
            odooUrl,
            odooVersion,
            mcpEndpoint,
            mcpToken,
            llmModel,
            llmBaseUrl,
            customPrompt,
            customInstructions,
            active,
            sharedPool,
            billingCutoffDay,
            lastResetDate,
            tokenLimit,
            promptTokens,
            completionTokens,
            totalTokens,
            userTokens,
            existingRes.rows[0].id,
          ]
        );
        invalidateTenantMcpCache(existingRes.rows[0].id);
        imported.push({ action: 'updated', tenant: sanitizeTenantRow(rows[0]) });
      } else {
        if (!rawPassword) {
          errors.push(`Fila ${i + 2} (${username}): contraseña requerida para usuario nuevo.`);
          continue;
        }
        const passwordHash = await bcrypt.hash(rawPassword, 12);
        const { rows } = await pool.query(
          `INSERT INTO tenants (
            username, password_hash, role, company_name, odoo_url, odoo_version,
            mcp_endpoint, mcp_token, llm_model, llm_base_url, custom_prompt,
            custom_instructions, active, shared_pool, billing_cutoff_day,
            last_reset_date, token_limit, prompt_tokens, completion_tokens,
            total_tokens, user_tokens
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
          RETURNING *`,
          [
            username,
            passwordHash,
            role,
            companyName,
            odooUrl,
            odooVersion,
            mcpEndpoint,
            mcpToken,
            llmModel,
            llmBaseUrl,
            customPrompt,
            customInstructions,
            active,
            sharedPool,
            billingCutoffDay,
            lastResetDate,
            tokenLimit,
            promptTokens,
            completionTokens,
            totalTokens,
            userTokens,
          ]
        );
        imported.push({ action: 'created', tenant: sanitizeTenantRow(rows[0]) });
      }
    } catch (err) {
      errors.push(`Fila ${i + 2} (${username}): ${err.message}`);
    }
  }

  return res.json({
    success: true,
    importedCount: imported.length,
    imported,
    errors,
  });
});

router.post('/tenants', async (req, res) => {
  const parsed = createTenantSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      message: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join(', '),
    });
  }

  const d = parsed.data;
  try {
    const hash = await bcrypt.hash(d.password, 12);
    const { rows } = await pool.query(
      `INSERT INTO tenants (
        username, password_hash, role, company_name, odoo_url, odoo_version,
        mcp_endpoint, mcp_token, llm_model, llm_base_url, custom_prompt,
        custom_instructions, active, shared_pool, billing_cutoff_day, token_limit
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
      RETURNING *`,
      [
        d.username,
        hash,
        d.role,
        d.company_name,
        d.odoo_url,
        d.odoo_version,
        d.mcp_endpoint,
        d.mcp_token,
        d.llm_model,
        d.llm_base_url,
        d.custom_prompt,
        d.custom_instructions,
        d.active,
        d.shared_pool,
        d.billing_cutoff_day,
        d.token_limit,
      ]
    );

    return res.status(201).json({ success: true, tenant: sanitizeTenantRow(rows[0]) });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ success: false, message: 'El nombre de usuario ya existe.' });
    }
    return res.status(500).json({ success: false, message: err.message });
  }
});

router.put('/tenants/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ success: false, message: 'ID inválido' });
  }

  const parsed = updateTenantSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      message: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join(', '),
    });
  }

  const d = parsed.data;
  const fields = [];
  const values = [];
  let idx = 1;

  const directColumns = [
    'username',
    'role',
    'company_name',
    'odoo_url',
    'odoo_version',
    'mcp_endpoint',
    'llm_model',
    'llm_base_url',
    'custom_prompt',
    'custom_instructions',
    'active',
    'shared_pool',
    'billing_cutoff_day',
    'token_limit',
  ];

  for (const col of directColumns) {
    if (d[col] !== undefined) {
      fields.push(`${col} = $${idx++}`);
      values.push(d[col]);
    }
  }

  // Only overwrite mcp_token if explicitly provided and non-empty
  if (typeof d.mcp_token === 'string' && d.mcp_token.trim() !== '') {
    fields.push(`mcp_token = $${idx++}`);
    values.push(d.mcp_token.trim());
  }

  if (typeof d.password === 'string' && d.password.trim() !== '') {
    const hash = await bcrypt.hash(d.password, 12);
    fields.push(`password_hash = $${idx++}`);
    values.push(hash);
  }

  if (fields.length === 0) {
    return res.status(400).json({ success: false, message: 'No hay campos para actualizar.' });
  }

  fields.push(`updated_at = NOW()`);
  values.push(id);

  try {
    const { rows } = await pool.query(
      `UPDATE tenants SET ${fields.join(', ')} WHERE id = $${idx} RETURNING *`,
      values
    );
    if (!rows[0]) {
      return res.status(404).json({ success: false, message: 'Usuario no encontrado.' });
    }
    invalidateTenantMcpCache(id);
    return res.json({ success: true, tenant: sanitizeTenantRow(rows[0]) });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ success: false, message: 'El nombre de usuario ya existe.' });
    }
    return res.status(500).json({ success: false, message: err.message });
  }
});

router.delete('/tenants/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ success: false, message: 'ID inválido' });
  }
  if (id === req.tenant.id) {
    return res.status(400).json({ success: false, message: 'No puedes eliminar tu propia cuenta.' });
  }

  const { rowCount } = await pool.query('DELETE FROM tenants WHERE id = $1', [id]);
  if (rowCount === 0) {
    return res.status(404).json({ success: false, message: 'Usuario no encontrado.' });
  }
  return res.json({ success: true });
});

router.post('/tenants/:id/reset-quota', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ success: false, message: 'ID inválido' });
  }

  const todayIso = toIsoDate();
  const { rows } = await pool.query(
    `UPDATE tenants
     SET user_tokens = 0, prompt_tokens = 0, completion_tokens = 0, total_tokens = 0,
         last_reset_date = $1, updated_at = NOW()
     WHERE id = $2
     RETURNING *`,
    [todayIso, id]
  );

  if (!rows[0]) {
    return res.status(404).json({ success: false, message: 'Usuario no encontrado.' });
  }

  // If shared pool, also reset peers of same company if requested
  if (rows[0].shared_pool && req.body?.includeCompanyPool !== false) {
    await pool.query(
      `UPDATE tenants
       SET user_tokens = 0, prompt_tokens = 0, completion_tokens = 0, total_tokens = 0,
           last_reset_date = $1, updated_at = NOW()
       WHERE company_name = $2 AND shared_pool = TRUE`,
      [todayIso, rows[0].company_name]
    );
  }

  return res.json({ success: true, tenant: sanitizeTenantRow(rows[0]) });
});

router.post('/billing/run-cutoff-check', async (_req, res) => {
  const count = await runMonthlyQuotaResetCheck();
  return res.json({ success: true, resetCount: count });
});

router.get('/audit-logs', async (req, res) => {
  const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50)));
  const username = req.query.username ? String(req.query.username).trim() : '';
  const company = req.query.company ? String(req.query.company).trim() : '';

  const where = [];
  const params = [];
  let idx = 1;

  if (username) {
    where.push(`username = $${idx++}`);
    params.push(username);
  }
  if (company) {
    where.push(`company_name = $${idx++}`);
    params.push(company);
  }

  params.push(limit);
  const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

  const { rows } = await pool.query(
    `SELECT id, username, company_name, session_id, execution_id, user_message,
            llm_model, llm_iterations, tool_calls_count,
            prompt_tokens, completion_tokens, total_tokens, duration_ms, created_at
     FROM token_audit_logs
     ${whereClause}
     ORDER BY created_at DESC
     LIMIT $${idx}`,
    params
  );

  return res.json({ success: true, logs: rows });
});

router.get('/stats', async (_req, res) => {
  const [tenantsRes, logsRes] = await Promise.all([
    pool.query(`
      SELECT
        COUNT(*)::int AS total_tenants,
        COUNT(*) FILTER (WHERE active)::int AS active_tenants,
        COUNT(DISTINCT company_name)::int AS total_companies,
        COALESCE(SUM(user_tokens), 0)::bigint AS total_monthly_tokens
      FROM tenants
    `),
    pool.query(`
      SELECT
        COUNT(*)::int AS total_queries,
        COALESCE(SUM(total_tokens), 0)::bigint AS audit_total_tokens,
        COALESCE(AVG(duration_ms), 0)::int AS avg_duration_ms
      FROM token_audit_logs
      WHERE created_at >= NOW() - INTERVAL '30 days'
    `),
  ]);

  return res.json({
    success: true,
    stats: {
      ...tenantsRes.rows[0],
      total_monthly_tokens: Number(tenantsRes.rows[0].total_monthly_tokens),
      ...logsRes.rows[0],
      audit_total_tokens: Number(logsRes.rows[0].audit_total_tokens),
    },
  });
});

router.get('/feedback', async (req, res) => {
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
  const rating = String(req.query.rating || '').trim();
  const where = rating === 'up' || rating === 'down' ? 'WHERE rating = $1' : '';
  const params = where ? [rating, limit] : [limit];
  const limitPlaceholder = where ? '$2' : '$1';
  const { rows } = await pool.query(
    `SELECT id, username, company_name, session_id, execution_id, rating,
            user_question, assistant_excerpt, sources_json, comment, created_at
     FROM chat_feedback
     ${where}
     ORDER BY created_at DESC
     LIMIT ${limitPlaceholder}`,
    params
  );
  return res.json({ success: true, feedback: rows });
});

export default router;
