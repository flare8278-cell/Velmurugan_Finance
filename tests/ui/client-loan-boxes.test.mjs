import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { summarizeClientLoanBoxes } from '../../src/borrowerLedger.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '../..');

test('summarizeClientLoanBoxes groups monthly-interest and installment loans inside each client square box', () => {
  const clients = [
    {
      id: 'c-settled',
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
      id: 'c-active',
      customer_code: '26VMC002',
      name: 'MOHAMED IMRAN A',
      phone: '9000000002',
      address: '',
      work: '',
      auth_user_id: null,
      active: true,
      created_at: '2026-11-02T00:00:00Z'
    },
    {
      id: 'c-empty',
      customer_code: '26VMC003',
      name: 'Asha',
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
      id: 'cbe68773-0000-0000-0000-000000000001',
      client_id: 'c-settled',
      original_principal: 30000,
      monthly_rate: 50,
      disbursed_on: '2026-11-17',
      first_due_on: '2026-12-31',
      next_due_on: '2026-12-31',
      terms_code: 'installment_flat_v1',
      installment_months: 10,
      balance: { principal: 0, interest: 0, total: 0, max_payment: 0 }
    },
    {
      id: 'cc4a1ec1-0000-0000-0000-000000000002',
      client_id: 'c-active',
      original_principal: 200000,
      monthly_rate: 4,
      disbursed_on: '2026-11-28',
      first_due_on: '2026-12-15',
      next_due_on: '2026-12-15',
      terms_code: 'installment_flat_v2',
      installment_months: 10,
      installment_frequency: 'semimonthly',
      balance: { principal: 166499.99, interest: 0, total: 166499.99, max_payment: 196499.99 }
    },
    {
      id: '47482f34-0000-0000-0000-000000000003',
      client_id: 'c-active',
      original_principal: 50000,
      monthly_rate: 5,
      disbursed_on: '2026-11-27',
      first_due_on: '2026-12-31',
      next_due_on: '2026-12-31',
      terms_code: 'monthly_remaining_v1',
      balance: { principal: 50000, interest: 0, total: 50000 }
    }
  ];

  const boxes = summarizeClientLoanBoxes(clients, loans, [], '2026-12-03');
  assert.equal(boxes.length, 3);

  // Active client comes first, settled-only next, empty last
  assert.equal(boxes[0].client.name, 'MOHAMED IMRAN A');
  assert.equal(boxes[0].monthlyCount, 1);
  assert.equal(boxes[0].installmentCount, 1);
  assert.equal(boxes[0].totalOutstandingPaise, 21649999);
  assert.equal(boxes[0].items.length, 2);
  assert.equal(boxes[0].items[0].kindLabel, 'Monthly interest');
  assert.equal(boxes[0].items[1].kindLabel, 'Installment · 20x 15-day');

  assert.equal(boxes[1].client.name, 'Vetri');
  assert.equal(boxes[1].settledCount, 1);
  assert.equal(boxes[1].items[0].statusLabel, 'Settled');

  assert.equal(boxes[2].client.name, 'Asha');
  assert.equal(boxes[2].items.length, 0);
});

test('App.tsx renders client square-box grid first and drills into grouped monthly and installment loans on click', () => {
  const appCode = readFileSync(resolve(root, 'src/App.tsx'), 'utf8');
  const cssCode = readFileSync(resolve(root, 'src/styles.css'), 'utf8');

  assert.match(appCode, /function OwnerLoansWorkspace\(/);
  assert.match(appCode, /summarizeClientLoanBoxes\(/);
  assert.match(appCode, /client-loan-box-grid/);
  assert.match(appCode, /onClick=\{\(\) => onSelectClient\(box\.client\.id\)\}/);
  assert.match(appCode, /Monthly interest loans/);
  assert.match(appCode, /Installment loans/);
  assert.match(appCode, /← All client boxes/);
  assert.match(cssCode, /\.client-loan-box-grid\s*\{/);
  assert.match(cssCode, /\.client-loan-box\s*\{/);
});
