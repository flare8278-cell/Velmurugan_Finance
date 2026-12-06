import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getPaymentClientOptions,
  getPaymentSelectableLoans,
  isLoanPayable,
  previewMonthlySplitPayment,
  resolveInitialPaymentSelection
} from '../../src/paymentSelection.ts';
import {summarizePaymentLoanDueSchedule} from '../../src/borrowerLedger.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '../..');

const clients = [
  {
    id: 'client-mohamed',
    customer_code: '26VMC001',
    name: 'MOHAMED IMRAN A',
    phone: '9000000001',
    address: '',
    work: '',
    auth_user_id: null,
    active: true,
    created_at: '2026-11-01T00:00:00Z'
  },
  {
    id: 'client-vetri',
    customer_code: '26VMC002',
    name: 'vetri',
    phone: '9000000002',
    address: '',
    work: '',
    auth_user_id: null,
    active: true,
    created_at: '2026-11-02T00:00:00Z'
  },
  {
    id: 'client-settled',
    customer_code: '26VMC003',
    name: 'Settled Client',
    phone: '9000000003',
    address: '',
    work: '',
    auth_user_id: null,
    active: true,
    created_at: '2026-11-03T00:00:00Z'
  }
];

const loans = [
  {
    id: 'cc4a1ec1-0000-4000-8000-000000000001',
    client_id: 'client-mohamed',
    original_principal: 150000,
    monthly_rate: 16,
    disbursed_on: '2026-11-01',
    first_due_on: '2026-12-31',
    next_due_on: '2026-12-31',
    terms_code: 'installment_flat_v1',
    installment_months: 12,
    balance: { principal: 150000, interest: 0, total: 150000, max_payment: 174000 }
  },
  {
    id: '47482f34-0000-4000-8000-000000000002',
    client_id: 'client-mohamed',
    original_principal: 50000,
    monthly_rate: 2,
    disbursed_on: '2026-11-01',
    first_due_on: '2026-12-31',
    next_due_on: '2026-12-31',
    terms_code: 'monthly_remaining_v1',
    balance: { principal: 50000, interest: 0, total: 50000 }
  },
  {
    id: 'ebd6c9c9-0000-4000-8000-000000000003',
    client_id: 'client-vetri',
    original_principal: 40000,
    monthly_rate: 2,
    disbursed_on: '2026-11-05',
    first_due_on: '2026-12-31',
    next_due_on: '2026-12-31',
    terms_code: 'monthly_remaining_v1',
    balance: { principal: 40000, interest: 0, total: 40000 }
  },
  {
    id: '19ef860b-0000-4000-8000-000000000004',
    client_id: 'client-vetri',
    original_principal: 10000,
    monthly_rate: 2,
    disbursed_on: '2026-11-06',
    first_due_on: '2026-12-31',
    next_due_on: '2026-12-31',
    terms_code: 'monthly_remaining_v1',
    balance: { principal: 10000, interest: 0, total: 10000 }
  },
  {
    id: '00000000-0000-4000-8000-000000000005',
    client_id: 'client-settled',
    original_principal: 25000,
    monthly_rate: 2,
    disbursed_on: '2026-09-01',
    first_due_on: '2026-10-31',
    next_due_on: '2026-11-30',
    terms_code: 'monthly_remaining_v1',
    balance: { principal: 0, interest: 0, total: 0 }
  }
];

test('getPaymentSelectableLoans restricts loans strictly to the selected client and excludes settled loans', () => {
  assert.equal(isLoanPayable(loans[0]), true);
  assert.equal(isLoanPayable(loans[4]), false);

  const allPayable = getPaymentSelectableLoans(loans, '');
  assert.deepEqual(
    allPayable.map(l => l.id),
    [
      'cc4a1ec1-0000-4000-8000-000000000001',
      '47482f34-0000-4000-8000-000000000002',
      'ebd6c9c9-0000-4000-8000-000000000003',
      '19ef860b-0000-4000-8000-000000000004'
    ]
  );

  const vetriOnly = getPaymentSelectableLoans(loans, 'client-vetri');
  assert.deepEqual(
    vetriOnly.map(l => l.id),
    [
      'ebd6c9c9-0000-4000-8000-000000000003',
      '19ef860b-0000-4000-8000-000000000004'
    ]
  );

  const mohamedOnly = getPaymentSelectableLoans(loans, 'client-mohamed');
  assert.deepEqual(
    mohamedOnly.map(l => l.id),
    [
      'cc4a1ec1-0000-4000-8000-000000000001',
      '47482f34-0000-4000-8000-000000000002'
    ]
  );

  assert.deepEqual(getPaymentSelectableLoans(loans, 'client-settled'), []);
});

