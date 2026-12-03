import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { summarizeDailyCollections } from '../../src/borrowerLedger.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '../..');

test('summarizeDailyCollections groups receipts by paid_on descending with exact paise totals', () => {
  const clients = [
    {
      id: 'c1',
      customer_code: '26VMC001',
      name: 'Vetri',
      phone: '9000000001',
      address: '',
      work: '',
      auth_user_id: null,
      active: true,
      created_at: '2026-11-01T00:00:00Z'
    },
    {
      id: 'c2',
      customer_code: '26VMC002',
      name: 'MOHAMED IMRAN A',
      phone: '9000000002',
      address: '',
      work: '',
      auth_user_id: null,
      active: true,
      created_at: '2026-11-02T00:00:00Z'
    }
  ];

  const loans = [
    {
      id: 'loan-1',
      client_id: 'c1',
      original_principal: 30000,
      monthly_rate: 50,
      disbursed_on: '2026-11-17',
      first_due_on: '2026-12-31',
      next_due_on: '2026-12-31',
      balance: { principal: 0, interest: 0, total: 0 }
    },
    {
      id: 'loan-2',
      client_id: 'c2',
      original_principal: 50000,
      monthly_rate: 5,
      disbursed_on: '2026-11-27',
      first_due_on: '2026-12-31',
      next_due_on: '2026-12-31',
      balance: { principal: 50000, interest: 0, total: 50000 }
    }
  ];

  const payments = [
    {
      id: 'p-1',
      loan_id: 'loan-1',
      amount: 36000.1,
      interest_paid: 12000.03,
      principal_paid: 24000.07,
      paid_on: '2026-11-28',
      method: 'cash',
      reference: '',
      created_at: '2026-11-28T10:00:00Z'
    },
    {
      id: 'p-2',
      loan_id: 'loan-2',
      amount: 4500.2,
      interest_paid: 1500.05,
      principal_paid: 3000.15,
      paid_on: '2026-11-28',
      method: 'upi',
      reference: '',
      created_at: '2026-11-28T12:00:00Z'
    },
    {
      id: 'p-3',
      loan_id: 'loan-1',
      amount: 4500,
      interest_paid: 1500,
      principal_paid: 3000,
      paid_on: '2026-11-26',
      method: 'cash',
      reference: '',
      created_at: '2026-11-26T09:00:00Z'
    }
  ];

  const days = summarizeDailyCollections(payments, loans, clients);
  assert.equal(days.length, 2);

  assert.equal(days[0].paidOn, '2026-11-28');
  assert.equal(days[0].paymentCount, 2);
  assert.equal(days[0].totalAmountPaise, 4050030);
  assert.equal(days[0].interestPaidPaise, 1350008);
  assert.equal(days[0].principalPaidPaise, 2700022);
  assert.deepEqual(days[0].clientNames, ['MOHAMED IMRAN A', 'Vetri']);
  assert.equal(days[0].clientBreakdowns.length, 2);
  assert.equal(days[0].clientBreakdowns[0].clientName, 'Vetri');
  assert.equal(days[0].clientBreakdowns[0].paymentCount, 1);
  assert.equal(days[0].clientBreakdowns[0].totalAmountPaise, 3600010);
  assert.equal(days[0].clientBreakdowns[1].clientName, 'MOHAMED IMRAN A');
  assert.equal(days[0].clientBreakdowns[1].totalAmountPaise, 450020);
  assert.equal(days[0].payments[0].id, 'p-2');
  assert.equal(days[0].payments[1].id, 'p-1');

  assert.equal(days[1].paidOn, '2026-11-26');
  assert.equal(days[1].paymentCount, 1);
  assert.equal(days[1].totalAmountPaise, 450000);
  assert.equal(days[1].clientBreakdowns[0].clientName, 'Vetri');
});

test('App.tsx renders Collections by date summary, inline day breakdown, and filters Payments ledger per date', () => {
  const appCode = readFileSync(resolve(root, 'src/App.tsx'), 'utf8');
  assert.match(appCode, /summarizeDailyCollections\(/);
  assert.match(appCode, /Collections by date/);
  assert.match(appCode, /selected-date-row/);
  assert.match(appCode, /date-breakdown-row/);
  assert.match(appCode, /date-client-summary-chip/);
  assert.match(appCode, /Showing ▾/);
  assert.match(appCode, /Show all dates/);
  assert.doesNotMatch(appCode, /var\(--navy\)/);
  assert.doesNotMatch(appCode, /var\(--teal-dark\)/);
  assert.doesNotMatch(appCode, /var\(--muted\)/);
  assert.match(appCode, /setPaymentLoan\(e\.target\.value\);\s*setPaymentAmount\(''\)/);
  assert.match(appCode, /p_date:\s*data\.business_date \|\| businessDate\(\)/);
});
