import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateInstallments,
  calculateFlatInstallments,
  calculateMonthlyRateInstallments
} from '../../src/installments.ts';
import {
  addDaysYmd,
  addMonthsExactDayYmd,
  followingHalfMonthEndYmd,
  followingMonthEndYmd,
  getExpectedInstallmentCount,
  getInstallmentScheduledDueOnYmd,
  getInstallmentTotalRatePercent,
  isInstallmentLoan,
  isMonthlyRateFlatInstallmentLoan,
  isSemimonthlyInstallmentLoan
} from '../../src/borrowerLedger.ts';

test('reducing-balance installment preview settles principal and rounds the final row', () => {
  const schedule = calculateInstallments(10_000_000, 1, 12);
  assert.equal(schedule.length, 12);
  assert.equal(schedule[0].payment, 888488);
  assert.equal(schedule[0].interest, 100000);
  assert.ok(schedule[11].interest < schedule[0].interest);
  assert.equal(schedule[11].remainingPrincipal, 0);
  assert.equal(schedule.reduce((total, row) => total + row.principal, 0), 10_000_000);
  assert.deepEqual(calculateInstallments(1000, 0, 3).map(row => row.payment), [333, 333, 334]);
  assert.throws(() => calculateInstallments(1000, -1, 3), RangeError);
});

test('one-time total interest installment schedule splits principal + total interest accurately to the paise', () => {
  // 20000 at 20% = 24000 split across 12 months => 2000.00/mo
  const flat12 = calculateFlatInstallments(2_000_000, 20, 12);
  assert.equal(flat12.length, 12);
  assert.equal(flat12.reduce((s, r) => s + r.principal, 0), 2_000_000);
  assert.equal(flat12.reduce((s, r) => s + r.interest, 0), 400_000);
  assert.equal(flat12.reduce((s, r) => s + r.payment, 0), 2_400_000);
  assert.ok(flat12.every(r => r.payment === 200_000 && r.principal > 0 && r.interest > 0));
  assert.equal(flat12[11].remainingPrincipal, 0);

  // 20000 at 20% = 24000 split across 10 months => exact 2400.00/mo every month
  const flat10 = calculateFlatInstallments(2_000_000, 20, 10);
  assert.ok(flat10.every(r => r.principal === 200_000 && r.interest === 40_000 && r.payment === 240_000));
  assert.equal(flat10[9].remainingPrincipal, 0);

  // Non-divisible 7 months and 0% rounding + extreme tiny principal guards
  const flat7 = calculateFlatInstallments(2_000_000, 20, 7);
  assert.equal(flat7.reduce((s, r) => s + r.principal, 0), 2_000_000);
  assert.equal(flat7.reduce((s, r) => s + r.interest, 0), 400_000);
  assert.equal(flat7.reduce((s, r) => s + r.payment, 0), 2_400_000);
  assert.equal(flat7[6].remainingPrincipal, 0);

  assert.deepEqual(calculateFlatInstallments(1000, 0, 3).map(r => r.payment), [333, 333, 334]);

  const tiny = calculateFlatInstallments(13, 85, 12);
  assert.equal(tiny.reduce((s, r) => s + r.principal, 0), 13);
  assert.equal(tiny.reduce((s, r) => s + r.interest, 0), 11);
  assert.ok(tiny.every(r => r.principal >= 1 && r.interest >= 0));
  assert.equal(tiny[11].remainingPrincipal, 0);

  assert.throws(() => calculateFlatInstallments(1000, -1, 3), RangeError);
  assert.throws(() => calculateFlatInstallments(1000, 101, 3), RangeError);
});

