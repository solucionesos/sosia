import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateNextResetDate,
  clampCutoffDay,
  isQuotaExceeded,
  shouldResetQuotaToday,
} from '../src/utils/billing.js';

describe('Billing & Quota utilities', () => {
  it('clamps cutoff day between 1 and 31', () => {
    assert.equal(clampCutoffDay(0), 1);
    assert.equal(clampCutoffDay(-5), 1);
    assert.equal(clampCutoffDay(45), 31);
    assert.equal(clampCutoffDay(15), 15);
  });

  it('calculates next reset date in current month if before cutoff', () => {
    const now = new Date(2026, 2, 10); // 2026-03-10
    assert.equal(calculateNextResetDate(15, now), '2026-03-15');
  });

  it('calculates next reset date in next month if on or after cutoff', () => {
    const now = new Date(2026, 0, 31); // 2026-01-31
    assert.equal(calculateNextResetDate(31, now), '2026-02-28');
  });

  it('handles short months on billing cutoff day', () => {
    const feb28 = new Date(2026, 1, 28); // 2026-02-28 (non-leap year)
    assert.equal(shouldResetQuotaToday(31, '', feb28), true);
    assert.equal(shouldResetQuotaToday(31, '2026-02-28', feb28), false);
    assert.equal(shouldResetQuotaToday(15, '', feb28), false);
  });

  it('treats token_limit = 0 as unlimited', () => {
    assert.equal(isQuotaExceeded(99999999, 0), false);
    assert.equal(isQuotaExceeded(500000, 1000000), false);
    assert.equal(isQuotaExceeded(1000000, 1000000), true);
  });
});
