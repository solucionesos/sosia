import pg from 'pg';
import bcrypt from 'bcryptjs';
import { config } from '../config.js';

const { Pool } = pg;

export const pool = new Pool({
  connectionString: config.databaseUrl,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

pool.on('error', (err) => {
  console.error('[DB] Unexpected PostgreSQL pool error:', err.message);
});

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS tenants (
  id SERIAL PRIMARY KEY,
  username VARCHAR(120) UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role VARCHAR(20) NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  company_name VARCHAR(255) NOT NULL,
  odoo_url TEXT NOT NULL DEFAULT '',
  odoo_version VARCHAR(20) NOT NULL DEFAULT '18',
  mcp_endpoint TEXT NOT NULL DEFAULT '',
  mcp_token TEXT NOT NULL DEFAULT '',
  llm_model VARCHAR(120) NOT NULL DEFAULT '',
  llm_base_url TEXT NOT NULL DEFAULT '',
  custom_prompt TEXT NOT NULL DEFAULT '',
  custom_instructions TEXT NOT NULL DEFAULT '',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  shared_pool BOOLEAN NOT NULL DEFAULT TRUE,
  billing_cutoff_day INTEGER NOT NULL DEFAULT 1 CHECK (billing_cutoff_day BETWEEN 1 AND 31),
  last_reset_date VARCHAR(20) NOT NULL DEFAULT '',
  token_limit BIGINT NOT NULL DEFAULT 0,
  user_tokens BIGINT NOT NULL DEFAULT 0,
  prompt_tokens BIGINT NOT NULL DEFAULT 0,
  completion_tokens BIGINT NOT NULL DEFAULT 0,
  total_tokens BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tenants_company_name ON tenants (company_name);
CREATE INDEX IF NOT EXISTS idx_tenants_active ON tenants (active);

CREATE TABLE IF NOT EXISTS token_audit_logs (
  id BIGSERIAL PRIMARY KEY,
  username VARCHAR(120) NOT NULL,
  company_name VARCHAR(255) NOT NULL,
  session_id VARCHAR(120) NOT NULL,
  execution_id VARCHAR(120) NOT NULL,
  user_message VARCHAR(500) NOT NULL DEFAULT '',
  llm_model VARCHAR(120) NOT NULL DEFAULT '',
  llm_iterations INTEGER NOT NULL DEFAULT 1,
  tool_calls_count INTEGER NOT NULL DEFAULT 0,
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_username_created ON token_audit_logs (username, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_company_created ON token_audit_logs (company_name, created_at DESC);

CREATE TABLE IF NOT EXISTS chat_feedback (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER REFERENCES tenants(id) ON DELETE SET NULL,
  username VARCHAR(120) NOT NULL,
  company_name VARCHAR(255) NOT NULL DEFAULT '',
  session_id VARCHAR(120) NOT NULL DEFAULT '',
  execution_id VARCHAR(120) NOT NULL DEFAULT '',
  rating VARCHAR(10) NOT NULL CHECK (rating IN ('up', 'down')),
  user_question TEXT NOT NULL DEFAULT '',
  assistant_excerpt TEXT NOT NULL DEFAULT '',
  sources_json TEXT NOT NULL DEFAULT '[]',
  comment TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_feedback_created ON chat_feedback (created_at DESC);
`;

export async function initDatabase() {
  const maxRetries = 10;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      await pool.query('SELECT 1');
      break;
    } catch (err) {
      if (attempt === maxRetries) throw err;
      console.log(`[DB] Waiting for PostgreSQL (${attempt}/${maxRetries})...`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }

  await pool.query(SCHEMA_SQL);

  // Seed default admin if no users exist yet
  const { rows } = await pool.query('SELECT COUNT(*)::int AS cnt FROM tenants');
  if (rows[0].cnt === 0) {
    const hash = await bcrypt.hash(config.seedAdminPassword, 12);
    await pool.query(
      `INSERT INTO tenants (
        username, password_hash, role, company_name, odoo_url, odoo_version,
        mcp_endpoint, active, shared_pool, billing_cutoff_day, token_limit
      ) VALUES ($1, $2, 'admin', $3, $4, $5, $6, TRUE, TRUE, 1, 0)`,
      [
        config.seedAdminUsername,
        hash,
        config.seedAdminCompany,
        config.seedAdminOdooUrl,
        config.seedAdminOdooVersion,
        config.seedAdminMcpEndpoint,
      ]
    );
    console.log(`[DB] Seeded initial admin user: "${config.seedAdminUsername}"`);
  }
}
