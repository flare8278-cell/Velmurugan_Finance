import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {
  areHistoryViewsEqual,
  DEFAULT_HISTORY_VIEW,
  normalizeHistoryView,
  readHistoryView
} from '../../src/historyNav.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '../..');

test('normalizeHistoryView scopes drill-down fields cleanly per role and page', () => {
  // On owner Clients tab, opening a modal sets chosenClient for that modal only and must not pollute history
  const clientsView = normalizeHistoryView(
    {
      page: 'clients',
      chosenClient: 'client-123',
      collectionDate: '2026-11-28',
      selectedLoanId: 'loan-1',
      loansFilter: 'closed'
    },
    true
  );
  assert.deepEqual(clientsView, {
    __vmcNav: true,
    page: 'clients',
    chosenClient: '',
    selectedLoanId: null,
    loansFilter: 'active',
    collectionDate: ''
  });

  // On owner Loans tab, client square box selection is preserved
  const ownerLoanBox = normalizeHistoryView(
    {
      page: 'loans',
      chosenClient: 'client-123',
      collectionDate: '2026-11-28'
    },
    true
  );
  assert.equal(ownerLoanBox.page, 'loans');
  assert.equal(ownerLoanBox.chosenClient, 'client-123');
  assert.equal(ownerLoanBox.collectionDate, '');

  // On owner Collections tab, date drawer selection is preserved
  const ownerCollectionsDate = normalizeHistoryView(
    {
      page: 'collections',
      chosenClient: 'client-123',
      collectionDate: '2026-11-28'
    },
    true
  );
  assert.equal(ownerCollectionsDate.page, 'collections');
  assert.equal(ownerCollectionsDate.collectionDate, '2026-11-28');
  assert.equal(ownerCollectionsDate.chosenClient, '');

  // On borrower view, disallowed owner routes fall back to overview (Home) and loan selection preserves active/closed filter
  const borrowerDisallowed = normalizeHistoryView({page: 'settings'}, false);
  assert.deepEqual(borrowerDisallowed, DEFAULT_HISTORY_VIEW);

  const borrowerLoanDetail = normalizeHistoryView(
    {
      page: 'loans',
      chosenClient: 'ignored',
      selectedLoanId: 'loan-99',
      loansFilter: 'closed'
    },
    false
  );
  assert.deepEqual(borrowerLoanDetail, {
    __vmcNav: true,
    page: 'loans',
    chosenClient: '',
    selectedLoanId: 'loan-99',
    loansFilter: 'closed',
    collectionDate: ''
  });
});

test('readHistoryView and areHistoryViewsEqual handle invalid states and equality checks', () => {
  assert.equal(readHistoryView(null), null);
  assert.equal(readHistoryView({page: 'loans'}), null);
  assert.equal(readHistoryView({__vmcNav: true, page: 'unknown'}), null);

  const parsed = readHistoryView({
    __vmcNav: true,
    page: 'collections',
    chosenClient: '',
    selectedLoanId: null,
    loansFilter: 'active',
    collectionDate: '2026-11-28'
  });
  assert.ok(parsed);
  assert.equal(parsed.page, 'collections');
  assert.equal(parsed.collectionDate, '2026-11-28');

  assert.equal(areHistoryViewsEqual(DEFAULT_HISTORY_VIEW, {...DEFAULT_HISTORY_VIEW}), true);
  assert.equal(areHistoryViewsEqual(DEFAULT_HISTORY_VIEW, parsed), false);
});

test('App.tsx wires browser pushState/popstate so back gesture returns to previous pages and Home', () => {
  const appCode = readFileSync(resolve(root, 'src/App.tsx'), 'utf8');
  assert.match(appCode, /normalizeHistoryView/);
  assert.match(appCode, /window\.history\.pushState/);
  assert.match(appCode, /window\.history\.replaceState/);
  assert.match(appCode, /addEventListener\('popstate'/);
});