test('getPaymentClientOptions lists clients with unpaid loans and keeps preselected client visible', () => {
  assert.deepEqual(
    getPaymentClientOptions(clients, loans, '').map(c => c.id),
    ['client-mohamed', 'client-vetri']
  );

  assert.deepEqual(
    getPaymentClientOptions(clients, loans, 'client-settled').map(c => c.id),
    ['client-mohamed', 'client-vetri', 'client-settled']
  );
});

test('resolveInitialPaymentSelection scopes initial loan to the requested client and never leaks another client loan', () => {
  // Opening Get money from vetri's client detail selects vetri's first loan, not MOHAMED's
  assert.deepEqual(resolveInitialPaymentSelection(loans, 'client-vetri'), {
    clientId: 'client-vetri',
    loanId: 'ebd6c9c9-0000-4000-8000-000000000003'
  });

  // Opening Repay / Record repayment for vetri's second loan keeps that loan selected
  assert.deepEqual(
    resolveInitialPaymentSelection(
      loans,
      'client-vetri',
      '19ef860b-0000-4000-8000-000000000004'
    ),
    {
      clientId: 'client-vetri',
      loanId: '19ef860b-0000-4000-8000-000000000004'
    }
  );

  // Opening with loanId only resolves its clientId
  assert.deepEqual(
    resolveInitialPaymentSelection(
      loans,
      '',
      '19ef860b-0000-4000-8000-000000000004'
    ),
    {
      clientId: 'client-vetri',
      loanId: '19ef860b-0000-4000-8000-000000000004'
    }
  );

  // Opening Get money for a settled client leaves loanId empty instead of picking another client's loan
  assert.deepEqual(resolveInitialPaymentSelection(loans, 'client-settled'), {
    clientId: 'client-settled',
    loanId: ''
  });

  // Opening Get money globally (Overview / Collections) defaults to All clients
  assert.deepEqual(resolveInitialPaymentSelection(loans), {
    clientId: '',
    loanId: 'cc4a1ec1-0000-4000-8000-000000000001'
  });
});

