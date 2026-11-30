import { pool } from '../db/pool.js';

/**
 * Records token usage atomically in PostgreSQL:
 * 1. Inserts audit log (ONLY the user question + numeric stats, NEVER AI response).
 * 2. Increments user_tokens, prompt_tokens, completion_tokens, total_tokens for the user.
 * 3. If shared_pool is enabled, synchronizes company-wide pool counters across all users
 *    of the same company_name with shared_pool = TRUE.
 */
export async function recordTokenUsage({
  tenant,
  auditCompanyName,
  sessionId,
  executionId,
  userMessage,
  llmModel,
  llmIterations,
  toolCallsCount,
  promptTokens,
  completionTokens,
  totalTokens,
  durationMs,
}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query(
      `INSERT INTO token_audit_logs (
        username, company_name, session_id, execution_id, user_message,
        llm_model, llm_iterations, tool_calls_count,
        prompt_tokens, completion_tokens, total_tokens, duration_ms
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        tenant.username,
        auditCompanyName || tenant.company_name,
        sessionId,
        executionId,
        String(userMessage || '').slice(0, 500),
        llmModel,
        llmIterations,
        toolCallsCount,
        promptTokens,
        completionTokens,
        totalTokens,
        durationMs,
      ]
    );

    // Atomic increment on the acting user
    const updateRes = await client.query(
      `UPDATE tenants
       SET user_tokens = user_tokens + $1,
           prompt_tokens = prompt_tokens + $2,
           completion_tokens = completion_tokens + $3,
           total_tokens = total_tokens + $1,
           updated_at = NOW()
       WHERE id = $4
       RETURNING user_tokens, prompt_tokens, completion_tokens, total_tokens, shared_pool, company_name, token_limit`,
      [totalTokens, promptTokens, completionTokens, tenant.id]
    );

    const updated = updateRes.rows[0];

    // Sync shared company pool atomically for all peers in the same company
    if (updated.shared_pool) {
      await client.query(
        `UPDATE tenants
         SET prompt_tokens = $1,
             completion_tokens = $2,
             total_tokens = $3,
             updated_at = NOW()
         WHERE company_name = $4 AND shared_pool = TRUE AND id <> $5`,
        [
          updated.prompt_tokens,
          updated.completion_tokens,
          updated.total_tokens,
          updated.company_name,
          tenant.id,
        ]
      );
    }

    await client.query('COMMIT');

    return {
      turn_prompt_tokens: promptTokens,
      turn_completion_tokens: completionTokens,
      turn_total_tokens: totalTokens,
      llm_iterations: llmIterations,
      tool_calls_count: toolCallsCount,
      user_individual_tokens: Number(updated.user_tokens),
      user_prompt_tokens: Number(updated.prompt_tokens),
      user_completion_tokens: Number(updated.completion_tokens),
      user_total_tokens: Number(updated.total_tokens),
      token_limit: Number(updated.token_limit),
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
