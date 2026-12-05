import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildOverviewCsv,
  buildOverviewExcelSheet,
  buildOverviewXlsx,
  sanitizeCsvCell
} from '../../src/overviewSheet.ts';
import { normalizeHistoryView, readHistoryView } from '../../src/historyNav.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '../..');

function makeFixtureWorkspace() {
  const clients = [
    {
      id: 'c-vignesh',
      customer_code: '26VMC002',
      name: 'VIGNESH OWNER',
      phone: '9876543210',
      address: '',
      work: '',
      auth_user_id: null,
      active: true,
      created_at: '2026-01-01T00:00:00Z'
    },
    {
      id: 'c-suloxana',
      customer_code: '26VMC004',
      name: 'SULOXANA',
      phone: '9876500001',
      address: '',
      work: '',
      auth_user_id: null,
      active: true,
      created_at: '2026-06-01T00:00:00Z'
    },
    {
      id: 'c-deepak',
      customer_code: '26VMC001',
      name: 'DEEPAK',
      phone: '9876500002',
      address: '',
      work: '',
      auth_user_id: null,
      active: true,
      created_at: '2026-08-01T00:00:00Z'
    },
    {
      id: 'c-closed',
      customer_code: '26VMC003',
      name: 'SELVAM CLOSED',
      phone: '9876500003',
      address: '',
      work: '',
      auth_user_id: null,
      active: true,
      created_at: '2026-02-01T00:00:00Z'
    }
  ];

  // Intentionally place VIGNESH's second loan at the VERY END of workspace.loans
  // to verify the generator inserts it immediately with VIGNESH instead of appending at the end.
  const loans = [
    {
      id: 'l-vig-1',
      client_id: 'c-vignesh',
      original_principal: 50000,
      monthly_rate: 5,
      disbursed_on: '2026-09-10',
      first_due_on: '2026-10-31',
      next_due_on: '2026-12-31',
      terms_code: 'monthly_remaining_v1',
      balance: { principal: 50000, interest: 2500, total: 52500 }
    },
    {
      id: 'l-sul-1',
      client_id: 'c-suloxana',
      original_principal: 200000,
      monthly_rate: 3,
      disbursed_on: '2026-11-01',
      first_due_on: '2026-12-31',
      next_due_on: '2026-12-31',
      terms_code: 'monthly_remaining_v1',
      balance: { principal: 200000, interest: 0, total: 200000 }
    },
    {
      id: 'l-dee-1',
      client_id: 'c-deepak',
      original_principal: 100000,
      monthly_rate: 5,
      disbursed_on: '2026-10-15',
      first_due_on: '2026-11-30',
      next_due_on: '2026-12-31',
      terms_code: 'monthly_remaining_v1',
      balance: { principal: 90000, interest: 5000, total: 95000 }
    },
    {
      id: 'l-clo-1',
      client_id: 'c-closed',
      original_principal: 30000,
      monthly_rate: 5,
      disbursed_on: '2026-08-10',
      first_due_on: '2026-09-30',
      next_due_on: '2026-12-31',
      terms_code: 'monthly_remaining_v1',
      balance: { principal: 0, interest: 0, total: 0 }
    },
    {
      id: 'l-vig-2-late',
      client_id: 'c-vignesh',
      original_principal: 25000,
      monthly_rate: 5,
      disbursed_on: '2026-12-05',
      first_due_on: '2027-01-31',
      next_due_on: '2027-01-31',
      terms_code: 'monthly_remaining_v1',
      balance: { principal: 25000, interest: 0, total: 25000 }
    }
  ];

  const charges = [
    { id: 'ch-1', loan_id: 'l-vig-1', due_on: '2026-10-31', principal_basis: 50000, rate: 5, amount: 2500 },
    { id: 'ch-2', loan_id: 'l-vig-1', due_on: '2026-11-30', principal_basis: 50000, rate: 5, amount: 2500 },
    { id: 'ch-3', loan_id: 'l-dee-1', due_on: '2026-11-30', principal_basis: 100000, rate: 5, amount: 5000 }
  ];

  const payments = [
    {
      id: 'p-1',
      loan_id: 'l-vig-1',
      amount: 2500,
      interest_paid: 2500,
      principal_paid: 0,
      paid_on: '2026-11-02',
      method: 'upi',
      reference: '',
      created_at: '2026-11-02T10:00:00Z'
    },
    {
      id: 'p-2',
      loan_id: 'l-dee-1',
      amount: 10000,
      interest_paid: 0,
      principal_paid: 10000,
      paid_on: '2026-11-20',
      method: 'cash',
      reference: '',
      created_at: '2026-11-20T10:00:00Z'
    },
    {
      id: 'p-3',
      loan_id: 'l-clo-1',
      amount: 31500,
      interest_paid: 1500,
      principal_paid: 30000,
      paid_on: '2026-10-05',
      method: 'bank',
      reference: '',
      created_at: '2026-10-05T10:00:00Z'
    }
  ];

  return {
    clients,
    loans,
    payments,
    charges,
    installments: [],
    installment_allocations: [],
    queries: [],
    messages: [],
    refreshed_at: '2026-12-05T06:00:00Z',
    business_date: '2026-12-05'
  };
}

