import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  calculateFlatInstallments,
  calculateInstallments,
  calculateMonthlyRateInstallments,
  percentOfPaise
} from '../../src/installments.ts';
import {
  allocateLoanInstallments,
  allocateLoanInterestCharges,
  estimateMonthlyInterestPaise,
  followingHalfMonthEndYmd,
  followingMonthEndYmd,
  fromPaise,
  getExpectedInstallmentCount,
  getInstallmentReceipts,
  getInstallmentTotalRatePercent,
  isLoanClosed,
  previewInstallmentPaymentAllocation,
  summarizeBorrowerHome,
  sumMoney,
  toPaise
} from '../../src/borrowerLedger.ts';

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function allDatesInYear(year) {
  const out = [];
  for (let m = 1; m <= 12; m++) {
    const dim = daysInMonth(year, m);
    for (let d = 1; d <= dim; d++) {
      out.push(`${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
    }
  }
  return out;
}

test('toPaise, fromPaise, sumMoney, and percentOfPaise avoid IEEE-754 rounding drift', () => {
  assert.equal(toPaise(1.005), 101);
  assert.equal(toPaise('1.005'), 101);
  assert.equal(toPaise(-1.005), -101);
  assert.equal(toPaise(0.1 + 0.2), 30);
  assert.equal(toPaise(' 1234.56 '), 123456);
  assert.equal(toPaise(null), 0);
  assert.equal(toPaise(undefined), 0);
  assert.equal(toPaise(''), 0);

  assert.equal(sumMoney([0.1, 0.2]), 0.3);
  assert.equal(sumMoney([1000.1, -333.33]), 666.77);
  assert.equal(sumMoney(['19.99', '0.01', 0.1, 0.2]), 20.3);

  const midpointCases = [
    [6.25, 4.56, 29],
    [7.5, 4.6, 35],
    [12.5, 2.28, 29],
    [12.5, 2.76, 35],
    [15, 2.3, 35],
    [15, 4.1, 62],
    [17.5, 4.6, 81],
    [1250.5, 2.28, 2851]
  ];
  for (const [principal, rate, expectedPaise] of midpointCases) {
    assert.equal(
      percentOfPaise(toPaise(principal), rate),
      expectedPaise,
      `${principal} @ ${rate}%`
    );
    assert.equal(
      estimateMonthlyInterestPaise({
        balance: { principal, interest: 0, total: principal },
        monthly_rate: rate
      }),
      expectedPaise
    );
  }
});

test('reducing-balance EMI matches SQL half-up interest rounding and closes principal cleanly', () => {
  const rows = calculateInstallments(toPaise(6.25), 4.56, 6);
  assert.equal(rows.length, 6);
  assert.deepEqual(rows[0], {
    number: 1,
    principal: 92,
    interest: 29,
    payment: 121,
    remainingPrincipal: 533
  });
  assert.equal(rows.reduce((s, r) => s + r.principal, 0), 625);
  assert.equal(rows[rows.length - 1].remainingPrincipal, 0);

  for (const [p, rate, m] of [
    [10000, 3, 12],
    [10000, 0, 10],
    [50000, 2.5, 24],
    [1234.56, 3.33, 7],
    [0.25, 4.56, 3],
    [100000000, 2, 12]
  ]) {
    const pPaise = toPaise(p);
    const sched = calculateInstallments(pPaise, rate, m);
    assert.equal(sched.length, m);
    assert.equal(sched.reduce((s, r) => s + r.principal, 0), pPaise);
    assert.equal(sched[sched.length - 1].remainingPrincipal, 0);
    for (const row of sched) {
      assert.equal(row.payment, row.principal + row.interest);
      assert.ok(row.principal >= 1);
      assert.ok(row.interest >= 0);
    }
  }
});

test('flat_v1 and flat_v2 (monthly & every 15 days) preserve exact paise totals across edge cases', () => {
  const cases = [
    [10000, 4, 10, 'monthly', 400000],
    [10000, 4, 10, 'semimonthly', 400000],
    [10000, 5, 10, 'monthly', 500000],
    [10000, 5, 12, 'monthly', 600000],
    [10000, 5, 24, 'semimonthly', 1200000],
    [10000, 0, 6, 'semimonthly', 0],
    [0.2, 50, 10, 'semimonthly', 100],
    [200.5, 3.25, 7, 'semimonthly', 4561],
    [100000000, 100, 12, 'semimonthly', 120000000000]
  ];
  for (const [p, monthlyRate, months, freq, expectedTotalInterestPaise] of cases) {
    const pPaise = toPaise(p);
    const expectedRows = freq === 'semimonthly' ? months * 2 : months;
    const rows = calculateMonthlyRateInstallments(pPaise, monthlyRate, months, freq);
    assert.equal(rows.length, expectedRows);
    assert.equal(rows.reduce((s, r) => s + r.principal, 0), pPaise);
    assert.equal(rows.reduce((s, r) => s + r.interest, 0), expectedTotalInterestPaise);
    assert.equal(rows[rows.length - 1].remainingPrincipal, 0);
    for (const r of rows) {
      assert.equal(r.payment, r.principal + r.interest);
      assert.ok(r.principal >= 1);
    }
  }

  const flatV1 = calculateFlatInstallments(toPaise(1234.56), 33.33, 7);
  assert.equal(flatV1.length, 7);
  assert.equal(flatV1.reduce((s, r) => s + r.principal, 0), 123456);
  assert.equal(flatV1.reduce((s, r) => s + r.interest, 0), 41148);
  assert.equal(flatV1[6].remainingPrincipal, 0);
});

test('followingMonthEndYmd and followingHalfMonthEndYmd satisfy calendar rules for every day of 2026 & leap year 2028', () => {
  for (const year of [2026, 2028]) {
    for (const ymd of allDatesInYear(year)) {
      const [y, m, d] = ymd.split('-').map(Number);

      // Monthly: always last day of the strictly following month
      const nextMonth = m === 12 ? 1 : m + 1;
      const nextYear = m === 12 ? y + 1 : y;
      const expectedMonthEnd = `${nextYear}-${String(nextMonth).padStart(2, '0')}-${String(daysInMonth(nextYear, nextMonth)).padStart(2, '0')}`;
      assert.equal(followingMonthEndYmd(ymd), expectedMonthEnd, `fme(${ymd})`);

      // Semimonthly: 1..15 -> same month end, 16..end -> 15th of next month
      const expectedHalfEnd = d <= 15
        ? `${y}-${String(m).padStart(2, '0')}-${String(daysInMonth(y, m)).padStart(2, '0')}`
        : `${nextYear}-${String(nextMonth).padStart(2, '0')}-15`;
      assert.equal(followingHalfMonthEndYmd(ymd), expectedHalfEnd, `fhme(${ymd})`);
    }
  }
  assert.equal(followingHalfMonthEndYmd('1900-02-15'), '1900-02-28');
  assert.equal(followingHalfMonthEndYmd('2000-02-15'), '2000-02-29');
});

test('repayment waterfall and borrower summary match exact paise accounting across all modes', () => {
  const loan = {
    id: 'loan-semi',
    client_id: 'c1',
    original_principal: 10000,
    monthly_rate: 4,
    disbursed_on: '2026-04-24',
    first_due_on: '2026-05-15',
    next_due_on: '2026-05-15',
    terms_code: 'installment_flat_v2',
    installment_months: 10,
    installment_frequency: 'semimonthly',
    balance: { principal: 10000, interest: 4000, total: 14000, max_payment: 14000 }
  };
  assert.equal(getInstallmentTotalRatePercent(loan), 40);
  assert.equal(getExpectedInstallmentCount(loan), 20);

  let cursor = loan.disbursed_on;
  const rows = calculateMonthlyRateInstallments(1000000, 4, 10, 'semimonthly').map(r => {
    cursor = followingHalfMonthEndYmd(cursor);
    return {
      id: `i-${r.number}`,
      loan_id: loan.id,
      installment_number: r.number,
      due_on: cursor,
      principal_due: fromPaise(r.principal),
      interest_due: fromPaise(r.interest),
      total_due: fromPaise(r.payment),
      remaining_principal: fromPaise(r.remainingPrincipal),
      principal_paid: 0,
      interest_paid: 0,
      paid_on: null
    };
  });

  // Step 1: 150 clears part of #1 interest (200)
  const p1 = previewInstallmentPaymentAllocation(rows, 150);
  assert.equal(p1.interestPaise, 15000);
  assert.equal(p1.principalPaise, 0);

  // Step 2: 850 clears remaining #1 interest (50) + #1 principal (500) + #2 interest (200) + part #2 principal (100)
  rows[0].interest_paid = 150;
  const p2 = previewInstallmentPaymentAllocation(rows, 850);
  assert.equal(p2.interestPaise, 25000);
  assert.equal(p2.principalPaise, 60000);
  assert.equal(p2.interestPaise + p2.principalPaise, 85000);

  // Apply payments and verify allocateLoanInstallments on 2026-05-20 (#1 overdue)
  rows[0].interest_paid = 200;
  rows[0].principal_paid = 500;
  rows[1].interest_paid = 200;
  rows[1].principal_paid = 100;
  const ledger = allocateLoanInstallments(loan, rows, '2026-05-20');
  assert.equal(ledger.remainingCount, 19);
  assert.equal(ledger.nextInstallment.installment.installment_number, 2);
  assert.equal(ledger.nextInstallment.unpaidTotalPaise, 40000);
  assert.equal(ledger.currentMonthStatus.unpaidPaise, 40000);

  // Simple loan overdue charge + home summary
  const simpleLoan = {
    id: 'loan-simple',
    client_id: 'c1',
    original_principal: 6.25,
    monthly_rate: 4.56,
    disbursed_on: '2026-04-10',
    first_due_on: '2026-05-31',
    next_due_on: '2026-06-30',
    terms_code: 'monthly_remaining_v1',
    balance: { principal: 6.25, interest: 0.29, total: 6.54 }
  };
  const charges = [
    { id: 'ch1', loan_id: 'loan-simple', due_on: '2026-05-31', principal_basis: 6.25, rate: 4.56, amount: 0.29 }
  ];
  const home = summarizeBorrowerHome(
    [loan, simpleLoan],
    charges,
    [],
    '2026-06-15',
    rows
  );
  assert.equal(home.remainingPrincipal, 10006.25);
  // Upcoming estimate includes simpleLoan next month estimate (0.29) + semimonthly row #3 next interest (200)
  assert.equal(home.upcomingInterestEstimate, 200.29);

  // Over-payment receipt allocation
  const simpleChargeAlloc = allocateLoanInterestCharges(simpleLoan, charges, [
    { id: 'pay1', loan_id: 'loan-simple', amount: 0.29, principal_paid: 0, interest_paid: 0.29, paid_on: '2026-05-31', mode: 'cash' }
  ], '2026-06-15');
  assert.equal(simpleChargeAlloc.totalUnpaidPaise, 0);
  assert.equal(isLoanClosed({ balance: { principal: 0, interest: 0, total: 0, max_payment: 0 } }), true);
  assert.equal(getInstallmentReceipts(rows, [], [], []).length, 0);
});

test('App.tsx and docxArchive.ts route sums and estimates through exact paise helpers', () => {
  const appSource = readFileSync(new URL('../../src/App.tsx', import.meta.url), 'utf8');
  const docxSource = readFileSync(new URL('../../src/docxArchive.ts', import.meta.url), 'utf8');

  assert.match(appSource, /estimateMonthlyInterestPaise/);
  assert.match(appSource, /sumMoney/);
  assert.doesNotMatch(appSource, /\(Number\(l\.balance\.principal\)\s*\*\s*Number\(l\.monthly_rate\)\)\s*\/\s*100/);
  assert.match(docxSource, /sumMoney/);
  assert.doesNotMatch(docxSource, /Number\(inst\.total_due\)\s*-\s*Number\(inst\.principal_paid\)/);
});
