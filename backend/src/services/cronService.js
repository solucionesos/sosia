import cron from 'node-cron';
import { pool } from '../db/pool.js';
import { config } from '../config.js';
import { shouldResetQuotaToday, toIsoDate } from '../utils/billing.js';

/**
 * Checks all tenants and resets monthly token counters for those whose billing_cutoff_day
 * matches today (and have not already been reset today).
 */
export async function runMonthlyQuotaResetCheck(now = new Date()) {
  const todayIso = toIsoDate(now);
  const { rows } = await pool.query(
    'SELECT id, username, company_name, billing_cutoff_day, last_reset_date FROM tenants'
  );

  let resetCount = 0;
  for (const row of rows) {
    if (shouldResetQuotaToday(row.billing_cutoff_day, row.last_reset_date, now)) {
      await pool.query(
        `UPDATE tenants
         SET user_tokens = 0,
             prompt_tokens = 0,
             completion_tokens = 0,
             total_tokens = 0,
             last_reset_date = $1,
             updated_at = NOW()
         WHERE id = $2`,
        [todayIso, row.id]
      );
      resetCount += 1;
      console.log(
        `[BillingCron] Reset quota for "${row.username}" (${row.company_name}), cutoff day ${row.billing_cutoff_day}`
      );
    }
  }

  return resetCount;
}

export function startBillingResetCron() {
  const task = cron.schedule(
    config.billingResetCron,
    async () => {
      try {
        const count = await runMonthlyQuotaResetCheck();
        if (count > 0) {
          console.log(`[BillingCron] Completed monthly reset for ${count} tenant(s).`);
        }
      } catch (err) {
        console.error('[BillingCron] Error during monthly quota reset:', err.message);
      }
    },
    { timezone: config.timezone }
  );

  console.log(
    `[BillingCron] Scheduled monthly token cutoff check (${config.billingResetCron} ${config.timezone})`
  );
  return task;
}