test('buildOverviewExcelSheet groups newly added same-client loans directly with that client and computes exact totals', () => {
  const ws = makeFixtureWorkspace();
  const model = buildOverviewExcelSheet(ws, { filter: 'all', sort: 'unpaid_first', businessDate: '2026-12-05' });

  // Portfolio summary counts:
  // Total = 4 clients; Unpaid members = DEEPAK (5000) & VIGNESH OWNER (2500) = 2 (both have overdue 2026-11-30 charges)
  // Cleared active = SULOXANA = 1; Closed = SELVAM CLOSED = 1
  assert.equal(model.portfolioSummary.totalClientsCount, 4);
  assert.equal(model.portfolioSummary.unpaidInterestMembersCount, 2);
  assert.equal(model.portfolioSummary.overdueMembersCount, 2);
  assert.equal(model.portfolioSummary.paidInterestMembersCount, 1);
  assert.equal(model.portfolioSummary.closedMembersCount, 1);
  assert.equal(model.portfolioSummary.totalInterestPaidPaise, 400000); // 2500 + 1500 = 4000.00 INR
  assert.equal(model.portfolioSummary.totalInterestUnpaidPaise, 750000); // 2500 + 5000 = 7500.00 INR
  assert.equal(model.portfolioSummary.totalCapitalRemainingPaise, 36500000); // 50k + 25k + 200k + 90k = 3,65,000.00 INR

  // Client grouping check: find VIGNESH OWNER rows — both loans + subtotal MUST appear consecutively!
  const vigIndices = model.rows
    .map((r, idx) => ({ idx, r }))
    .filter(x => x.r.client.id === 'c-vignesh');
  assert.equal(vigIndices.length, 3, 'VIGNESH OWNER must have 2 loan rows + 1 client subtotal row');
  assert.equal(vigIndices[0].idx + 1, vigIndices[1].idx, 'Second loan for same client must follow first immediately');
  assert.equal(vigIndices[1].idx + 1, vigIndices[2].idx, 'Client subtotal row must follow the client loans immediately');
  assert.equal(vigIndices[2].r.kind, 'subtotal');
  assert.equal(vigIndices[2].r.loanCount, 2);
  assert.equal(vigIndices[2].r.capitalRemainingPaise, 7500000);
  assert.equal(vigIndices[2].r.interestPaidPaise, 250000);
  assert.equal(vigIndices[2].r.interestUnpaidPaise, 250000);

  // Visible totals must NOT double-count subtotal rows
  assert.equal(model.visibleTotals.loanCount, 5);
  assert.equal(model.visibleTotals.clientCount, 4);
  assert.equal(model.visibleTotals.interestPaidPaise, 400000);
  assert.equal(model.visibleTotals.interestUnpaidPaise, 750000);
  assert.equal(model.visibleTotals.capitalRemainingPaise, 36500000);
});

