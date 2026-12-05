import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shouldRetryEdgeAuthError, date, timeIst } from '../../src/api.ts';
import { previewMonthlySplitPayment } from '../../src/paymentSelection.ts';
import {
  allocateLoanInstallments,
  allocateLoanInterestCharges,
  buildReceiptHtml,
  summarizeBorrowerHome
} from '../../src/borrowerLedger.ts';
import { buildOverviewExcelSheet, buildOverviewXlsx } from '../../src/overviewSheet.ts';
import { createZip } from '../../src/zip.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '../..');

function extractXmlFromZip(zipBytes, entryName) {
  const dv = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  let pos = 0;
  const decoder = new TextDecoder();
  while (pos + 30 <= zipBytes.length) {
    if (dv.getUint32(pos, true) !== 0x04034b50) break;
    const nameLen = dv.getUint16(pos + 26, true);
    const extraLen = dv.getUint16(pos + 28, true);
    const compSize = dv.getUint32(pos + 18, true);
    const name = decoder.decode(zipBytes.slice(pos + 30, pos + 30 + nameLen));
    const dataStart = pos + 30 + nameLen + extraLen;
    if (name === entryName) {
      return decoder.decode(zipBytes.slice(dataStart, dataStart + compSize));
    }
    pos = dataStart + compSize;
  }
  return null;
}

test('shouldRetryEdgeAuthError never retries wrong OTP verification codes but retries expired JWTs', () => {
  assert.equal(
    shouldRetryEdgeAuthError('verify-code', 401, 'Code is incorrect, expired or already used'),
    false
  );
  assert.equal(shouldRetryEdgeAuthError('verify-code', 401, 'Session expired. Sign in again.'), true);
  assert.equal(shouldRetryEdgeAuthError('verify-code', 401, 'Invalid session'), true);
  assert.equal(shouldRetryEdgeAuthError('provision-client', 401, 'Session expired. Sign in again.'), true);
  assert.equal(shouldRetryEdgeAuthError('owner-login', 401, 'Invalid login details'), false);
});

test('previewMonthlySplitPayment accepts leading-decimal amounts like .50 cleanly', () => {
  const loan = {
    balance: { principal: 50000, interest: 1000, total: 51000 }
  };
  const preview = previewMonthlySplitPayment(loan, '.50', '.50');
  assert.equal(preview.validationError, '');
  assert.equal(preview.interestPaise, 50);
  assert.equal(preview.principalPaise, 50);
  assert.equal(preview.totalPaise, 100);
});

test('settled monthly loans stay settled even with zero-amount month-end charge rows and advance interest credits reduce upcoming estimates', () => {
  const settledLoan = {
    id: 'settled-zero-charge',
    client_id: 'c1',
    original_principal: 50000,
    monthly_rate: 5,
    disbursed_on: '2026-10-01',
    first_due_on: '2026-11-30',
    next_due_on: '2027-01-31',
    terms_code: 'monthly_remaining_v1',
    balance: { principal: 0, interest: 0, total: 0 }
  };
  const bogusZeroCharge = [
    {
      id: 'chg-zero',
      loan_id: settledLoan.id,
      due_on: '2026-12-31',
      principal_basis: 0,
      rate: 5,
      amount: 0
    }
  ];
  const settledLedger = allocateLoanInterestCharges(settledLoan, bogusZeroCharge, [], '2026-12-05');
  assert.equal(settledLedger.currentMonthStatus.state, 'settled');
  assert.equal(settledLedger.upcomingInterestEstimatePaise, 0);

  const advanceLoan = {
    id: 'adv-monthly',
    client_id: 'c1',
    original_principal: 100000,
    monthly_rate: 2,
    disbursed_on: '2026-11-15',
    first_due_on: '2026-12-31',
    next_due_on: '2026-12-31',
    terms_code: 'monthly_remaining_v1',
    balance: { principal: 100000, interest: 0, total: 100000, advance_interest: 1200 }
  };
  const advancePayments = [
    {
      id: 'p-adv',
      loan_id: advanceLoan.id,
      paid_on: '2026-12-02',
      amount: 1200,
      interest_paid: 1200,
      principal_paid: 0,
      method: 'upi',
      reference: 'ADV',
      created_at: '2026-12-02T10:00:00Z'
    }
  ];
  const advLedger = allocateLoanInterestCharges(advanceLoan, [], advancePayments, '2026-12-05');
  assert.equal(advLedger.unallocatedInterestPaidPaise, 120000);
  assert.equal(advLedger.upcomingInterestEstimatePaise, 80000); // 2000 - 1200 = 800 INR

  const homeSummary = summarizeBorrowerHome([advanceLoan], [], advancePayments, '2026-12-05');
  assert.equal(homeSummary.advanceInterestCredit, 1200);
  assert.equal(homeSummary.upcomingInterestEstimate, 800);
});

