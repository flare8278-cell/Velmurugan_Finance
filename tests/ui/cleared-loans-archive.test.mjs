import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateDocxArchive } from '../../src/docxArchive.ts';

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

test('SQL migration isolates cleared archived loans off active dashboard while exposing Settings history to owner only', () => {
  const sql = readFileSync(
    resolve(root, 'supabase/migrations/20261205140000_cleared_loans_archive.sql'),
    'utf8'
  );
  assert.match(sql, /add column if not exists cleared_archived_at timestamptz null/);
  assert.match(sql, /x\.cleared_archived_at is null/);
  assert.match(sql, /when v_owner then coalesce/);
  assert.match(sql, /x\.cleared_archived_at is not null/);
  assert.match(sql, /create or replace function public\.finance_archive_cleared_loan/);
  assert.match(sql, /create or replace function public\.finance_restore_cleared_loan/);
  assert.match(
    sql,
    /Only cleared loans with zero outstanding balance can be deleted to cleared history/
  );
  assert.match(sql, /loan\.cleared_archived/);
  assert.match(sql, /loan\.cleared_restored/);
});

test('App.tsx, types.ts, icons.tsx, and styles.css wire loan Delete button, modal confirmation, and Settings History of cleared loans', () => {
  const typesCode = readFileSync(resolve(root, 'src/types.ts'), 'utf8');
  assert.match(typesCode, /export type ClearedLoanHistoryItem/);
  assert.match(typesCode, /archived_loans\?:\s*ClearedLoanHistoryItem\[\]/);

  const iconsCode = readFileSync(resolve(root, 'src/icons.tsx'), 'utf8');
  assert.match(iconsCode, /export function TrashIcon/);

  const appCode = readFileSync(resolve(root, 'src/App.tsx'), 'utf8');
  assert.match(appCode, /loan-delete-icon-btn/);
  assert.match(appCode, /Delete cleared loan/);
  assert.match(appCode, /modal === 'delete_loan'/);
  assert.match(appCode, /finance_archive_cleared_loan/);
  assert.match(appCode, /finance_restore_cleared_loan/);
  assert.match(appCode, /id="settings-cleared-loans-history"/);
  assert.match(appCode, /History of cleared loans/);

  const cssCode = readFileSync(resolve(root, 'src/styles.css'), 'utf8');
  assert.match(cssCode, /\.loan-delete-icon-btn/);
  assert.match(cssCode, /\.loan-delete-icon-btn\.is-settled/);
});

test('generateDocxArchive includes cleared loans moved to history in its archive output', () => {
  const docxBytes = generateDocxArchive({
    clients: [
      {
        id: 'c1',
        customer_code: '26VMC002',
        name: 'VIGNESH',
        phone: '9876543210',
        address: '',
        work: '',
        auth_user_id: null,
        active: true,
        created_at: '2026-01-01T00:00:00Z'
      }
    ],
    loans: [],
    payments: [],
    charges: [],
    installments: [],
    installment_allocations: [],
    archived_loans: [
      {
        id: 'aaaaaaaa-1111-4111-8111-111111111111',
        client_id: 'c1',
        customer_code: '26VMC002',
        client_name: 'VIGNESH',
        client_phone: '9876543210',
        original_principal: 10000,
        monthly_rate: 5,
        terms_code: 'monthly_remaining_v1',
        disbursed_on: '2026-03-01',
        first_due_on: '2026-04-30',
        next_due_on: '2026-06-30',
        cleared_archived_at: '2026-12-05T08:00:00Z',
        interest_paid: 1000,
        principal_paid: 10000,
        total_repaid: 11000,
        payments_count: 2,
        last_paid_on: '2026-05-15'
      }
    ],
    queries: [],
    messages: [],
    refreshed_at: '2026-12-05T08:05:00Z',
    business_date: '2026-12-05'
  });
  const docXml = extractXmlFromZip(docxBytes, 'word/document.xml');
  assert.ok(docXml && docXml.includes('HISTORY OF CLEARED LOANS (1 archived)'));
  assert.ok(docXml.includes('VIGNESH (26VMC002)'));
});
