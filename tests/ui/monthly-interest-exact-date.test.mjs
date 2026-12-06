import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  addDaysYmd,
  addMonthsExactDayYmd,
  followingMonthEndYmd,
  getInstallmentScheduledDueOnYmd,
  getMonthlyInterestScheduledDueOnYmd,
  summarizeBorrowerHome
} from '../../src/borrowerLedger.ts';

test('monthly simple interest schedules exact calendar dates anchored to Date given (Dec 4 -> Jan 4 -> Feb 4)', () => {
  assert.deepEqual(
    [1, 2, 3, 4].map(n => getMonthlyInterestScheduledDueOnYmd('2026-12-04', n)),
    ['2027-01-04', '2027-02-04', '2027-03-04', '2027-04-04']
  );

  // Days 29..31 clamp in shorter months and restore the anchor day on later 30/31-day months
  assert.deepEqual(
    [1, 2, 3, 4].map(n => getMonthlyInterestScheduledDueOnYmd('2026-01-31', n)),
    ['2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31']
  );
  assert.deepEqual(
    [1, 2, 3].map(n => getMonthlyInterestScheduledDueOnYmd('2028-01-31', n)),
    ['2028-02-29', '2028-03-31', '2028-04-30']
  );
  assert.equal(getMonthlyInterestScheduledDueOnYmd('2026-12-04', 0), '');
  assert.equal(followingMonthEndYmd('2026-12-04'), '2027-01-31');
});

test('App.tsx renders Monthly Simple Interest Schedule Preview and updated exact-date confirmation text', () => {
  const appCode = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
  const previewMatches = appCode.match(/Monthly Simple Interest Schedule Preview/g) || [];
  assert.equal(previewMatches.length, 1, 'Monthly schedule preview must appear exactly once');
  assert.match(appCode, /getMonthlyInterestScheduledDueOnYmd\(loanDateDraft,\s*n\)/);
  assert.match(
    appCode,
    /first interest due on the same date next month from Date given/
  );
  assert.doesNotMatch(
    appCode,
    /first interest due at the next month.?s end/,
    'Legacy month-end checkbox wording must be replaced'
  );
});

test('SQL migration schedules new monthly_remaining_v1 loans from p_date + 1 month while preserving legacy month-end schedules', () => {
  const sql = fs.readFileSync(
    path.resolve('supabase/migrations/20261206100000_monthly_interest_exact_date.sql'),
    'utf8'
  );
  assert.match(sql, /create or replace function finance_private\.next_monthly_due_on\(/);
  assert.match(sql, /due := \(p_date \+ make_interval\(months => 1\)\)::date;/);
  assert.match(sql, /p_first_due_on = \(p_disbursed_on \+ make_interval\(months => 1\)\)::date/);
  assert.match(sql, /l\.next_due_on := finance_private\.next_monthly_due_on\(l\.disbursed_on, l\.first_due_on, l\.next_due_on\);/);
  assert.match(sql, /grant execute on function public\.finance_create_loan\(uuid, numeric, numeric, date, boolean\) to authenticated;/);
});

test('summarizeBorrowerHome preserves exact next_due_on when showing pre-posting monthly estimate', () => {
  const summary = summarizeBorrowerHome(
    [
      {
        id: 'loan-dec-4',
        client_id: 'client-1',
        original_principal: 50000,
        monthly_rate: 3,
        disbursed_on: '2026-12-04',
        first_due_on: '2027-01-04',
        next_due_on: '2027-01-04',
        terms_code: 'monthly_remaining_v1',
        created_at: '2026-12-04T06:00:00Z',
        balance: {principal: 50000, interest: 0, total: 50000}
      }
    ],
    [],
    [],
    '2026-12-06'
  );

  assert.equal(summary.statusKind, 'cleared_upcoming');
  assert.equal(summary.earliestNextDueOn, '2027-01-04');
  assert.equal(summary.upcomingInterestEstimate, 1500);
});

test('exhaustive calendar audit: every day of 2026 and leap year 2028 assigns exact dates for monthly interest, monthly installments, and 15-day installments', () => {
  const daysInMonth = (year, month1) => new Date(Date.UTC(year, month1, 0)).getUTCDate();

  for (const startYear of [2026, 2028]) {
    for (let startMonth = 1; startMonth <= 12; startMonth++) {
      const maxDay = daysInMonth(startYear, startMonth);
      for (let startDay = 1; startDay <= maxDay; startDay++) {
        const startYmd = `${startYear}-${String(startMonth).padStart(2, '0')}-${String(startDay).padStart(2, '0')}`;
        const startDateUtc = Date.UTC(startYear, startMonth - 1, startDay);

        // 1) Monthly interest & Monthly installments: 1..15 months match (year, month + k, min(day, lastDayOfMonth))
        for (let k = 1; k <= 15; k++) {
          const totalMonths0 = startYear * 12 + (startMonth - 1) + k;
          const expectedYear = Math.floor(totalMonths0 / 12);
          const expectedMonth1 = (totalMonths0 % 12) + 1;
          const expectedDay = Math.min(startDay, daysInMonth(expectedYear, expectedMonth1));
          const expectedMonthlyYmd = `${expectedYear}-${String(expectedMonth1).padStart(2, '0')}-${String(expectedDay).padStart(2, '0')}`;

          assert.equal(
            getMonthlyInterestScheduledDueOnYmd(startYmd, k),
            expectedMonthlyYmd,
            `monthly interest (${startYmd}, +${k}m)`
          );
          assert.equal(
            getInstallmentScheduledDueOnYmd(startYmd, k, 'monthly'),
            expectedMonthlyYmd,
            `monthly installment (${startYmd}, +${k}m)`
          );
          assert.equal(
            addMonthsExactDayYmd(startYmd, k),
            expectedMonthlyYmd,
            `addMonthsExactDayYmd (${startYmd}, +${k}m)`
          );
        }

        // 2) Every 15 days (semimonthly installments): 1..12 periods match exact UTC + 15*k days
        for (let k = 1; k <= 12; k++) {
          const expectedSemiDate = new Date(startDateUtc + k * 15 * 86400000);
          const expectedSemiYmd = expectedSemiDate.toISOString().slice(0, 10);
          assert.equal(
            getInstallmentScheduledDueOnYmd(startYmd, k, 'semimonthly'),
            expectedSemiYmd,
            `15-day installment (${startYmd}, +${k * 15}d)`
          );
          assert.equal(
            addDaysYmd(startYmd, k * 15),
            expectedSemiYmd,
            `addDaysYmd (${startYmd}, +${k * 15}d)`
          );
        }
      }
    }
  }
});