test('semimonthly allocateLoanInstallments flags overdue 15th installment directly and picks future due date cleanly', () => {
  const semiLoan = {
    id: 'semi-loan-1',
    client_id: 'c1',
    original_principal: 20000,
    monthly_rate: 5,
    disbursed_on: '2026-11-20',
    first_due_on: '2026-12-15',
    next_due_on: '2026-12-15',
    terms_code: 'installment_flat_v2',
    installment_months: 1,
    installment_frequency: 'semimonthly',
    balance: { principal: 20000, interest: 1000, total: 20500, max_payment: 21000, overdue_count: 1 }
  };
  const installments = [
    {
      id: 'si-1',
      loan_id: semiLoan.id,
      installment_number: 1,
      due_on: '2026-12-15',
      principal_due: 10000,
      interest_due: 500,
      total_due: 10500,
      principal_paid: 0,
      interest_paid: 0,
      paid_on: null
    },
    {
      id: 'si-2',
      loan_id: semiLoan.id,
      installment_number: 2,
      due_on: '2026-12-31',
      principal_due: 10000,
      interest_due: 500,
      total_due: 10500,
      principal_paid: 0,
      interest_paid: 0,
      paid_on: null
    }
  ];

  const instLedger = allocateLoanInstallments(semiLoan, installments, '2026-12-18');
  assert.equal(instLedger.currentMonthStatus.state, 'overdue');
  assert.equal(instLedger.currentMonthStatus.dueOn, '2026-12-15');
  assert.equal(instLedger.nextFutureInstallment?.installment.due_on, '2026-12-31');

  const home = summarizeBorrowerHome([semiLoan], [], [], '2026-12-18', installments);
  assert.equal(home.earliestNextDueOn, '2026-12-31');
});