test('Overview Excel sheet filters and search isolate unpaid, cleared, and closed members accurately', () => {
  const ws = makeFixtureWorkspace();

  const unpaidOnly = buildOverviewExcelSheet(ws, { filter: 'unpaid_interest', businessDate: '2026-12-05' });
  assert.equal(unpaidOnly.visibleTotals.loanCount, 2);
  assert.equal(unpaidOnly.visibleTotals.clientCount, 2);
  assert.equal(unpaidOnly.visibleTotals.interestUnpaidPaise, 750000);

  const clearedOnly = buildOverviewExcelSheet(ws, { filter: 'paid_interest', businessDate: '2026-12-05' });
  // Active loans with 0 unpaid interest: VIGNESH loan 2 + SULOXANA loan 1
  assert.equal(clearedOnly.visibleTotals.loanCount, 2);

  const closedOnly = buildOverviewExcelSheet(ws, { filter: 'closed', businessDate: '2026-12-05' });
  assert.equal(closedOnly.visibleTotals.loanCount, 1);
  assert.equal(closedOnly.rows[0].client.name, 'SELVAM CLOSED');

  const searchSul = buildOverviewExcelSheet(ws, { search: 'SULOX', businessDate: '2026-12-05' });
  assert.equal(searchSul.visibleTotals.clientCount, 1);
  assert.equal(searchSul.visibleTotals.capitalRemainingPaise, 20000000);
});

test('buildOverviewXlsx produces valid ZIP OOXML workbook and buildOverviewCsv defends formula injection', () => {
  const ws = makeFixtureWorkspace();
  ws.clients[0].name = '=SUM(1+1) & CO <TEST>';
  const model = buildOverviewExcelSheet(ws, { businessDate: '2026-12-05' });

  const xlsxBytes = buildOverviewXlsx(model);
  assert.equal(xlsxBytes[0], 0x50); // 'P'
  assert.equal(xlsxBytes[1], 0x4b); // 'K'
  assert.equal(xlsxBytes[2], 0x03);
  assert.equal(xlsxBytes[3], 0x04);

  const rawText = Buffer.from(xlsxBytes).toString('utf8');
  assert.ok(rawText.includes('[Content_Types].xml'));
  assert.ok(rawText.includes('xl/workbook.xml'));
  assert.ok(rawText.includes('xl/worksheets/sheet1.xml'));
  assert.ok(rawText.includes('xl/styles.xml'));
  assert.ok(rawText.includes('fitToWidth="1"'));
  assert.ok(rawText.includes('&amp; CO &lt;TEST&gt;'));

  const csv = buildOverviewCsv(model);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('"\'=SUM(1+1) & CO <TEST>"'));
  assert.equal(sanitizeCsvCell('+cmd'), '"\'+cmd"');
  assert.equal(sanitizeCsvCell('=1+1'), '"\'=1+1"');
  assert.equal(sanitizeCsvCell('SULOXANA'), '"SULOXANA"');
});

test('historyNav preserves Overview Excel sheet tab for owner only and App/CSS wire UI & print rules', () => {
  const ownerSheet = normalizeHistoryView({ page: 'overview', overviewTab: 'sheet' }, true);
  assert.equal(ownerSheet.page, 'overview');
  assert.equal(ownerSheet.overviewTab, 'sheet');

  const borrowerClamped = normalizeHistoryView({ page: 'overview', overviewTab: 'sheet' }, false);
  assert.equal(borrowerClamped.overviewTab, undefined);

  const restored = readHistoryView(ownerSheet);
  assert.equal(restored?.overviewTab, 'sheet');

  const appCode = readFileSync(resolve(root, 'src/App.tsx'), 'utf8');
  assert.match(appCode, /OwnerOverviewExcelSheet/);
  assert.match(appCode, /Client Excel sheet/);
  assert.match(appCode, /Download Excel \(\.xlsx\)/);
  assert.match(appCode, /Print hard copy/);

  const cssCode = readFileSync(resolve(root, 'src/styles.css'), 'utf8');
  assert.match(cssCode, /\.excel-sheet-table\s*\{/);
  assert.match(cssCode, /\.excel-row-subtotal\s+td\s*\{/);
  assert.match(cssCode, /\.excel-print-header\s*\{/);
});
