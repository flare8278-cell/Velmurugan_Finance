import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '../..');

test('Loan offer preset amounts are 30000, 50000, and 100000 and wire into loanRequest helpers', async () => {
  const mod = await import('../../src/lib/loanRequest.ts');
  assert.deepEqual([...mod.LOAN_OFFER_PRESET_AMOUNTS], [30000, 50000, 100000]);
  assert.equal(mod.buildLoanRequestSubject('Gold Loan'), 'Loan Request: Gold Loan');
  const body = mod.buildLoanRequestBody({
    loanType: 'Gold Loan',
    amount: '50000',
    notes: 'Festive offer'
  });
  assert.match(body, /Requested Amount: ₹50000/);
  const parsed = mod.parseLoanRequest(
    {
      id: 'q1',
      client_id: 'c1',
      subject: 'Loan Request: Gold Loan',
      status: 'open',
      created_at: '2026-12-23T09:00:00Z'
    },
    [
      {
        id: 'm1',
        query_id: 'q1',
        author: 'client',
        body,
        created_at: '2026-12-23T09:00:00Z'
      }
    ]
  );
  assert.equal(parsed?.loanType, 'Gold Loan');
  assert.equal(parsed?.amount, '₹50000');
  assert.equal(parsed?.notes, 'Festive offer');
});

test('Financier Promotions page, client VC promotions, and preset prefill are wired across App, types, historyNav, icons, api, and CSS', () => {
  const typesCode = readFileSync(resolve(root, 'src/types.ts'), 'utf8');
  const navCode = readFileSync(resolve(root, 'src/historyNav.ts'), 'utf8');
  const iconsCode = readFileSync(resolve(root, 'src/icons.tsx'), 'utf8');
  const apiCode = readFileSync(resolve(root, 'src/api.ts'), 'utf8');
  const appCode = readFileSync(resolve(root, 'src/App.tsx'), 'utf8');
  const cssCode = readFileSync(resolve(root, 'src/paty-theme.css'), 'utf8');

  assert.match(typesCode, /'promotions'/, 'Page union must include promotions');
  assert.match(typesCode, /export type Promotion =/, 'types.ts must export Promotion');
  assert.match(navCode, /'promotions'/, 'OWNER_PAGES in historyNav.ts must include promotions');
  assert.match(iconsCode, /export function PromotionsIcon/, 'icons.tsx must export PromotionsIcon');

  assert.match(apiCode, /export async function listPromotions/, 'api.ts must export listPromotions');
  assert.match(apiCode, /export async function createPromotion/, 'api.ts must export createPromotion');
  assert.match(apiCode, /export async function updatePromotion/, 'api.ts must export updatePromotion');
  assert.match(apiCode, /export async function deletePromotion/, 'api.ts must export deletePromotion');
  assert.match(apiCode, /from\('finance_promotions'\)/, 'api.ts must query finance_promotions via Supabase RLS');

  assert.match(appCode, /PromotionsAdminView/, 'App.tsx must render PromotionsAdminView for owner');
  assert.match(appCode, /Display on Client Home/, 'PromotionsAdminView must have display toggle');
  assert.match(appCode, /Hide from Home/, 'PromotionsAdminView must support hiding promotions');
  assert.match(appCode, /handleRemove/, 'PromotionsAdminView must support removing promotions');
  assert.match(appCode, /vc-promo-strip/, 'BorrowerHomeView must render distinct VC-branded promotions');
  assert.match(appCode, /vc-promo-monogram/, 'VC promotions must include VC monogram badge');
  assert.match(appCode, /LOAN_OFFER_PRESET_AMOUNTS/, 'App.tsx must use LOAN_OFFER_PRESET_AMOUNTS');
  assert.match(appCode, /does not guarantee approval/i, 'Loan request modal must state no guaranteed approval');

  assert.match(cssCode, /\.vc-promo-strip/, 'paty-theme.css must style .vc-promo-strip');
  assert.match(cssCode, /\.bh-preset-chip/, 'paty-theme.css must style .bh-preset-chip');
  assert.match(cssCode, /\.promo-admin-grid/, 'paty-theme.css must style .promo-admin-grid');
});

test('Promotions SQL migration enforces strict RLS for owner management and active-client reads', () => {
  const sql = readFileSync(
    resolve(root, 'supabase/migrations/20261223150000_promotions.sql'),
    'utf8'
  );
  assert.match(sql, /create table if not exists public\.finance_promotions/i);
  assert.match(sql, /enable row level security/i);
  assert.match(sql, /revoke all on public\.finance_promotions from anon/i);
  assert.match(sql, /create policy promotions_owner_read/i);
  assert.match(sql, /create policy promotions_client_read/i);
  assert.match(sql, /is_active = true/i);
  assert.match(sql, /create policy promotions_owner_insert/i);
  assert.match(sql, /create policy promotions_owner_update/i);
  assert.match(sql, /create policy promotions_owner_delete/i);
  assert.match(sql, /finance_private\.is_owner\(\)/i);
});