test('App.tsx wires client-scoped loan filtering into the Get money modal', () => {
  const appCode = readFileSync(resolve(root, 'src/App.tsx'), 'utf8');

  assert.match(
    appCode,
    /from '\.\/paymentSelection'/,
    'App.tsx must import helpers from ./paymentSelection'
  );
  assert.match(
    appCode,
    /if \(kind !== 'payment'\)\s*\{\s*setChosenClient\(client\);/s,
    'Opening payment modal must not overwrite Loans/Statements chosenClient page filter'
  );
  assert.match(
    appCode,
    /resolveInitialPaymentSelection\(data\.loans,\s*client,\s*loan\)/,
    'open() must resolve client-scoped initial payment selection'
  );
  assert.match(
    appCode,
    /const visiblePaymentLoans = getPaymentSelectableLoans\(data\.loans,\s*paymentClient\);/,
    'App must filter selectable payment loans by paymentClient'
  );
  assert.match(
    appCode,
    /id="payment-modal-client-select"/,
    'Get money modal must expose a Client selector for filtering loans'
  );
  assert.match(
    appCode,
    /id="payment-modal-loan-select"[\s\S]*?visiblePaymentLoans\.map\(/,
    'Loan dropdown in Get money modal must render only visiblePaymentLoans'
  );
});

test('previewMonthlySplitPayment computes independent Interest and Capital allocation and validation in exact paise', () => {
  const monthlyLoan = {
    balance: { principal: 50000, interest: 2500, total: 52500 }
  };

  // Capital-only even when posted interest is due: keeps ₹2,500 posted interest separate
  const capitalOnly = previewMonthlySplitPayment(monthlyLoan, '', '10000');
  assert.equal(capitalOnly.interestPaise, 0);
  assert.equal(capitalOnly.principalPaise, 1000000);
  assert.equal(capitalOnly.totalPaise, 1000000);
  assert.equal(capitalOnly.newRemainingPrincipalPaise, 4000000);
  assert.equal(capitalOnly.remainingPostedInterestPaise, 250000);
  assert.equal(capitalOnly.advanceInterestPaise, 0);
  assert.equal(capitalOnly.validationError, '');

  // Interest-only payment
  const interestOnly = previewMonthlySplitPayment(monthlyLoan, '2500', '0');
  assert.equal(interestOnly.interestPaise, 250000);
  assert.equal(interestOnly.principalPaise, 0);
  assert.equal(interestOnly.newRemainingPrincipalPaise, 5000000);
  assert.equal(interestOnly.remainingPostedInterestPaise, 0);
  assert.equal(interestOnly.validationError, '');

  // Pre-posting advance/early interest + full capital settlement
  const prePostSettlement = previewMonthlySplitPayment(
    { balance: { principal: 50000, interest: 0, total: 50000 } },
    '2500.50',
    '50000'
  );
  assert.equal(prePostSettlement.totalPaise, 5250050);
  assert.equal(prePostSettlement.newRemainingPrincipalPaise, 0);
  assert.equal(prePostSettlement.advanceInterestPaise, 250050);
  assert.equal(prePostSettlement.validationError, '');

  // Rejects Capital above remaining principal, empty both-zero submission, and negative/bad decimals
  const overCap = previewMonthlySplitPayment(monthlyLoan, '0', '50001');
  assert.equal(overCap.capitalExceedsRemaining, true);
  assert.match(overCap.validationError, /exceeds remaining principal/i);

  const emptyBoth = previewMonthlySplitPayment(monthlyLoan, '', '');
  assert.match(emptyBoth.validationError, /at least/i);

  const badDecimals = previewMonthlySplitPayment(monthlyLoan, '10.125', '0');
  assert.match(badDecimals.validationError, /at most two decimals/i);
});

test('App.tsx renders two separate Interest and Capital category boxes for monthly loans and calls split RPC', () => {
  const appCode = readFileSync(resolve(root, 'src/App.tsx'), 'utf8');
  assert.match(appCode, /id="payment-modal-interest-input"/);
  assert.match(appCode, /id="payment-modal-capital-input"/);
  assert.match(appCode, /finance_record_monthly_split_payment/);
});

test('Get money modal exposes payment date picker for past payments and SQL supports backdated recalculation', () => {
  const appCode = readFileSync(resolve(root, 'src/App.tsx'), 'utf8');
  assert.match(appCode, /id="payment-modal-date-input"/);
  assert.match(appCode, /min=\{selectedPaymentLoan\?\.disbursed_on \|\| undefined\}/);
  assert.match(appCode, /max=\{data\.business_date \|\| businessDate\(\)\}/);
  assert.match(appCode, /p_date:\s*paidOnDate/);

  const sql = readFileSync(
    resolve(root, 'supabase/migrations/20261205130000_backdated_payments.sql'),
    'utf8'
  );
  assert.match(sql, /Payment date cannot be in the future/);
  assert.match(sql, /Payment date cannot be before the loan disbursement date/);
  assert.match(sql, /recalculate_monthly_charges_after/);
});

test('summarizePaymentLoanDueSchedule shows scheduled/paid/remaining counts and exact due target for both installment and monthly loans', () => {
  const instLoan = {
    id: 'inst-loan-1',
    client_id: 'client-1',
    original_principal: 30000,
    monthly_rate: 5,
    disbursed_on: '2026-11-19',
    first_due_on: '2026-12-19',
    next_due_on: '2026-12-19',
    terms_code: 'installment_flat_v2',
    installment_months: 3,
    installment_frequency: 'monthly',
    created_at: '2026-11-19T00:00:00Z',
    balance: {principal: 20000, interest: 0, total: 20000, max_payment: 23000}
  };
  const installments = [
    {
      id: 'i1',
      loan_id: 'inst-loan-1',
      installment_number: 1,
      due_on: '2026-12-19',
      principal_due: 10000,
      interest_due: 1500,
      total_due: 11500,
      remaining_principal: 20000,
      principal_paid: 10000,
      interest_paid: 1500,
      paid_on: '2026-12-19'
    },
    {
      id: 'i2',
      loan_id: 'inst-loan-1',
      installment_number: 2,
      due_on: '2027-01-19',
      principal_due: 10000,
      interest_due: 1500,
      total_due: 11500,
      remaining_principal: 10000,
      principal_paid: 0,
      interest_paid: 0,
      paid_on: null
    },
    {
      id: 'i3',
      loan_id: 'inst-loan-1',
      installment_number: 3,
      due_on: '2027-02-19',
      principal_due: 10000,
      interest_due: 1500,
      total_due: 11500,
      remaining_principal: 0,
      principal_paid: 0,
      interest_paid: 0,
      paid_on: null
    }
  ];

  const instSummary = summarizePaymentLoanDueSchedule(
    instLoan,
    [],
    installments,
    [],
    '11500',
    0,
    '2026-12-20'
  );
  assert.equal(instSummary.kind, 'installment');
  assert.equal(instSummary.scheduledCount, 3);
  assert.equal(instSummary.paidCount, 1);
  assert.equal(instSummary.remainingCount, 2);
  assert.equal(instSummary.currentTargetLabel, '#2');
  assert.equal(instSummary.currentTargetDueOn, '2027-01-19');
  assert.equal(instSummary.rows[1].isCurrentTarget, true);
  assert.equal(instSummary.rows[1].draftAppliedPaise, 1150000);

  const monthlyLoan = {
    id: 'mon-loan-1',
    client_id: 'client-1',
    original_principal: 200000,
    monthly_rate: 3,
    disbursed_on: '2025-09-20',
    first_due_on: '2025-10-31',
    next_due_on: '2026-12-31',
    terms_code: 'monthly_remaining_v1',
    created_at: '2025-09-20T00:00:00Z',
    balance: {principal: 200000, interest: 12000, total: 212000}
  };
  const charges = [
    {id: 'c1', loan_id: 'mon-loan-1', due_on: '2025-10-31', principal_basis: 200000, rate: 3, amount: 6000},
    {id: 'c2', loan_id: 'mon-loan-1', due_on: '2025-11-30', principal_basis: 200000, rate: 3, amount: 6000},
    {id: 'c3', loan_id: 'mon-loan-1', due_on: '2026-11-30', principal_basis: 200000, rate: 3, amount: 6000}
  ];
  const monPayments = [
    {
      id: 'p1',
      loan_id: 'mon-loan-1',
      amount: 6000,
      interest_paid: 6000,
      principal_paid: 0,
      paid_on: '2025-11-05',
      method: 'upi',
      reference: '',
      created_at: '2025-11-05T10:00:00Z'
    }
  ];

  const monthlySummary = summarizePaymentLoanDueSchedule(
    monthlyLoan,
    charges,
    [],
    monPayments,
    '',
    600000,
    '2026-12-07'
  );
  assert.equal(monthlySummary.kind, 'monthly');
  assert.equal(monthlySummary.scheduledCount, 3);
  assert.equal(monthlySummary.paidCount, 1);
  assert.equal(monthlySummary.remainingCount, 2);
  assert.equal(monthlySummary.currentTargetLabel, '#2');
  assert.equal(monthlySummary.currentTargetDueOn, '2025-11-30');
  assert.equal(monthlySummary.rows[0].isPaid, true);
  assert.equal(monthlySummary.rows[1].isCurrentTarget, true);
  assert.equal(monthlySummary.rows[1].draftAppliedPaise, 600000);
  // Plus upcoming forecast row for 2026-12-31
  assert.equal(monthlySummary.rows[3].isUpcomingForecast, true);
  assert.equal(monthlySummary.rows[3].dueOn, '2026-12-31');

  const appCode = readFileSync(resolve(root, 'src/App.tsx'), 'utf8');
  assert.match(appCode, /View due schedule/);
  assert.match(appCode, /Hide due schedule/);
  assert.match(appCode, /Currently paying toward:/);
  assert.match(appCode, /summarizePaymentLoanDueSchedule\(/);
});
