import type {Page} from './types.ts';

export type AppHistoryView = {
  __vmcNav: true;
  page: Page;
  overviewTab?: 'sheet';
  chosenClient: string;
  selectedLoanId: string | null;
  loansFilter: 'active' | 'closed';
  collectionDate: string;
};

const OWNER_PAGES: ReadonlyArray<Page> = [
  'overview',
  'clients',
  'loans',
  'collections',
  'questions',
  'promotions',
  'wallet',
  'reports',
  'settings'
];

const BORROWER_PAGES: ReadonlyArray<Page> = ['overview', 'loans', 'profile'];

export const DEFAULT_HISTORY_VIEW: AppHistoryView = {
  __vmcNav: true,
  page: 'overview',
  chosenClient: '',
  selectedLoanId: null,
  loansFilter: 'active',
  collectionDate: ''
};

/**
 * Normalizes navigation state to the canonical view shape stored in browser history,
 * ignoring modal-only selections on unrelated tabs and clamping disallowed role routes.
 */
export function normalizeHistoryView(
  input: {
    page: Page;
    overviewTab?: 'summary' | 'sheet';
    chosenClient?: string;
    selectedLoanId?: string | null;
    loansFilter?: 'active' | 'closed';
    collectionDate?: string;
  },
  owner: boolean
): AppHistoryView {
  const allowed = owner ? OWNER_PAGES : BORROWER_PAGES;
  const page = allowed.includes(input.page) ? input.page : 'overview';
  const showOverviewSheet = owner && page === 'overview' && input.overviewTab === 'sheet';

  return {
    __vmcNav: true,
    page,
    ...(showOverviewSheet ? {overviewTab: 'sheet' as const} : {}),
    chosenClient:
      owner && (page === 'loans' || page === 'reports')
        ? input.chosenClient || ''
        : '',
    selectedLoanId:
      !owner && page === 'loans' ? input.selectedLoanId ?? null : null,
    loansFilter:
      !owner && page === 'loans' && input.loansFilter === 'closed'
        ? 'closed'
        : 'active',
    collectionDate:
      owner && page === 'collections' ? input.collectionDate || '' : ''
  };
}

/**
 * Checks whether two history view snapshots represent the exact same screen state.
 */
export function areHistoryViewsEqual(
  a: AppHistoryView,
  b: AppHistoryView
): boolean {
  return (
    a.page === b.page &&
    (a.overviewTab === 'sheet') === (b.overviewTab === 'sheet') &&
    a.chosenClient === b.chosenClient &&
    a.selectedLoanId === b.selectedLoanId &&
    a.loansFilter === b.loansFilter &&
    a.collectionDate === b.collectionDate
  );
}

/**
 * Safely extracts an `AppHistoryView` from an arbitrary `window.history.state` value.
 */
export function readHistoryView(state: unknown): AppHistoryView | null {
  if (!state || typeof state !== 'object') return null;
  const raw = state as Record<string, unknown>;
  if (raw.__vmcNav !== true || typeof raw.page !== 'string') return null;
  const allPages: ReadonlyArray<string> = [...OWNER_PAGES, ...BORROWER_PAGES];
  if (!allPages.includes(raw.page)) return null;

  return {
    __vmcNav: true,
    page: raw.page as Page,
    ...(raw.page === 'overview' && raw.overviewTab === 'sheet'
      ? {overviewTab: 'sheet' as const}
      : {}),
    chosenClient: typeof raw.chosenClient === 'string' ? raw.chosenClient : '',
    selectedLoanId:
      typeof raw.selectedLoanId === 'string' ? raw.selectedLoanId : null,
    loansFilter: raw.loansFilter === 'closed' ? 'closed' : 'active',
    collectionDate:
      typeof raw.collectionDate === 'string' ? raw.collectionDate : ''
  };
}
