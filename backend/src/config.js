import 'dotenv/config';

export const config = {
  port: parseInt(process.env.PORT || '3001', 10),
  nodeEnv: process.env.NODE_ENV || 'development',
  databaseUrl: process.env.DATABASE_URL || 'postgres://sosia:sosia_secret@localhost:5432/sosia',
  jwtSecret: process.env.JWT_SECRET || 'sosia-change-me-in-production-min-32-chars',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '12h',
  corsOrigin: process.env.CORS_ORIGIN || '*',

  // LLM Provider (OpenAI, LM Studio, Ollama, OpenRouter, etc.)
  llmApiKey: process.env.LLM_API_KEY || process.env.OPENAI_API_KEY || '',
  llmBaseUrl: process.env.LLM_BASE_URL || 'https://api.openai.com/v1',
  llmDefaultModel: process.env.LLM_DEFAULT_MODEL || 'gpt-4.1-mini',
  llmMaxIterations: parseInt(process.env.LLM_MAX_ITERATIONS || '40', 10),
  llmMemoryWindow: parseInt(process.env.LLM_MEMORY_WINDOW || '16', 10),
  llmSessionTtlMs: parseInt(process.env.LLM_SESSION_TTL_MS || String(2 * 60 * 60 * 1000), 10),

  // Voice dictation / Audio transcription
  audioTranscribeModel: process.env.AUDIO_TRANSCRIBE_MODEL || 'gpt-4o-mini-transcribe',
  audioTokensPerSecond: parseInt(process.env.AUDIO_TOKENS_PER_SECOND || '250', 10),
  audioMaxSeconds: parseInt(process.env.AUDIO_MAX_SECONDS || '60', 10),

  // MCP defaults
  mcpTimeoutMs: parseInt(process.env.MCP_TIMEOUT_MS || '60000', 10),
  defaultMcpBearerToken: process.env.DEFAULT_MCP_BEARER_TOKEN || '',

  // Billing cron
  billingResetCron: process.env.BILLING_RESET_CRON || '5 0 * * *',
  timezone: process.env.TZ || 'America/Bogota',

  // White-label brand configuration
  brandName: process.env.BRAND_NAME || 'Soluciones Open Source',
  brandSupportWhatsapp: process.env.BRAND_SUPPORT_WHATSAPP || '+57 305 316 2229',

  // Initial admin bootstrap (created only if users table is empty)
  seedAdminUsername: process.env.SEED_ADMIN_USERNAME || 'admin',
  seedAdminPassword: process.env.SEED_ADMIN_PASSWORD || 'SosiaAdmin2026!',
  seedAdminCompany: process.env.SEED_ADMIN_COMPANY || 'Soluciones Open Source',
  seedAdminOdooUrl: process.env.SEED_ADMIN_ODOO_URL || 'https://odoo.solucionesos.com',
  seedAdminOdooVersion: process.env.SEED_ADMIN_ODOO_VERSION || '18',
  seedAdminMcpEndpoint: process.env.SEED_ADMIN_MCP_ENDPOINT || '',
};