test('monthly-rate installment calculator applies monthlyRate * months and supports monthly and 15-day splits', () => {
  // 4% per month for 10 months = 40% total on 10,000 => 14,000 total
  // Monthly: 10 installments of 1,400.00 (1,000 principal + 400 interest)
  const monthly4x10 = calculateMonthlyRateInstallments(1_000_000, 4, 10, 'monthly');
  assert.equal(monthly4x10.length, 10);
  assert.equal(monthly4x10.reduce((s, r) => s + r.principal, 0), 1_000_000);
  assert.equal(monthly4x10.reduce((s, r) => s + r.interest, 0), 400_000);
  assert.equal(monthly4x10.reduce((s, r) => s + r.payment, 0), 1_400_000);
  assert.ok(monthly4x10.every(r => r.principal === 100_000 && r.interest === 40_000 && r.payment === 140_000));
  assert.equal(monthly4x10[9].remainingPrincipal, 0);

  // Every 15 days: same 14,000 divided by 20 across 10 months = 700.00 twice per month
  const semi4x10 = calculateMonthlyRateInstallments(1_000_000, 4, 10, 'semimonthly');
  assert.equal(semi4x10.length, 20);
  assert.equal(semi4x10.reduce((s, r) => s + r.principal, 0), 1_000_000);
  assert.equal(semi4x10.reduce((s, r) => s + r.interest, 0), 400_000);
  assert.equal(semi4x10.reduce((s, r) => s + r.payment, 0), 1_400_000);
  assert.ok(semi4x10.every(r => r.principal === 50_000 && r.interest === 20_000 && r.payment === 70_000));
  assert.equal(semi4x10[19].remainingPrincipal, 0);

  // 5% per month for 10 months = 50% total; 5% for 12 months = 60% total
  const monthly5x10 = calculateMonthlyRateInstallments(2_000_000, 5, 10, 'monthly');
  assert.equal(monthly5x10.reduce((s, r) => s + r.interest, 0), 1_000_000);
  assert.equal(monthly5x10.reduce((s, r) => s + r.payment, 0), 3_000_000);

  const monthly5x12 = calculateMonthlyRateInstallments(2_000_000, 5, 12, 'monthly');
  assert.equal(monthly5x12.reduce((s, r) => s + r.interest, 0), 1_200_000);
  assert.equal(monthly5x12.reduce((s, r) => s + r.payment, 0), 3_200_000);

  // 5% per month for 24 months = 120% total (> 100% total supported cleanly)
  const semi5x24 = calculateMonthlyRateInstallments(1_000_000, 5, 24, 'semimonthly');
  assert.equal(semi5x24.length, 48);
  assert.equal(semi5x24.reduce((s, r) => s + r.principal, 0), 1_000_000);
  assert.equal(semi5x24.reduce((s, r) => s + r.interest, 0), 1_200_000);
  assert.equal(semi5x24.reduce((s, r) => s + r.payment, 0), 2_200_000);
  assert.equal(semi5x24[47].remainingPrincipal, 0);

  // Non-divisible 7 months x 2 = 14 installments at 3.5%/mo = 24.5% total
  const semiNonDiv = calculateMonthlyRateInstallments(2_000_000, 3.5, 7, 'semimonthly');
  assert.equal(semiNonDiv.length, 14);
  assert.equal(semiNonDiv.reduce((s, r) => s + r.principal, 0), 2_000_000);
  assert.equal(semiNonDiv.reduce((s, r) => s + r.interest, 0), 490_000);
  assert.equal(semiNonDiv[13].remainingPrincipal, 0);

  // Fractional half-up rounding parity (200.50 at 3.25%/mo x 7 mo = 22.75% => 4561 paise interest across 14 rows)
  const semiFrac = calculateMonthlyRateInstallments(20_050, 3.25, 7, 'semimonthly');
  assert.equal(semiFrac.length, 14);
  assert.equal(semiFrac.reduce((s, r) => s + r.principal, 0), 20_050);
  assert.equal(semiFrac.reduce((s, r) => s + r.interest, 0), 4561);
  assert.equal(semiFrac.reduce((s, r) => s + r.payment, 0), 24_611);
  assert.equal(semiFrac[13].remainingPrincipal, 0);

  assert.throws(() => calculateMonthlyRateInstallments(1000, -1, 10, 'monthly'), RangeError);
  assert.throws(() => calculateMonthlyRateInstallments(1000, 101, 10, 'monthly'), RangeError);
});