test('buildOverviewExcelSheet handles overdue principal-only installments without classifying as paid_interest, emits valid XLSX mergeCells, and ZIP sets UTF-8 bit', () => {
  const clients = [
    {
      id: 'c-inst',
      customer_code: '26VMC010',
      name: 'KAVITHA',
      phone: '9876543211',
      address: '',
      work: '',
      auth_user_id: null,
      active: true,
      created_at: '2026-01-01T00:00:00Z'
    }
  ];
  const loans = [
    {
      id: 'l-inst-overdue-cap',
      client_id: 'c-inst',
      original_principal: 20000,
      monthly_rate: 5,
      disbursed_on: '2026-11-01',
      first_due_on: '2026-11-30',
      next_due_on: '2026-11-30',
      terms_code: 'installment_flat_v2',
      installment_months: 2,
      installment_frequency: 'monthly',
      balance: { principal: 10000, interest: 0, total: 10000, max_payment: 20500, overdue_count: 1 }
    }
  ];
  const installments = [
    {
      id: 'ii-1',
      loan_id: loans[0].id,
      installment_number: 1,
      due_on: '2026-11-30',
      principal_due: 10000,
      interest_due: 500,
      total_due: 10500,
      principal_paid: 0,
      interest_paid: 500,
      paid_on: null
    },
    {
      id: 'ii-2',
      loan_id: loans[0].id,
      installment_number: 2,
      due_on: '2026-12-31',
      principal_due: 10000,
      interest_due: 500,
      total_due: 10500,
      principal_paid: 0,
      interest_paid: 0,
      paid_on: null
    }
  ];
  const ws = {
    clients,
    loans,
    payments: [],
    charges: [],
    installments,
    installment_allocations: [],
    queries: [],
    messages: [],
    refreshed_at: '2026-12-05T10:00:00Z',
    business_date: '2026-12-05'
  };

  const paidFilterSheet = buildOverviewExcelSheet(ws, { filter: 'paid_interest', businessDate: '2026-12-05' });
  assert.equal(paidFilterSheet.rows.length, 0);

  const unpaidFilterSheet = buildOverviewExcelSheet(ws, { filter: 'unpaid_interest', businessDate: '2026-12-05' });
  assert.equal(unpaidFilterSheet.rows.length, 1);
  assert.equal(unpaidFilterSheet.portfolioSummary.overdueMembersCount, 1);
  assert.equal(unpaidFilterSheet.portfolioSummary.paidInterestMembersCount, 0);

  const xlsxBytes = buildOverviewXlsx(unpaidFilterSheet);
  const sheetXml = extractXmlFromZip(xlsxBytes, 'xl/worksheets/sheet1.xml');
  assert.ok(sheetXml && sheetXml.includes('<mergeCells count="16">'), 'XLSX must merge title, subtitle and KPI pairs');
  assert.ok(
    sheetXml.indexOf('</sheetData>') < sheetXml.indexOf('<mergeCells') &&
      sheetXml.indexOf('</mergeCells>') < sheetXml.indexOf('<autoFilter'),
    'ECMA-376 worksheet element order must place mergeCells between sheetData and autoFilter'
  );

  // UTF-8 bit 11 in createZip
  const utf8Zip = createZip([{ name: 'répôt-₹.txt', data: new TextEncoder().encode('ok') }]);
  const dvUtf8 = new DataView(utf8Zip.buffer, utf8Zip.byteOffset, utf8Zip.byteLength);
  assert.equal(dvUtf8.getUint16(6, true), 0x0800);

  // Clean IST date formatting regardless of timezone
  assert.match(date('2026-12-05'), /5 Dec 2026/);
  assert.ok(timeIst('2026-12-05T06:30:00Z').length > 0);

  // buildReceiptHtml does not double-escape
  const html = buildReceiptHtml(
    {
      id: 'rec-1',
      loan_id: 'l-1',
      amount: 100,
      interest_paid: 100,
      principal_paid: 0,
      paid_on: '2026-12-05',
      method: 'upi',
      reference: '',
      created_at: '2026-12-05T10:00:00Z'
    },
    { id: 'l-1', terms_code: 'monthly_remaining_v1' },
    { name: 'Raju', customer_code: '26VMC001' }
  );
  assert.ok(!html.includes('&amp;amp;'), 'Receipt HTML must never double-escape ampersands');
});

test('SQL hardening, Edge Function, DOCX archive, and UI fixes are present in source', () => {
  const sql = readFileSync(
    resolve(root, 'supabase/migrations/20261205120000_full_audit_hardening.sql'),
    'utf8'
  );
  assert.match(sql, /if principal <= 0 then\s+return;/);
  assert.match(sql, /x\.terms_code = 'monthly_remaining_v1'/);
  assert.match(sql, /Loan is already settled/);
  assert.match(sql, /previous\.reference is distinct from v_ref/);

  const edge = readFileSync(resolve(root, 'supabase/functions/finance-api/index.ts'), 'utf8');
  assert.match(edge, /admin\.auth\.admin\.signOut\(data\.session\.access_token,\s*'local'\)/);
  assert.match(edge, /function envelope\(value:unknown\)/);
  assert.match(edge, /email=text\(body\.email,254\)\.toLowerCase\(\)/);

  const docx = readFileSync(resolve(root, 'src/docxArchive.ts'), 'utf8');
  assert.match(docx, /<w:tblGrid>/);
  assert.doesNotMatch(docx, /F0CC87|A9B9CB/);

  const css = readFileSync(resolve(root, 'src/styles.css'), 'utf8');
  assert.match(css, /\.thread-item\.active/);
  assert.match(css, /\.thread-body/);
  assert.match(css, /\.message\.from-owner/);
  assert.match(css, /\.statement-head/);
  assert.match(css, /overflow-x:\s*clip/);

  const app = readFileSync(resolve(root, 'src/App.tsx'), 'utf8');
  assert.match(app, /!threadClient\?\.auth_user_id \|\| m\.author !== threadClient\.auth_user_id/);
  assert.match(app, /summary\.totalLoansCount \+ summary\.noLoanMembersCount/);
});
