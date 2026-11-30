import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { requireAuth, signToken } from '../middleware/auth.js';
import { calculateNextResetDate, clampCutoffDay } from '../utils/billing.js';
import { clearEphemeralSession } from '../services/agentService.js';

const router = Router();

const loginSchema = z.object({
  username: z.string().trim().min(1, 'Usuario requerido'),
  password: z.string().min(1, 'Contraseña requerida'),
});

function formatTenantProfile(row) {
  const cutoffDay = clampCutoffDay(row.billing_cutoff_day);
  return {
    id: row.id,
    username: row.username,
    role: row.role,
    company_name: row.company_name,
    odoo_url: row.odoo_url,
    odoo_version: row.odoo_version || '18',
    mcp_configured: Boolean(row.mcp_endpoint && row.mcp_endpoint.trim() !== ''),
    shared_pool: Boolean(row.shared_pool),
    billing_cutoff_day: cutoffDay,
    next_reset_date: calculateNextResetDate(cutoffDay),
    last_reset_date: row.last_reset_date || '',
    user_tokens: Number(row.user_tokens || 0),
    prompt_tokens: Number(row.prompt_tokens || 0),
    completion_tokens: Number(row.completion_tokens || 0),
    total_tokens: Number(row.total_tokens || 0),
    token_limit: Number(row.token_limit || 0),
  };
}

router.post('/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      message: 'Usuario y contraseña requeridos',
    });
  }

  const { username, password } = parsed.data;

  try {
    const { rows } = await pool.query(
      'SELECT * FROM tenants WHERE username = $1 LIMIT 1',
      [username]
    );
    const userRow = rows[0];

    if (!userRow) {
      return res.status(401).json({
        success: false,
        message: 'Usuario o contraseña incorrectos',
      });
    }

    const passwordValid = await bcrypt.compare(password, userRow.password_hash);
    if (!passwordValid) {
      return res.status(401).json({
        success: false,
        message: 'Usuario o contraseña incorrectos',
      });
    }

    if (!userRow.active) {
      return res.status(403).json({
        success: false,
        message: 'El usuario se encuentra inactivo. Contacta a Soporte (+57 305 316 2229).',
      });
    }

    const token = signToken(userRow);

    return res.json({
      success: true,
      token,
      ...formatTenantProfile(userRow),
    });
  } catch (err) {
    console.error('[Auth] Login error:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Error interno al verificar credenciales',
    });
  }
});

router.get('/me', requireAuth, (req, res) => {
  return res.json({
    success: true,
    ...formatTenantProfile(req.tenant),
  });
});

router.post('/logout', requireAuth, (req, res) => {
  const sessionId = req.body?.sessionId;
  if (sessionId) {
    clearEphemeralSession(req.tenant.username, String(sessionId));
  }
  return res.json({ success: true });
});

export default router;
