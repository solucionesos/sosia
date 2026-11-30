/**
 * Billing cycle & quota utilities replicated and improved from n8n workflow wjAulUJZeyF0Mv2h.
 */

export function clampCutoffDay(cutoffDay) {
  const num = Number(cutoffDay || 1);
  if (!Number.isFinite(num)) return 1;
  return Math.min(31, Math.max(1, Math.floor(num)));
}

/**
 * Calculates next billing reset date in YYYY-MM-DD format.
 */
export function calculateNextResetDate(cutoffDayInput, now = new Date()) {
  const cutoffDay = clampCutoffDay(cutoffDayInput);
  let year = now.getFullYear();
  let month = now.getMonth(); // 0-indexed

  if (now.getDate() >= cutoffDay) {
    month += 1;
    if (month > 11) {
      month = 0;
      year += 1;
    }
  }

  const maxDayInTargetMonth = new Date(year, month + 1, 0).getDate();
  const actualResetDay = Math.min(cutoffDay, maxDayInTargetMonth);
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(actualResetDay).padStart(2, '0')}`;
}

/**
 * Returns YYYY-MM-DD for the given Date.
 */
export function toIsoDate(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Determines whether a tenant should have its monthly token quota reset today.
 * Handles months shorter than cutoffDay (e.g., cutoff 31 resets on Feb 28/29 or Apr 30).
 */
export function shouldResetQuotaToday(cutoffDayInput, lastResetDate, now = new Date()) {
  const cutoffDay = clampCutoffDay(cutoffDayInput);
  const todayDay = now.getDate();
  const lastDayOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const todayIso = toIsoDate(now);

  const isCutoffToday =
    cutoffDay === todayDay || (todayDay === lastDayOfMonth && cutoffDay > lastDayOfMonth);

  return isCutoffToday && String(lastResetDate || '') !== todayIso;
}

/**
 * Checks whether a user has exceeded their monthly token quota.
 * token_limit === 0 means unlimited plan.
 */
export function isQuotaExceeded(totalTokens, tokenLimit) {
  const limit = Number(tokenLimit || 0);
  if (limit <= 0) return false;
  return Number(totalTokens || 0) >= limit;
}