test('monthly and 15-day due dates always land on month-end or 15th/month-end (never 24th)', () => {
  // Disbursed on 24th Nov 2026:
  // Monthly -> Dec 31, Jan 31, Feb 28, Mar 31...
  let monthlyDue = followingMonthEndYmd('2026-11-24');
  assert.equal(monthlyDue, '2026-12-31');
  monthlyDue = followingMonthEndYmd(monthlyDue);
  assert.equal(monthlyDue, '2027-01-31');
  monthlyDue = followingMonthEndYmd(monthlyDue);
  assert.equal(monthlyDue, '2027-02-28');

  // Every 15 days from 24th Nov 2026 -> Dec 15, Dec 31, Jan 15, Jan 31, Feb 15, Feb 28...
  const semiDatesFrom24 = [];
  let cursor = followingHalfMonthEndYmd('2026-11-24');
  for (let i = 0; i < 6; i++) {
    semiDatesFrom24.push(cursor);
    cursor = followingHalfMonthEndYmd(cursor);
  }
  assert.deepEqual(semiDatesFrom24, [
    '2026-12-15',
    '2026-12-31',
    '2027-01-15',
    '2027-01-31',
    '2027-02-15',
    '2027-02-28'
  ]);

  // Disbursed on 3rd Dec 2026 (<= 15) -> Dec 31, Jan 15, Jan 31, Feb 15...
  const semiDatesFrom3 = [];
  cursor = followingHalfMonthEndYmd('2026-12-03');
  for (let i = 0; i < 4; i++) {
    semiDatesFrom3.push(cursor);
    cursor = followingHalfMonthEndYmd(cursor);
  }
  assert.deepEqual(semiDatesFrom3, [
    '2026-12-31',
    '2027-01-15',
    '2027-01-31',
    '2027-02-15'
  ]);

  // Boundary days 15, 16, 30, and leap year Feb 15
  assert.equal(followingHalfMonthEndYmd('2026-11-15'), '2026-11-30');
  assert.equal(followingHalfMonthEndYmd('2026-11-16'), '2026-12-15');
  assert.equal(followingHalfMonthEndYmd('2026-11-30'), '2026-12-15');
  assert.equal(followingHalfMonthEndYmd('2028-02-15'), '2028-02-29');

  // Metadata helpers for installment_flat_v2
  const v2SemiLoan = {
    terms_code: 'installment_flat_v2',
    monthly_rate: 4,
    installment_months: 10,
    installment_frequency: 'semimonthly'
  };
  assert.equal(isInstallmentLoan(v2SemiLoan), true);
  assert.equal(isMonthlyRateFlatInstallmentLoan(v2SemiLoan), true);
  assert.equal(isSemimonthlyInstallmentLoan(v2SemiLoan), true);
  assert.equal(getInstallmentTotalRatePercent(v2SemiLoan), 40);
  assert.equal(getExpectedInstallmentCount(v2SemiLoan), 20);
});

test('installment_flat_v2 exact-date scheduling: monthly uses same calendar date and semimonthly adds exact 15-day steps', () => {
  // User examples:
  // Disbursed 20 Dec -> next monthly installment is 20 Jan, 20 Feb, 20 Mar
  assert.deepEqual(
    [1, 2, 3].map(n => getInstallmentScheduledDueOnYmd('2026-12-20', n, 'monthly')),
    ['2027-01-20', '2027-02-20', '2027-03-20']
  );

  // Disbursed 21 Dec -> 21 Jan; Disbursed 11 Oct -> 11 Nov, 11 Dec
  assert.equal(getInstallmentScheduledDueOnYmd('2026-12-21', 1, 'monthly'), '2027-01-21');
  assert.deepEqual(
    [1, 2, 3].map(n => getInstallmentScheduledDueOnYmd('2026-10-11', n, 'monthly')),
    ['2026-11-11', '2026-12-11', '2027-01-11']
  );

  // Clamping short months without losing anchor day 31 -> Feb 28 (or Feb 29 leap year) -> Mar 31
  assert.deepEqual(
    [1, 2, 3].map(n => addMonthsExactDayYmd('2026-01-31', n)),
    ['2026-02-28', '2026-03-31', '2026-04-30']
  );
  assert.deepEqual(
    [1, 2].map(n => addMonthsExactDayYmd('2028-01-31', n)),
    ['2028-02-29', '2028-03-31']
  );

  // Every 15 days: exact +15 day steps from Date given (20 Dec -> 4 Jan -> 19 Jan -> 3 Feb -> 18 Feb)
  assert.deepEqual(
    [1, 2, 3, 4].map(n => getInstallmentScheduledDueOnYmd('2026-12-20', n, 'semimonthly')),
    ['2027-01-04', '2027-01-19', '2027-02-03', '2027-02-18']
  );
  assert.deepEqual(
    [1, 2, 3].map(n => addDaysYmd('2026-12-05', n * 15)),
    ['2026-12-20', '2027-01-04', '2027-01-19']
  );

  // Confirm monthly simple interest (monthly_remaining_v1) month-end helper remains unchanged
  assert.equal(followingMonthEndYmd('2026-10-11'), '2026-11-30');
});
