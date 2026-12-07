import {Fragment, useCallback, useEffect, useRef, useState} from 'react';
import type {FormEvent, ReactNode} from 'react';
import {Login, VerifyEmail, ErrorText} from './Auth';
import {ThemeToggle} from './ThemeToggle';
import {applyTheme, readStoredTheme, type ThemeScope} from './theme';
import {AdministratorPanel} from './AdministratorPanel';
import {ClientContactForm} from './ClientContactForm';
import {
  api,
  broadcastWorkspaceChange,
  businessDate,
  clearOtpChallenge,
  date,
  dateTimeIst,
  ensureFreshSession,
  getSessionStorageScope,
  hasStoredAuthSession,
  isAuthRejectionError,
  isTransientNetworkError,
  logout,
  money,
  readSessionIdentity,
  rpc,
  rpcRead,
  runWithAuthRetry,
  subscribeWorkspaceChanges,
  supabase,
  timeIst
} from './api';
import {VaultPanel, download} from './VaultPanel';
import {decryptWalletRecord, encryptWalletRecord} from './vault';
import {WALLET_AUTO_LOCK_MS, getWalletRemainingMs} from './vault';
import {
  PageIcon,
  OverviewIcon,
  LoansIcon,
  GiveMoneyIcon,
  GetMoneyIcon,
  ReceiptIcon,
  PlusIcon,
  RefreshIcon,
  CopyIcon,
  CheckIcon,
  XIcon,
  SearchIcon,
  UserIcon,
  PhoneIcon,
  ChevronRightIcon,
  ArrowRightIcon,
  LockIcon,
  ShieldIcon,
  SheetIcon,
  DownloadIcon,
  PrinterIcon,
  TrashIcon
} from './icons';
import {generateDocxArchive, downloadDocx} from './docxArchive';
import {
  buildOverviewCsv,
  buildOverviewExcelSheet,
  buildOverviewXlsx,
  downloadOverviewCsv,
  downloadOverviewXlsx,
  type OverviewSheetFilter,
  type OverviewSheetSort
} from './overviewSheet';
import {calculateMonthlyRateInstallments} from './installments';
import {
  allocateLoanInstallments,
  allocateLoanInterestCharges,
  buildReceiptHtml,
  estimateMonthlyInterestPaise,
  formatReceiptFilename,
  fromPaise,
  getExpectedInstallmentCount,
  getInstallmentReceipts,
  getInstallmentScheduledDueOnYmd,
  getInstallmentTotalRatePercent,
  getLoanPayments,
  getMonthlyInterestScheduledDueOnYmd,
  isFlatInstallmentLoan,
  isInstallmentLoan,
  isLegacyFlatTotalLoan,
  isLoanClosed,
  isMonthlyRateFlatInstallmentLoan,
  isSemimonthlyInstallmentLoan,
  partitionAndSortBorrowerLoans,
  previewInstallmentPaymentAllocation,
  sumMoney,
  summarizeBorrowerHome,
  summarizeClientLoanBoxes,
  summarizeDailyCollections,
  summarizePaymentLoanDueSchedule,
  toPaise
} from './borrowerLedger';
import {
  getPaymentClientOptions,
  getPaymentSelectableLoans,
  previewMonthlySplitPayment,
  resolveInitialPaymentSelection
} from './paymentSelection';
import {
  areHistoryViewsEqual,
  DEFAULT_HISTORY_VIEW,
  normalizeHistoryView,
  readHistoryView,
  type AppHistoryView
} from './historyNav';
import type {
  Client,
  InstallmentAllocation,
  InstallmentFrequency,
  InterestCharge,
  Loan,
  LoanInstallment,
  Payment,
  Profile,
  Question,
  Message,
  VaultItem,
  VaultRow,
  Workspace,
  Page
} from './types';

type Modal =
  | 'client'
  | 'edit_client'
  | 'loan'
  | 'edit_loan'
  | 'payment'
  | 'credentials'
  | 'question'
  | 'client_detail'
  | 'delete_client'
  | 'delete_loan'
  | 'purge_ledger'
  | null;

const labels: Record<Page, string> = {
  overview: 'Overview',
  clients: 'Clients',
  loans: 'Loans',
  collections: 'Collections',
  questions: 'Questions',
  wallet: 'Secret wallet',
  reports: 'Statements',
  settings: 'Settings & backups',
  profile: 'Profile'
};

const empty: Workspace = {
  clients: [],
  loans: [],
  payments: [],
  charges: [],
  installments: [],
  installment_allocations: [],
  archived_loans: [],
  queries: [],
  messages: [],
  refreshed_at: '',
  business_date: ''
};

const errorMessage = (e: unknown) =>
  e instanceof Error ? e.message : 'Unable to complete this operation.';

const avatarInitial = (name?: string, fallback = '?') =>
  (name?.trim()[0] || fallback).toUpperCase();

export function CopyButton({text, label = 'Copy'}: {text: string; label?: string}) {
  const [copied, setCopied] = useState(false);
  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback
    }
  };
  return (
    <button
      type="button"
      className={'copy-button ' + (copied ? 'copied' : '')}
      onClick={handleCopy}
      title={copied ? 'Copied to clipboard!' : `Copy ${label}`}
      aria-label={`Copy ${label}`}
    >
      {copied ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
      <span>{copied ? 'Copied!' : label}</span>
    </button>
  );
}

export default function App() {
  const [initialHistoryView] = useState<AppHistoryView>(
    () =>
      (typeof window !== 'undefined' && readHistoryView(window.history.state)) ||
      DEFAULT_HISTORY_VIEW
  );
  const [profile, setProfile] = useState<Profile | null>(null);
  const [initial, setInitial] = useState(true);
  const [sessionPresent, setSessionPresent] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [page, setPage] = useState<Page>(() => initialHistoryView.page);
  const [overviewTab, setOverviewTab] = useState<'summary' | 'sheet'>(() =>
    initialHistoryView.overviewTab === 'sheet' ? 'sheet' : 'summary'
  );
  const [data, setData] = useState<Workspace>(empty);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [syncStatus, setSyncStatus] = useState<'idle' | 'syncing' | 'synced' | 'offline' | 'error'>('idle');
  const [syncNotice, setSyncNotice] = useState('');
  const [mobile, setMobile] = useState(false);
  const [modal, setModal] = useState<Modal>(null);
  const [activeClient, setActiveClient] = useState<Client | null>(null);
  const [chosenClient, setChosenClient] = useState(
    () => initialHistoryView.chosenClient
  );
  const [chosenLoan, setChosenLoan] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [toast, setToast] = useState('');
  const [search, setSearch] = useState('');
  const [thread, setThread] = useState('');
  const [vaultRow, setVaultRow] = useState<VaultRow | null>(null);
  const [vaultKey, setVaultKey] = useState<CryptoKey | null>(null);
  const [vaultUnlockedAt, setVaultUnlockedAt] = useState<number | null>(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentInterestAmount, setPaymentInterestAmount] = useState('');
  const [paymentCapitalAmount, setPaymentCapitalAmount] = useState('');
  const [paymentClient, setPaymentClient] = useState('');
  const [paymentLoan, setPaymentLoan] = useState('');
  const [paymentDate, setPaymentDate] = useState(() => businessDate());
  const [showPaymentSchedule, setShowPaymentSchedule] = useState(false);
  const [loanTermsMode, setLoanTermsMode] = useState<'monthly_remaining_v1' | 'installment_flat_v2'>('monthly_remaining_v1');
  const [loanInstallmentFrequency, setLoanInstallmentFrequency] = useState<InstallmentFrequency>('monthly');
  const [loanAmountDraft, setLoanAmountDraft] = useState('');
  const [loanRateDraft, setLoanRateDraft] = useState('');
  const [loanMonthsDraft, setLoanMonthsDraft] = useState('12');
  const [loanDateDraft, setLoanDateDraft] = useState(() => businessDate());
  const [editLoanAmount, setEditLoanAmount] = useState('');
  const [editLoanRate, setEditLoanRate] = useState('');
  const [editLoanDate, setEditLoanDate] = useState('');
  const [selectedLoanId, setSelectedLoanId] = useState<string | null>(
    () => initialHistoryView.selectedLoanId
  );
  const [loansFilter, setLoansFilter] = useState<'active' | 'closed'>(
    () => initialHistoryView.loansFilter
  );
  const [collectionDate, setCollectionDate] = useState(
    () => initialHistoryView.collectionDate
  );
  const [togglingClientId, setTogglingClientId] = useState<string | null>(null);
  const [restoringLoanId, setRestoringLoanId] = useState<string | null>(null);
  const [clearedHistorySearch, setClearedHistorySearch] = useState('');
  const [detailNotice, setDetailNotice] = useState('');
  const [receipt, setReceipt] = useState<Payment | null>(null);
  const [driveUrl, setDriveUrl] = useState(() => {
    try {
      return typeof window !== 'undefined' ? window.localStorage.getItem('velmurugan-drive-url') || '' : '';
    } catch {
      return '';
    }
  });
  const [archiveDownloaded, setArchiveDownloaded] = useState(false);
  const [purgeInput, setPurgeInput] = useState('');
  const [purgeSafetyResult, setPurgeSafetyResult] = useState('');

  const requestId = useRef(crypto.randomUUID());
  const authEpoch = useRef(0);
  const profileRef = useRef<Profile | null>(null);
  const identityKeyRef = useRef('');
  const hasLoadedWorkspaceRef = useRef(false);
  const syncPromiseRef = useRef<Promise<void> | null>(null);
  const syncRerunRequestedRef = useRef(false);
  const profilePromiseRef = useRef<Promise<void> | null>(null);
  const lastSyncedAtRef = useRef(0);
  const savingRef = useRef(false);
  const sessionPresentRef = useRef(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const historySyncedRef = useRef(false);
  const applyingPopstateRef = useRef<AppHistoryView | null>(null);
  const canEnterWorkspaceRef = useRef(false);
  savingRef.current = saving;
  sessionPresentRef.current = sessionPresent;

  const notify = (message: string) => {
    setToast(message);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => {
      toastTimer.current = null;
      setToast('');
    }, 5000);
  };

  useEffect(() => {
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, []);

  const clearPaymentAmounts = useCallback(() => {
    setPaymentAmount('');
    setPaymentInterestAmount('');
    setPaymentCapitalAmount('');
  }, []);

  const clearPaymentDrafts = useCallback(() => {
    setPaymentClient('');
    setPaymentLoan('');
    setPaymentDate('');
    clearPaymentAmounts();
  }, [clearPaymentAmounts]);

  const owner = profile?.role === 'owner';
  const canEnterWorkspace = Boolean(profile && (owner ? profile.verified : profile.active));
  canEnterWorkspaceRef.current = canEnterWorkspace;
  const themeScope: ThemeScope =
    canEnterWorkspace || (initial && hasStoredAuthSession()) ? 'workspace' : 'auth';

  useEffect(() => {
    applyTheme(readStoredTheme(themeScope), {scope: themeScope, persist: false});
  }, [themeScope]);

  const resetPrivate = useCallback(() => {
    authEpoch.current++;
    historySyncedRef.current = false;
    applyingPopstateRef.current = null;
    hasLoadedWorkspaceRef.current = false;
    lastSyncedAtRef.current = 0;
    syncRerunRequestedRef.current = false;
    syncPromiseRef.current = null;
    setData(empty);
    setPage('overview');
    setOverviewTab('summary');
    setVaultKey(null);
    setVaultRow(null);
    setModal(null);
    setActiveClient(null);
    setDetailNotice('');
    setFormError('');
    setSelectedLoanId(null);
    setLoansFilter('active');
    setCollectionDate('');
    setReceipt(null);
    setArchiveDownloaded(false);
    setPurgeInput('');
    setPurgeSafetyResult('');
    setChosenClient('');
    setChosenLoan('');
    clearPaymentDrafts();
    setThread('');
    setLoadError('');
    setSyncStatus('idle');
    setSyncNotice('');
    setSearch('');
    setClearedHistorySearch('');
    setRestoringLoanId(null);
    if (typeof window !== 'undefined') {
      window.history.replaceState(DEFAULT_HISTORY_VIEW, '');
    }
  }, [clearPaymentDrafts]);

  const reload = useCallback(
    async (options?: {
      force?: boolean;
      background?: boolean;
      preloadedProfile?: Profile;
      expectedEpoch?: number;
    }): Promise<void> => {
      const force = options?.force ?? true;
      const background = options?.background ?? false;
      const expectedEpoch = options?.expectedEpoch ?? authEpoch.current;
      if (expectedEpoch !== authEpoch.current) return;

      if (!force && background && hasLoadedWorkspaceRef.current && Date.now() - lastSyncedAtRef.current < 8000) {
        return;
      }

      if (syncPromiseRef.current) {
        if (!force) return syncPromiseRef.current;
        syncRerunRequestedRef.current = true;
        try {
          await syncPromiseRef.current;
        } catch {}
        if (expectedEpoch !== authEpoch.current) return;
        return reload({force: false, background, expectedEpoch});
      }

      const task = (async () => {
        do {
          syncRerunRequestedRef.current = false;
          const runEpoch = authEpoch.current;
          if (!background || !hasLoadedWorkspaceRef.current) {
            setLoading(true);
            setLoadError('');
          }
          setSyncStatus('syncing');
          if (!background) setSyncNotice('');

          try {
            const p =
              options?.preloadedProfile ?? (await rpcRead<Profile>('finance_session_info'));
            options = options ? {...options, preloadedProfile: undefined} : undefined;
            if (runEpoch !== authEpoch.current) return;
            setProfile(p);
            profileRef.current = p;

            if ((p.role === 'owner' && !p.verified) || (p.role === 'client' && !p.active)) {
              setData(empty);
              hasLoadedWorkspaceRef.current = false;
              setVaultKey(null);
              setVaultRow(null);
              setSyncStatus('idle');
              return;
            }

            const vaultFetch =
              p.role === 'owner'
                ? runWithAuthRetry<VaultRow | null>(async () => {
                    const r = await supabase
                      .from('finance_vault_metadata')
                      .select('owner_id,envelope,updated_at')
                      .maybeSingle();
                    return {
                      data: (r.data as VaultRow | null) ?? null,
                      error: r.error
                        ? {message: r.error.message, code: r.error.code, status: r.status}
                        : null
                    };
                  }, true)
                : Promise.resolve(null);

            const [result, meta] = await Promise.all([
              rpcRead<Workspace>('finance_get_workspace'),
              vaultFetch
            ]);
            if (runEpoch !== authEpoch.current) return;

            setData(result);
            hasLoadedWorkspaceRef.current = true;
            lastSyncedAtRef.current = Date.now();
            setLoadError('');
            setSyncStatus('synced');
            setSyncNotice('');
            if (p.role === 'owner') {
              setVaultRow(meta as VaultRow | null);
            }
          } catch (e) {
            if (runEpoch !== authEpoch.current) return;
            if (isAuthRejectionError(e)) {
              setData(empty);
              hasLoadedWorkspaceRef.current = false;
              setVaultKey(null);
              setSyncStatus('error');
              setLoadError(errorMessage(e));
              const nextRefresh = async () => {
                const {session} = await ensureFreshSession(true);
                if (!session) {
                  setSessionPresent(false);
                  setProfile(null);
                  profileRef.current = null;
                  identityKeyRef.current = '';
                  resetPrivate();
                  return;
                }
                try {
                  const nextProfile = await rpcRead<Profile>('finance_session_info');
                  setProfile(nextProfile);
                  profileRef.current = nextProfile;
                } catch (err2) {
                  if (isAuthRejectionError(err2)) {
                    setSessionPresent(false);
                    setProfile(null);
                    profileRef.current = null;
                    identityKeyRef.current = '';
                    resetPrivate();
                    void logout();
                  }
                }
              };
              void nextRefresh();
              return;
            }

            const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
            const msg = offline
              ? 'You appear to be offline.'
              : errorMessage(e);
            setSyncStatus(offline ? 'offline' : 'error');
            setSyncNotice(msg);

            // Preserve last synced records and wallet key if data is already loaded on screen
            if (!hasLoadedWorkspaceRef.current) {
              setData(empty);
              setVaultKey(null);
              setLoadError(msg);
            } else {
              setLoadError('');
            }
          } finally {
            if (runEpoch === authEpoch.current) {
              setLoading(false);
            }
          }
        } while (syncRerunRequestedRef.current && expectedEpoch === authEpoch.current);
      })();

      syncPromiseRef.current = task;
      try {
        await task;
      } finally {
        if (syncPromiseRef.current === task) {
          syncPromiseRef.current = null;
        }
      }
    },
    [resetPrivate]
  );

  const refreshProfile = useCallback(
    async (options?: {force?: boolean}) => {
      const force = options?.force ?? false;
      if (profilePromiseRef.current && !force) {
        return profilePromiseRef.current;
      }

      const task = (async () => {
        const startEpoch = authEpoch.current;
        let resolvedSession = false;
        try {
          const {session, error: sessionError} = await ensureFreshSession(false);
          if (startEpoch !== authEpoch.current) return;

          if (!session) {
            const storedExists = hasStoredAuthSession();
            if (storedExists && sessionError && isTransientNetworkError(sessionError)) {
              setSessionPresent(true);
              if (profileRef.current && hasLoadedWorkspaceRef.current) {
                setSyncStatus(
                  typeof navigator !== 'undefined' && navigator.onLine === false
                    ? 'offline'
                    : 'error'
                );
                setSyncNotice('Connection lost. Retrying session sync automatically.');
              } else {
                setProfileError(
                  'Unable to reach server to restore your session. Check your connection and try again.'
                );
              }
              return;
            }

            setSessionPresent(false);
            setProfile(null);
            profileRef.current = null;
            identityKeyRef.current = '';
            setProfileError('');
            resetPrivate();
            return;
          }

          resolvedSession = true;
          const ident = readSessionIdentity(session);
          const nextIdentityKey = ident ? `${ident.userId}:${ident.sessionId}` : '';

          if (
            !force &&
            profileRef.current &&
            nextIdentityKey &&
            identityKeyRef.current === nextIdentityKey &&
            (profileRef.current.role === 'client'
              ? profileRef.current.active
              : profileRef.current.verified)
          ) {
            setSessionPresent(true);
            setProfileError('');
            await reload({force: false, background: true, expectedEpoch: authEpoch.current});
            return;
          }

          const epoch = ++authEpoch.current;
          setSessionPresent(true);
          setProfileError('');

          const p = await rpcRead<Profile>('finance_session_info');
          if (epoch !== authEpoch.current) return;

          identityKeyRef.current = nextIdentityKey;
          setProfile(p);
          profileRef.current = p;

          if (p.role === 'owner' && p.verified) {
            clearOtpChallenge();
          }

          if (p.role === 'client' ? p.active : p.verified) {
            await reload({force: true, preloadedProfile: p, expectedEpoch: epoch});
          } else {
            hasLoadedWorkspaceRef.current = false;
            setData(empty);
            setVaultKey(null);
            setVaultRow(null);
          }
        } catch (e) {
          const transient = isTransientNetworkError(e);
          if (profileRef.current && !isAuthRejectionError(e) && transient) {
            setSyncStatus(
              typeof navigator !== 'undefined' && navigator.onLine === false
                ? 'offline'
                : 'error'
            );
            setSyncNotice(errorMessage(e));
            return;
          }
          if (!resolvedSession && hasStoredAuthSession() && transient) {
            setSessionPresent(true);
            setProfileError(errorMessage(e));
            return;
          }
          setProfile(null);
          profileRef.current = null;
          identityKeyRef.current = '';
          resetPrivate();
          setProfileError(errorMessage(e));
        } finally {
          setInitial(false);
        }
      })();

      profilePromiseRef.current = task;
      try {
        await task;
      } finally {
        if (profilePromiseRef.current === task) {
          profilePromiseRef.current = null;
        }
      }
    },
    [reload, resetPrivate]
  );

  const signOut = useCallback(async () => {
    authEpoch.current++;
    identityKeyRef.current = '';
    profilePromiseRef.current = null;
    try {
      if (typeof window !== 'undefined') window.localStorage.removeItem('velmurugan-drive-url');
    } catch {}
    setDriveUrl('');
    resetPrivate();
    setProfile(null);
    profileRef.current = null;
    setSessionPresent(false);
    setProfileError('');
    await logout();
  }, [resetPrivate]);

  useEffect(() => {
    void refreshProfile({force: true});
    const {
      data: {subscription}
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT' || !session) {
        // Guard against an unrelated sessionStorage tab signing out via BroadcastChannel
        if (getSessionStorageScope() === 'session' && hasStoredAuthSession()) {
          setTimeout(() => {
            void refreshProfile();
          }, 0);
          return;
        }
        authEpoch.current++;
        identityKeyRef.current = '';
        profilePromiseRef.current = null;
        resetPrivate();
        setProfile(null);
        profileRef.current = null;
        setSessionPresent(false);
        setProfileError('');
        setInitial(false);
      } else if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
        // Defer async work cleanly and re-validate against this tab's own storage
        setTimeout(() => {
          void refreshProfile();
        }, 0);
      }
    });
    return () => subscription.unsubscribe();
  }, [refreshProfile, resetPrivate]);

  useEffect(() => {
    if (profile && !owner && !['overview', 'loans', 'profile'].includes(page)) {
      setPage('overview');
    }
  }, [profile, owner, page]);

  const currentHistoryView = normalizeHistoryView(
    {page, overviewTab, chosenClient, selectedLoanId, loansFilter, collectionDate},
    owner
  );
  const currentHistoryViewRef = useRef(currentHistoryView);
  currentHistoryViewRef.current = currentHistoryView;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = (event: PopStateEvent) => {
      if (!canEnterWorkspaceRef.current) return;
      const currentOwner = profileRef.current?.role === 'owner';
      const parsed = readHistoryView(event.state) || DEFAULT_HISTORY_VIEW;
      const nextView = normalizeHistoryView(parsed, currentOwner);
      const prevView = currentHistoryViewRef.current;

      applyingPopstateRef.current = nextView;
      setMobile(false);
      setModal(null);
      setActiveClient(null);
      setReceipt(null);
      setFormError('');
      setPage(nextView.page);
      setOverviewTab(nextView.overviewTab === 'sheet' ? 'sheet' : 'summary');
      setChosenClient(nextView.chosenClient);
      setSelectedLoanId(nextView.selectedLoanId);
      setLoansFilter(nextView.loansFilter);
      setCollectionDate(nextView.collectionDate);

      if (
        prevView.page !== nextView.page ||
        (prevView.overviewTab === 'sheet') !== (nextView.overviewTab === 'sheet') ||
        prevView.chosenClient !== nextView.chosenClient ||
        prevView.selectedLoanId !== nextView.selectedLoanId
      ) {
        window.scrollTo({top: 0, behavior: 'auto'});
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!canEnterWorkspace) {
      historySyncedRef.current = false;
      applyingPopstateRef.current = null;
      return;
    }

    const normalized = normalizeHistoryView(
      {page, overviewTab, chosenClient, selectedLoanId, loansFilter, collectionDate},
      owner
    );
    const needsClamp =
      normalized.page !== page ||
      (normalized.overviewTab === 'sheet' ? 'sheet' : 'summary') !== overviewTab ||
      (owner &&
        (normalized.page === 'loans' || normalized.page === 'reports') &&
        normalized.chosenClient !== chosenClient) ||
      (!owner &&
        normalized.page === 'loans' &&
        normalized.selectedLoanId !== selectedLoanId) ||
      (!owner &&
        normalized.page === 'loans' &&
        normalized.loansFilter !== loansFilter) ||
      (owner &&
        normalized.page === 'collections' &&
        normalized.collectionDate !== collectionDate);

    if (needsClamp) {
      if (normalized.page !== page) setPage(normalized.page);
      const nextTab = normalized.overviewTab === 'sheet' ? 'sheet' : 'summary';
      if (nextTab !== overviewTab) setOverviewTab(nextTab);
      if (
        owner &&
        (normalized.page === 'loans' || normalized.page === 'reports') &&
        normalized.chosenClient !== chosenClient
      ) {
        setChosenClient(normalized.chosenClient);
      }
      if (
        !owner &&
        normalized.page === 'loans' &&
        normalized.selectedLoanId !== selectedLoanId
      ) {
        setSelectedLoanId(normalized.selectedLoanId);
      }
      if (
        !owner &&
        normalized.page === 'loans' &&
        normalized.loansFilter !== loansFilter
      ) {
        setLoansFilter(normalized.loansFilter);
      }
      if (
        owner &&
        normalized.page === 'collections' &&
        normalized.collectionDate !== collectionDate
      ) {
        setCollectionDate(normalized.collectionDate);
      }
      return;
    }

    if (applyingPopstateRef.current) {
      if (areHistoryViewsEqual(normalized, applyingPopstateRef.current)) {
        applyingPopstateRef.current = null;
      }
      return;
    }

    const currentTop = readHistoryView(window.history.state);
    if (!historySyncedRef.current) {
      historySyncedRef.current = true;
      if (!currentTop || !areHistoryViewsEqual(currentTop, normalized)) {
        window.history.replaceState(normalized, '');
      }
      return;
    }

    if (!currentTop) {
      window.history.replaceState(normalized, '');
    } else if (!areHistoryViewsEqual(currentTop, normalized)) {
      window.history.pushState(normalized, '');
    }
  }, [
    canEnterWorkspace,
    owner,
    page,
    overviewTab,
    chosenClient,
    selectedLoanId,
    loansFilter,
    collectionDate
  ]);

  useEffect(() => {
    if (!vaultKey) {
      setVaultUnlockedAt(null);
      return;
    }

    const unlockedAt = Date.now();
    setVaultUnlockedAt(unlockedAt);

    const lockFromExpiry = () => {
      setVaultKey(null);
      setVaultUnlockedAt(null);
      notify('Secret wallet locked automatically 10 minutes after unlocking.');
    };

    const remainingMs = getWalletRemainingMs(unlockedAt, Date.now(), WALLET_AUTO_LOCK_MS);
    const hardTimer = setTimeout(lockFromExpiry, remainingMs);

    const checkExpiry = () => {
      if (getWalletRemainingMs(unlockedAt, Date.now(), WALLET_AUTO_LOCK_MS) <= 0) {
        lockFromExpiry();
      }
    };
    const expiryPoll = setInterval(checkExpiry, 15 * 1000);
    const onVisibility = () => {
      if (document.hidden) {
        setVaultKey(null);
        setVaultUnlockedAt(null);
        notify('Secret wallet locked for privacy.');
      } else {
        checkExpiry();
      }
    };

    window.addEventListener('focus', checkExpiry);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearTimeout(hardTimer);
      clearInterval(expiryPoll);
      window.removeEventListener('focus', checkExpiry);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [vaultKey]);

  useEffect(() => {
    const onVisibleSync = () => {
      if (!document.hidden && canEnterWorkspaceRef.current) {
        void reload({force: false, background: true});
      }
    };
    document.addEventListener('visibilitychange', onVisibleSync);
    return () => document.removeEventListener('visibilitychange', onVisibleSync);
  }, [reload]);

  useEffect(() => {
    const onFocus = () => {
      if (canEnterWorkspaceRef.current && !document.hidden) {
        void reload({force: false, background: true});
      }
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted && canEnterWorkspaceRef.current) {
        void reload({force: true, background: true});
      }
    };
    const onOnline = () => {
      if (!profileRef.current && sessionPresentRef.current) {
        void refreshProfile({force: true});
      } else if (canEnterWorkspaceRef.current) {
        void reload({force: true, background: true});
      }
    };
    const onOffline = () => {
      if (canEnterWorkspaceRef.current) {
        setSyncStatus('offline');
        setSyncNotice('You are offline. Changes will sync when reconnected.');
      }
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    const unsubscribeBroadcast = subscribeWorkspaceChanges(() => {
      if (canEnterWorkspaceRef.current) {
        void reload({force: true, background: true});
      }
    });
    const autoSyncTimer = setInterval(() => {
      if (
        canEnterWorkspaceRef.current &&
        !document.hidden &&
        !savingRef.current &&
        (typeof navigator === 'undefined' || navigator.onLine !== false) &&
        Date.now() - lastSyncedAtRef.current >= 25_000
      ) {
        void reload({force: false, background: true});
      }
    }, 30_000);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      unsubscribeBroadcast();
      clearInterval(autoSyncTimer);
    };
  }, [reload, refreshProfile]);

  useEffect(() => {
    const closeOnEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobile(false);
        if (receipt) {
          setReceipt(null);
          return;
        }
        if (!saving) {
          setModal(null);
          setActiveClient(null);
          setDetailNotice('');
          setFormError('');
          clearPaymentDrafts();
        }
      }
    };
    window.addEventListener('keydown', closeOnEsc);
    return () => window.removeEventListener('keydown', closeOnEsc);
  }, [saving, receipt, clearPaymentDrafts]);

  function open(kind: Modal, client = '', loan = '') {
    setFormError('');
    setDetailNotice('');
    if (kind !== 'payment') {
      setChosenClient(client);
    }
    setChosenLoan(loan);
    setLoanTermsMode('monthly_remaining_v1');
    setLoanInstallmentFrequency('monthly');
    setLoanAmountDraft('');
    setLoanRateDraft('');
    setLoanMonthsDraft('12');
    setLoanDateDraft(data.business_date || businessDate());
    const initialPayment = resolveInitialPaymentSelection(data.loans, client, loan);
    setPaymentClient(initialPayment.clientId);
    setPaymentLoan(initialPayment.loanId);
    setPaymentDate(data.business_date || businessDate());
    setShowPaymentSchedule(false);
    clearPaymentAmounts();
    requestId.current = crypto.randomUUID();
    setModal(kind);
  }

  function openDetail(c: Client) {
    setFormError('');
    setDetailNotice('');
    setActiveClient(c);
    setChosenClient(c.id);
    setModal('client_detail');
  }

  function openEditLoan(l: Loan) {
    setFormError('');
    setDetailNotice('');
    setActiveClient(null);
    setChosenClient(l.client_id);
    setChosenLoan(l.id);
    setEditLoanAmount(String(l.original_principal));
    setEditLoanRate(String(l.monthly_rate));
    setEditLoanDate(l.disbursed_on);
    setModal('edit_loan');
  }

  function close() {
    setModal(null);
    setActiveClient(null);
    setDetailNotice('');
    clearPaymentDrafts();
    setFormError('');
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    const f = new FormData(e.currentTarget);
    setSaving(true);
    setFormError('');
    try {
      if (modal === 'client') {
        await rpc('finance_create_client', {
          p_code: f.get('code'),
          p_name: f.get('name'),
          p_phone: f.get('phone') || '',
          p_address: f.get('address') || '',
          p_work: f.get('work') || ''
        });
        notify('Client saved to Supabase.');
      } else if (modal === 'edit_client') {
        await rpc('finance_update_client', {
          p_client: chosenClient,
          p_name: f.get('name'),
          p_phone: f.get('phone') || '',
          p_address: f.get('address') || '',
          p_work: f.get('work') || ''
        });
        notify('Client record updated.');
        if (activeClient && activeClient.id === chosenClient) {
          setActiveClient({
            ...activeClient,
            name: String(f.get('name') || activeClient.name),
            phone: String(f.get('phone') || ''),
            address: String(f.get('address') || ''),
            work: String(f.get('work') || '')
          });
        }
      } else if (modal === 'edit_loan') {
        const targetLoan = loan(chosenLoan);
        if (!targetLoan) {
          throw Error('Select a loan first.');
        }
        const effectiveBizDate = data.business_date || businessDate();
        const isInst = isInstallmentLoan(targetLoan);
        const isFlatV2 = isMonthlyRateFlatInstallmentLoan(targetLoan);
        const loanPaymentsList = getLoanPayments(targetLoan.id, data.payments);
        const capitalRateLocked = isInst && (!isFlatV2 || loanPaymentsList.length > 0);
        const capitalPaidPaise = Math.max(
          0,
          toPaise(targetLoan.original_principal) - toPaise(targetLoan.balance.principal)
        );
        const earliestPayDate =
          loanPaymentsList.length > 0
            ? loanPaymentsList.reduce(
                (min, p) => (p.paid_on < min ? p.paid_on : min),
                loanPaymentsList[0].paid_on
              )
            : '';
        const newAmount = capitalRateLocked
          ? Number(targetLoan.original_principal)
          : Number(editLoanAmount !== '' ? editLoanAmount : targetLoan.original_principal);
        const newRate = capitalRateLocked
          ? Number(targetLoan.monthly_rate)
          : Number(editLoanRate !== '' ? editLoanRate : targetLoan.monthly_rate);
        const newDate = String(editLoanDate || targetLoan.disbursed_on).trim();
        if (!Number.isFinite(newAmount) || newAmount <= 0 || newAmount > 100000000) {
          throw Error('Enter a valid capital amount.');
        }
        if (toPaise(newAmount) < capitalPaidPaise) {
          throw Error(
            `Capital cannot be less than already repaid principal (${money(fromPaise(capitalPaidPaise))}).`
          );
        }
        if (!Number.isFinite(newRate) || newRate < 0 || newRate > 100) {
          throw Error('Enter a valid monthly interest rate between 0% and 100%.');
        }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(newDate) || newDate > effectiveBizDate) {
          throw Error('Select a valid loan date on or before today.');
        }
        if (earliestPayDate && newDate > earliestPayDate) {
          throw Error(
            `Loan date cannot be after an existing payment date (${date(earliestPayDate)}).`
          );
        }
        await rpc('finance_update_loan_record', {
          p_loan: chosenLoan,
          p_amount: newAmount,
          p_rate: newRate,
          p_date: newDate
        });
        notify('Loan record updated in Supabase.');
      } else if (modal === 'delete_client') {
        await rpc('finance_delete_client_history', {
          p_client: chosenClient
        });
        notify('Client and entire loan history permanently deleted.');
        setActiveClient(null);
        setChosenClient('');
        setChosenLoan('');
      } else if (modal === 'delete_loan') {
        const targetLoan = loan(chosenLoan);
        if (!targetLoan || !isLoanClosed(targetLoan)) {
          setFormError(
            'Settle the remaining balance to ₹0.00 before deleting this loan to cleared history.'
          );
          setSaving(false);
          return;
        }
        await rpc('finance_archive_cleared_loan', {
          p_loan: chosenLoan
        });
        notify('Cleared loan moved from client dashboard to Settings → History of cleared loans.');
        setChosenLoan('');
      } else if (modal === 'purge_ledger') {
        if (purgeInput.trim() !== 'PURGE-VELMURUGAN-FINANCE') {
          setFormError('Please type exact confirmation phrase: PURGE-VELMURUGAN-FINANCE');
          setSaving(false);
          return;
        }
        await rpc('finance_purge_ledger', {
          p_confirmation: 'PURGE-VELMURUGAN-FINANCE'
        });
        setPurgeSafetyResult(
          `Permanent ledger purge completed. Admin owner account (${profile?.email || 'owner'}), system security policies, and audit configurations preserved. All customer accounts and loans erased.`
        );
        notify('Ledger permanently purged.');
        setPurgeInput('');
        setChosenClient('');
        setChosenLoan('');
        setCollectionDate('');
        setSelectedLoanId(null);
        setThread('');
      } else if (modal === 'loan') {
        if (loanTermsMode === 'installment_flat_v2') {
          await rpc('finance_disburse_installments_v2', {
            p_request: requestId.current,
            p_client: f.get('client'),
            p_amount: Number(f.get('amount')),
            p_rate: Number(f.get('rate')),
            p_date: f.get('date'),
            p_months: Number(f.get('months')),
            p_frequency: loanInstallmentFrequency,
            p_terms_approved: f.get('approve') === 'on'
          });
          notify('Installment loan and frozen schedule saved to Supabase.');
        } else {
          await rpc('finance_disburse', {
            p_request: requestId.current,
            p_client: f.get('client'),
            p_amount: Number(f.get('amount')),
            p_rate: Number(f.get('rate')),
            p_date: f.get('date'),
            p_terms_approved: f.get('approve') === 'on'
          });
          notify('Loan saved to Supabase.');
        }
      } else if (modal === 'payment') {
        const effectiveBizDate = data.business_date || businessDate();
        const paidOnDate = String(f.get('date') || paymentDate || effectiveBizDate).trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOnDate)) {
          throw Error('Select a valid payment date.');
        }
        if (paidOnDate > effectiveBizDate) {
          throw Error('Payment date cannot be in the future.');
        }
        if (selectedPaymentLoan && paidOnDate < selectedPaymentLoan.disbursed_on) {
          throw Error(
            `Payment date cannot be before loan disbursement date (${date(
              selectedPaymentLoan.disbursed_on
            )}).`
          );
        }
        if (selectedPaymentLoan && !selectedPaymentIsInstallment) {
          if (monthlySplitPreview.validationError) {
            throw Error(monthlySplitPreview.validationError);
          }
          const interestPaid = fromPaise(monthlySplitPreview.interestPaise);
          const principalPaid = fromPaise(monthlySplitPreview.principalPaise);
          const result = await rpc<Payment>('finance_record_monthly_split_payment', {
            p_request: requestId.current,
            p_loan: f.get('loan'),
            p_interest_paid: interestPaid,
            p_principal_paid: principalPaid,
            p_date: paidOnDate,
            p_method: f.get('method'),
            p_reference: f.get('reference') || ''
          });
          setReceipt(result);
          notify(
            `Payment saved for ${date(paidOnDate)} (Interest ${money(interestPaid)}, Capital ${money(principalPaid)}).`
          );
        } else {
          const result = await rpc<Payment>('finance_record_payment', {
            p_request: requestId.current,
            p_loan: f.get('loan'),
            p_amount: Number(f.get('amount')),
            p_date: paidOnDate,
            p_method: f.get('method'),
            p_reference: f.get('reference') || ''
          });
          setReceipt(result);
          notify(`Payment saved for ${date(paidOnDate)}. Interest cleared before capital.`);
        }
      } else if (modal === 'credentials') {
        if (!vaultKey)
          throw Error('Unlock the secret wallet before creating or resetting a password.');
        const c = data.clients.find(c => c.id === chosenClient);
        if (!c) throw Error('Client not found.');
        const password = String(f.get('password'));

        const existingItem = await runWithAuthRetry<VaultItem | null>(async () => {
          const res = await supabase
            .from('finance_vault_items')
            .select('client_id,envelope')
            .eq('client_id', c.id)
            .maybeSingle();
          return {
            data: (res.data as VaultItem | null) ?? null,
            error: res.error
              ? {message: res.error.message, code: res.error.code, status: res.status}
              : null
          };
        }, true);

        let existingRecord: Record<string, unknown> = {};
        if (existingItem) {
          let decrypted: unknown;
          try {
            decrypted = await decryptWalletRecord(
              vaultKey,
              c.id,
              (existingItem as VaultItem).envelope
            );
          } catch {
            throw Error(
              'Could not decrypt existing wallet record for this client. Password setup aborted to preserve existing notes.'
            );
          }
          if (!decrypted || typeof decrypted !== 'object' || Array.isArray(decrypted)) {
            throw Error(
              'Existing wallet record format is invalid. Password setup aborted to preserve existing notes.'
            );
          }
          existingRecord = decrypted as Record<string, unknown>;
        }

        const submittedNotes = String(f.get('notes') || '');
        const priorNotes =
          typeof existingRecord.notes === 'string' ? existingRecord.notes : '';
        const notes = submittedNotes.trim() ? submittedNotes : priorNotes;
        const altPhone = c.alternate_phone || '';

        const record: Record<string, unknown> = {
          ...existingRecord,
          customer_id: c.customer_code,
          name: c.name,
          phone: c.phone,
          ...(altPhone || 'alternate_phone' in existingRecord
            ? {alternate_phone: altPhone}
            : {}),
          password,
          notes
        };

        await api(c.auth_user_id ? 'reset-client-password' : 'provision-client', {
          client_id: c.id,
          password,
          envelope: await encryptWalletRecord(vaultKey, c.id, record)
        });
        notify('Client login saved. Credentials are encrypted in your wallet.');
      } else if (modal === 'question') {
        await rpc('finance_ask_question', {
          p_client: owner ? f.get('client') : profile!.client_id,
          p_subject: f.get('subject'),
          p_body: f.get('body')
        });
        notify('Question saved.');
      }
      setModal(null);
      clearPaymentDrafts();
      await reload({force: true});
      broadcastWorkspaceChange();
    } catch (e) {
      setFormError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  if (initial) {
    return (
      <div className="center-page">
        <div className="spinner" />
        <p>Connecting securely…</p>
      </div>
    );
  }

  if (!sessionPresent) {
    return <Login onSuccess={() => refreshProfile({force: true})} />;
  }

  if (!profile) {
    return (
      <div className="center-page">
        <section className="login-card">
          <h2>Account access</h2>
          <ErrorText
            message={profileError || 'This login is not linked to a finance account.'}
          />
          <div style={{display: 'flex', gap: 10, marginTop: 16}}>
            <button
              type="button"
              className="button secondary"
              onClick={() => void refreshProfile({force: true})}
            >
              Try again
            </button>
            <button
              type="button"
              className="button secondary"
              onClick={() => void signOut()}
            >
              Sign out
            </button>
          </div>
        </section>
      </div>
    );
  }

  if (owner && !profile.verified) {
    return (
      <VerifyEmail
        profile={profile}
        onSuccess={() => refreshProfile({force: true})}
        onLogout={signOut}
      />
    );
  }

  if (!owner && !profile.active) {
    return (
      <div className="center-page">
        <section className="login-card">
          <h2>Account inactive</h2>
          <p className="fine">
            This client account is currently marked inactive by the financer.
            Please reach out directly to check access or discuss your account.
          </p>
          <button
            type="button"
            className="button secondary"
            onClick={() => void signOut()}
          >
            Sign out
          </button>
        </section>
      </div>
    );
  }

  const pages: Page[] = owner
    ? [
        'overview',
        'clients',
        'loans',
        'collections',
        'questions',
        'wallet',
        'reports',
        'settings'
      ]
    : ['overview', 'loans', 'profile'];

  const searchLower = search.trim().toLowerCase();
  const visibleClients = data.clients.filter(
    c =>
      !searchLower ||
      c.name.toLowerCase().includes(searchLower) ||
      c.customer_code.toLowerCase().includes(searchLower) ||
      c.phone.toLowerCase().includes(searchLower) ||
      (c.alternate_phone || '').toLowerCase().includes(searchLower)
  );

  const client = (id: string) => data.clients.find(c => c.id === id);
  const loan = (id: string) => data.loans.find(l => l.id === id);

  const downloadReceiptFile = (p: Payment) => {
    const paymentLoan = loan(p.loan_id);
    const paymentClient =
      client(paymentLoan?.client_id || '') || (owner ? undefined : data.clients[0]);
    const html = buildReceiptHtml(
      p,
      paymentLoan,
      paymentClient,
      data.installment_allocations || []
    );
    const filename = formatReceiptFilename(p);
    const blob = new Blob([html], {type: 'text/html;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const totals = {
    capital: sumMoney(data.loans.map(l => l.balance.principal)),
    interest: sumMoney(data.loans.map(l => l.balance.interest)),
    monthly: fromPaise(
      data.loans.reduce((n, l) => {
        if (isInstallmentLoan(l)) {
          const instLedger = allocateLoanInstallments(
            l,
            data.installments || [],
            data.business_date || businessDate()
          );
          return n + instLedger.upcomingInterestEstimatePaise;
        }
        const mLedger = allocateLoanInterestCharges(
          l,
          data.charges || [],
          data.payments || [],
          data.business_date || businessDate()
        );
        return n + mLedger.upcomingInterestEstimatePaise;
      }, 0)
    )
  };

  const paymentClientOptions = getPaymentClientOptions(
    data.clients,
    data.loans,
    paymentClient
  );
  const visiblePaymentLoans = getPaymentSelectableLoans(data.loans, paymentClient);
  const effectivePaymentLoan = visiblePaymentLoans.some(l => l.id === paymentLoan)
    ? paymentLoan
    : '';
  const selectedPaymentLoan = effectivePaymentLoan
    ? loan(effectivePaymentLoan)
    : undefined;
  const selectedPaymentInstallments = selectedPaymentLoan
    ? (data.installments || []).filter(i => i.loan_id === selectedPaymentLoan.id)
    : [];
  const selectedPaymentIsInstallment =
    Boolean(selectedPaymentLoan && isInstallmentLoan(selectedPaymentLoan));
  const selectedInstallmentPreview = selectedPaymentIsInstallment
    ? previewInstallmentPaymentAllocation(selectedPaymentInstallments, paymentAmount)
    : null;
  const monthlySplitPreview = previewMonthlySplitPayment(
    selectedPaymentLoan,
    paymentInterestAmount,
    paymentCapitalAmount
  );
  const requestedPaymentPaise = Math.max(0, toPaise(paymentAmount));
  const availableInterestPaise = Math.max(
    0,
    toPaise(selectedPaymentLoan?.balance.interest || 0)
  );
  const availablePrincipalPaise = Math.max(
    0,
    toPaise(selectedPaymentLoan?.balance.principal || 0)
  );
  const interestPortionPaise = selectedInstallmentPreview
    ? selectedInstallmentPreview.interestPaise
    : monthlySplitPreview.interestPaise;
  const capitalPortionPaise = selectedInstallmentPreview
    ? selectedInstallmentPreview.principalPaise
    : Math.min(availablePrincipalPaise, monthlySplitPreview.principalPaise);
  const interestPortion = fromPaise(interestPortionPaise);
  const capitalPortion = fromPaise(capitalPortionPaise);
  const selectedPaymentMax = selectedPaymentLoan
    ? fromPaise(
        toPaise(
          selectedPaymentIsInstallment
            ? selectedPaymentLoan.balance.max_payment ??
                fromPaise(selectedInstallmentPreview?.maxPaymentPaise || 0)
            : selectedPaymentLoan.balance.total || 0
        )
      )
    : 0;

  function transactionTable(payments: Payment[]) {
    return (
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Payment</th>
              {owner && <th>Client</th>}
              <th>Amount</th>
              <th>Interest</th>
              <th>Capital</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {payments.map(p => (
              <tr key={p.id}>
                <td>
                  <strong>{p.id.slice(0, 8).toUpperCase()}</strong>
                  <small>
                    {date(p.paid_on)} · {p.method}
                  </small>
                </td>
                {owner && <td>{client(loan(p.loan_id)?.client_id || '')?.name || '—'}</td>}
                <td>{money(p.amount)}</td>
                <td>{money(p.interest_paid)}</td>
                <td>{money(p.principal_paid)}</td>
                <td>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => setReceipt(p)}
                  >
                    <ReceiptIcon size={13} /> Receipt
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!payments.length && <p className="empty">No payments recorded.</p>}
      </div>
    );
  }

  return (
    <div className={'app-shell ' + (!owner ? 'borrower-shell' : '')}>
      <aside className={'sidebar ' + (mobile ? 'open' : '')}>
        <a
          className="brand"
          href="#"
          onClick={e => {
            e.preventDefault();
            setPage('overview');
            setOverviewTab('summary');
            setMobile(false);
          }}
        >
          <span className="brand-mark">V</span>
          <span className="brand-text">
            <span className="brand-title">
              Velmurugan <b className="gold">Capital</b>
            </span>
            <small className="brand-subtitle">EST. 2026 · CLEAR ACCOUNTS</small>
          </span>
        </a>
        <div className="business-switch">
          <span className="avatar gold-avatar">
            {owner ? 'VC' : avatarInitial(data.clients[0]?.name, 'C')}
          </span>
          <div className="business-switch-text">
            <strong>Velmurugan Capital</strong>
            <small>{owner ? 'Active ledger' : 'Personal view'}</small>
          </div>
        </div>
        <p className="nav-label">{owner ? 'MAIN WORKSPACE' : 'CLIENT PORTAL'}</p>
        <nav>
          {pages.map(p => (
            <button
              type="button"
              key={p}
              className={'nav-item ' + (page === p ? 'active' : '')}
              onClick={() => {
                setPage(p);
                if (p === 'overview') {
                  setOverviewTab('summary');
                }
                setMobile(false);
                if (owner && (p === 'loans' || p === 'reports')) {
                  setChosenClient('');
                }
                if (owner && p === 'collections') {
                  setCollectionDate('');
                }
                setSelectedLoanId(null);
                setLoansFilter('active');
                setReceipt(null);
                setSearch('');
              }}
              aria-current={page === p ? 'page' : undefined}
            >
              <span>
                <PageIcon page={p} size={18} />
              </span>
              {!owner && p === 'overview' ? 'Home' : labels[p]}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-note">
            <strong>A little clarity, every day.</strong>
            Every balance comes from your secure account records.
          </div>
          <div className="sidebar-user">
            <span className="avatar gold-avatar">
              {owner ? 'VC' : avatarInitial(data.clients[0]?.name, 'C')}
            </span>
            <div>
              <strong>{owner ? 'Financer' : data.clients[0]?.name || 'Client'}</strong>
              <small>{owner ? 'Verified access' : 'Private client access'}</small>
            </div>
          </div>
        </div>
      </aside>
      {mobile && (
        <button
          type="button"
          className="scrim"
          aria-label="Close menu"
          onClick={() => setMobile(false)}
        />
      )}
      <div className="main-shell">
        <header className="topbar">
          <button
            type="button"
            className="menu-toggle"
            aria-label="Open workspace menu"
            aria-expanded={mobile}
            onClick={() => setMobile(!mobile)}
          >
            ☰
          </button>
          <div>
            Workspace <span>/ {!owner && page === 'overview' ? 'Home' : labels[page]}</span>
          </div>
          <div className="topbar-actions">
            <span className="date-label">{date(data.business_date || businessDate())}</span>
            <ThemeToggle compact scope="workspace" />
            <button
              type="button"
              className="text-button"
              disabled={loading}
              onClick={() => void reload()}
            >
              <RefreshIcon size={14} className={loading ? 'spin' : ''} />{' '}
              {loading ? 'Refreshing…' : 'Refresh'}
            </button>
            <button
              type="button"
              className="button secondary small"
              onClick={() => void signOut()}
            >
              Sign out
            </button>
          </div>
        </header>
        <main className="main-content">
          <div className="sync-line" title={syncNotice || undefined}>
            <span className={'sync-dot ' + syncStatus} />
            {syncStatus === 'offline'
              ? 'Offline — showing last synced records'
              : syncStatus === 'error' && data.refreshed_at
              ? 'Sync interrupted — showing last synced records'
              : syncStatus === 'syncing'
              ? 'Syncing with Supabase…'
              : 'Connected to Supabase'}
            <span>
              {data.refreshed_at
                ? 'Updated ' + timeIst(data.refreshed_at)
                : 'Loading account records…'}
            </span>
            {(syncStatus === 'offline' || syncStatus === 'error') && data.refreshed_at && (
              <button
                type="button"
                className="sync-retry"
                onClick={() => void reload({force: true})}
              >
                Retry
              </button>
            )}
          </div>
          <ErrorText message={loadError} />
          {loading && !data.refreshed_at ? (
            <section className="panel">
              <p className="empty">Loading your records securely…</p>
            </section>
          ) : loadError && !data.refreshed_at ? (
            <section className="panel">
              <p>Records could not be refreshed. No balance is being shown.</p>
              <button
                type="button"
                className="button secondary"
                onClick={() => void reload({force: true})}
              >
                Retry
              </button>
            </section>
          ) : (
            <>
              {page === 'overview' && (
                owner ? (
                  <>
                    <PageIntro
                      eyebrow="YOUR BUSINESS, AT A GLANCE"
                      title="Good to see you."
                      subtitle="Your loans, payments and next steps in one place."
                      actions={
                        <>
                          <button
                            type="button"
                            className={'button ' + (overviewTab === 'sheet' ? 'primary' : 'secondary')}
                            onClick={() =>
                              setOverviewTab(prev => (prev === 'sheet' ? 'summary' : 'sheet'))
                            }
                          >
                            <SheetIcon size={15} />{' '}
                            {overviewTab === 'sheet' ? 'Overview summary' : 'Excel sheet'}
                          </button>
                          <button
                            type="button"
                            className="button secondary"
                            onClick={() => open('payment')}
                          >
                            <GetMoneyIcon size={15} /> Get money
                          </button>
                          <button
                            type="button"
                            className="button primary"
                            onClick={() => open('loan')}
                          >
                            <GiveMoneyIcon size={15} /> Give money
                          </button>
                        </>
                      }
                    />
                    <div className="overview-mode-tabs" role="tablist" aria-label="Overview view mode">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={overviewTab === 'summary'}
                        className={'overview-mode-tab ' + (overviewTab === 'summary' ? 'active' : '')}
                        onClick={() => setOverviewTab('summary')}
                      >
                        Dashboard summary
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={overviewTab === 'sheet'}
                        className={'overview-mode-tab ' + (overviewTab === 'sheet' ? 'active' : '')}
                        onClick={() => setOverviewTab('sheet')}
                      >
                        <SheetIcon size={14} /> Client Excel sheet
                        {toPaise(totals.interest) > 0 && (
                          <span className="overview-tab-pill">{money(totals.interest)} unpaid</span>
                        )}
                      </button>
                    </div>
                    {overviewTab === 'sheet' ? (
                      <OwnerOverviewExcelSheet
                        workspace={data}
                        businessDateValue={data.business_date || businessDate()}
                        onBackSummary={() => setOverviewTab('summary')}
                        onDetail={c => openDetail(c)}
                        onPayment={l => open('payment', l.client_id, l.id)}
                        onGiveMoney={cid => open('loan', cid)}
                        onNotify={notify}
                      />
                    ) : (
                      <>
                        <section className="welcome-banner">
                          <p className="eyebrow">YOUR FINANCE, IN HARMONY</p>
                          <h2>
                            A clear picture.
                            <br />
                            <em>A confident next step.</em>
                          </h2>
                          <p>
                            Keep every client’s financial journey organised. Your records are saved securely in Supabase.
                          </p>
                          <span aria-hidden="true">₹</span>
                        </section>
                        <div className="stats">
                          <Stat
                            label="Capital remaining"
                            value={money(totals.capital)}
                            hint="After principal repayments · Click to view loans"
                            feature
                            onClick={() => {
                              setChosenClient('');
                              setPage('loans');
                            }}
                          />
                          <Stat
                            label="Unpaid interest"
                            value={money(totals.interest)}
                            hint="Posted charges less payments · Click for collections"
                            onClick={() => {
                              setCollectionDate('');
                              setPage('collections');
                            }}
                          />
                          <Stat
                            label="Next interest estimate"
                            value={money(totals.monthly)}
                            hint="At current capital and rates · Click for statements"
                            onClick={() => {
                              setChosenClient('');
                              setPage('reports');
                            }}
                          />
                          <Stat
                            label="Clients"
                            value={String(data.clients.length)}
                            hint="Individual client records · Click to view clients"
                            onClick={() => setPage('clients')}
                          />
                        </div>
                        <div className="dashboard-grid">
                          <section className="panel">
                            <div className="panel-head">
                              <h2>Client accounts</h2>
                              <div style={{display: 'flex', alignItems: 'center', gap: 12}}>
                                <button
                                  type="button"
                                  className="text-button"
                                  onClick={() => setOverviewTab('sheet')}
                                >
                                  <SheetIcon size={13} /> Excel sheet
                                </button>
                                <button
                                  type="button"
                                  className="text-button"
                                  onClick={() => setPage('clients')}
                                >
                                  View all <ChevronRightIcon size={13} />
                                </button>
                              </div>
                            </div>
                            <ClientTable
                              clients={data.clients.slice(0, 5)}
                              loans={data.loans}
                              onView={id => {
                                setChosenClient(id);
                                setPage('loans');
                              }}
                              onDetail={c => openDetail(c)}
                            />
                          </section>
                          <section className="panel">
                            <div className="panel-head">
                              <h2>Your next steps</h2>
                            </div>
                            <div className="panel-body steps">
                              <p>
                                <b>01</b>Create a client and their loans.
                              </p>
                              <p>
                                <b>02</b>Set up your encrypted secret wallet.
                              </p>
                              <p>
                                <b>03</b>Create the client’s ID and password.
                              </p>
                              <p>
                                <b>04</b>Record repayments and reconcile balances.
                              </p>
                              <button
                                type="button"
                                className="text-button"
                                onClick={() => setPage('wallet')}
                              >
                                Open secret wallet <ChevronRightIcon size={13} />
                              </button>
                            </div>
                          </section>
                        </div>
                      </>
                    )}
                  </>
                ) : (
                  <BorrowerHomeView
                    borrower={data.clients[0]}
                    loans={data.loans}
                    charges={data.charges}
                    payments={data.payments}
                    installments={data.installments || []}
                    businessDateValue={data.business_date || businessDate()}
                    onOpenLoans={(tab = 'active') => {
                      setSelectedLoanId(null);
                      setLoansFilter(tab);
                      setPage('loans');
                    }}
                  />
                )
              )}
              {page === 'clients' && owner && (
                <>
                  <PageIntro
                    eyebrow="PEOPLE & ACCOUNTS"
                    title="Your clients."
                    subtitle="A separate, private account for every client."
                    actions={
                      <button
                        type="button"
                        className="button primary"
                        onClick={() => open('client')}
                      >
                        <PlusIcon size={14} /> Add client
                      </button>
                    }
                  />
                  <section className="panel">
                    <div className="panel-head">
                      <h2>
                        Client directory <small>{data.clients.length} records</small>
                      </h2>
                      <div style={{position: 'relative', display: 'flex', alignItems: 'center'}}>
                        <input
                          className="search"
                          placeholder="Search name, ID or phone…"
                          value={search}
                          onChange={e => setSearch(e.target.value)}
                          aria-label="Search clients"
                        />
                      </div>
                    </div>
                    <div className="table-scroll">
                      <table>
                        <thead>
                          <tr>
                            <th>Client</th>
                            <th>ID / Contact</th>
                            <th>Login</th>
                            <th>Access</th>
                            <th>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {visibleClients.map(c => (
                            <tr key={c.id}>
                              <td>
                                <div
                                  className="person"
                                  style={{cursor: 'pointer'}}
                                  onClick={() => openDetail(c)}
                                >
                                  <span className="avatar">{avatarInitial(c.name)}</span>
                                  <div>
                                    <strong>{c.name}</strong>
                                    <small>{c.address || 'Address not provided'}</small>
                                    <small>{c.work}</small>
                                  </div>
                                </div>
                              </td>
                              <td>
                                <div style={{display: 'flex', alignItems: 'center', gap: 6}}>
                                  <strong className="account-code">{c.customer_code}</strong>
                                  <CopyButton text={c.customer_code} label="ID" />
                                </div>
                                {c.phone ? (
                                  <div
                                    style={{
                                      display: 'flex',
                                      alignItems: 'center',
                                      gap: 6,
                                      marginTop: 4
                                    }}
                                  >
                                    <small>{c.phone}</small>
                                    <CopyButton text={c.phone} label="Phone" />
                                  </div>
                                ) : (
                                  <small>Phone not provided</small>
                                )}
                                {c.alternate_phone && (
                                  <div
                                    style={{
                                      display: 'flex',
                                      alignItems: 'center',
                                      gap: 6,
                                      marginTop: 4
                                    }}
                                  >
                                    <small>Alt: {c.alternate_phone}</small>
                                    <CopyButton text={c.alternate_phone} label="Alt phone" />
                                  </div>
                                )}
                              </td>
                              <td>
                                <span className={'badge ' + (!c.auth_user_id ? 'warm' : '')}>
                                  {c.auth_user_id ? 'Created' : 'Not created'}
                                </span>
                              </td>
                              <td>
                                <span className={'badge ' + (!c.active ? 'warm' : '')}>
                                  {c.active ? 'Active' : 'Disabled'}
                                </span>
                              </td>
                              <td>
                                <div className="row-actions">
                                  <button
                                    type="button"
                                    className="button secondary small"
                                    onClick={() => openDetail(c)}
                                  >
                                    History & Details
                                  </button>
                                  <button
                                    type="button"
                                    className="text-button"
                                    onClick={() => {
                                      setChosenClient(c.id);
                                      setPage('loans');
                                    }}
                                  >
                                    Loans
                                  </button>
                                  <button
                                    type="button"
                                    className="text-button"
                                    onClick={() => open('credentials', c.id)}
                                  >
                                    {c.auth_user_id ? 'Reset password' : 'Create login'}
                                  </button>
                                  <button
                                    type="button"
                                    className="text-button"
                                    disabled={togglingClientId === c.id}
                                    onClick={async () => {
                                      setTogglingClientId(c.id);
                                      try {
                                        await rpc('finance_set_client_active', {
                                          p_client: c.id,
                                          p_active: !c.active
                                        });
                                        await reload({force: true});
                                        broadcastWorkspaceChange();
                                        notify(
                                          c.active
                                            ? 'Access disabled. Existing client sessions were revoked.'
                                            : 'Client access enabled.'
                                        );
                                      } catch (e) {
                                        notify(errorMessage(e));
                                      } finally {
                                        setTogglingClientId(null);
                                      }
                                    }}
                                  >
                                    {togglingClientId === c.id
                                      ? 'Updating…'
                                      : c.active
                                      ? 'Disable'
                                      : 'Enable'}
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {!visibleClients.length && (
                        <p className="empty">
                          {search ? 'No clients match your search.' : 'No client records yet.'}
                        </p>
                      )}
                    </div>
                  </section>
                </>
              )}
              {page === 'loans' && (
                owner ? (
                  <OwnerLoansWorkspace
                    clients={data.clients}
                    loans={data.loans}
                    installments={data.installments || []}
                    businessDateValue={data.business_date || businessDate()}
                    chosenClient={chosenClient}
                    search={search}
                    onChangeSearch={setSearch}
                    onSelectClient={setChosenClient}
                    onGiveMoney={cid => open('loan', cid || '')}
                    onPayment={l => open('payment', l.client_id, l.id)}
                    onEditRate={l => openEditLoan(l)}
                    onDeleteLoan={l => {
                      setFormError('');
                      setDetailNotice('');
                      setChosenClient(l.client_id);
                      setChosenLoan(l.id);
                      setModal('delete_loan');
                    }}
                  />
                ) : (
                  <BorrowerLoansView
                    loans={data.loans}
                    charges={data.charges}
                    payments={data.payments}
                    installments={data.installments || []}
                    installmentAllocations={data.installment_allocations || []}
                    businessDateValue={data.business_date || businessDate()}
                    selectedLoanId={selectedLoanId}
                    loanFilter={loansFilter}
                    onChangeLoanFilter={setLoansFilter}
                    onSelectLoan={setSelectedLoanId}
                    onReceipt={setReceipt}
                    onDownloadReceipt={downloadReceiptFile}
                  />
                )
              )}
              {page === 'collections' && owner && (
                <>
                  <PageIntro
                    eyebrow="EVERY PAYMENT ACCOUNTED FOR"
                    title="Your collections."
                    subtitle="Interest and principal are recorded separately on every receipt."
                    actions={
                      <button
                        type="button"
                        className="button primary"
                        onClick={() => open('payment')}
                      >
                        <GetMoneyIcon size={15} /> Get money
                      </button>
                    }
                  />
                  <div className="stats">
                    <Stat
                      label="Total received"
                      value={money(sumMoney(data.payments.map(p => p.amount)))}
                      feature
                    />
                    <Stat
                      label="Principal collected"
                      value={money(sumMoney(data.payments.map(p => p.principal_paid)))}
                    />
                    <Stat
                      label="Interest collected"
                      value={money(sumMoney(data.payments.map(p => p.interest_paid)))}
                    />
                  </div>
                  {(() => {
                    const dailyCollections = summarizeDailyCollections(
                      data.payments,
                      data.loans,
                      data.clients
                    );
                    const selectedDay = collectionDate
                      ? dailyCollections.find(
                          d => (d.paidOn || '__unknown__') === collectionDate
                        )
                      : undefined;
                    const visiblePayments = selectedDay
                      ? selectedDay.payments
                      : data.payments;

                    return (
                      <>
                        <section className="panel">
                          <div className="panel-head">
                            <h2>
                              Collections by date{' '}
                              <small>{dailyCollections.length} day(s)</small>
                            </h2>
                            {selectedDay && (
                              <button
                                type="button"
                                className="button secondary small"
                                onClick={() => setCollectionDate('')}
                              >
                                Show all dates
                              </button>
                            )}
                          </div>
                          {dailyCollections.length > 0 ? (
                            <div className="table-scroll">
                              <table className="daily-collection-table">
                                <thead>
                                  <tr>
                                    <th>Date</th>
                                    <th>Receipts</th>
                                    <th>Interest</th>
                                    <th>Principal</th>
                                    <th>Total collected</th>
                                    <th>Details</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {dailyCollections.map(day => {
                                    const dayKey = day.paidOn || '__unknown__';
                                    const activeDay =
                                      collectionDate !== '' && collectionDate === dayKey;
                                    const dayLabel = day.paidOn
                                      ? date(day.paidOn)
                                      : 'Date unavailable';
                                    return (
                                      <Fragment key={dayKey}>
                                        <tr
                                          className={activeDay ? 'selected-date-row' : ''}
                                          onClick={() =>
                                            setCollectionDate(activeDay ? '' : dayKey)
                                          }
                                          style={{cursor: 'pointer'}}
                                        >
                                          <td>
                                            <strong>{dayLabel}</strong>
                                            <small>
                                              {day.clientNames.length > 0
                                                ? day.clientNames.join(', ')
                                                : 'Recorded collections'}
                                            </small>
                                          </td>
                                          <td>
                                            <span className={'badge ' + (activeDay ? '' : 'warm')}>
                                              {day.paymentCount}{' '}
                                              {day.paymentCount === 1 ? 'receipt' : 'receipts'}
                                            </span>
                                          </td>
                                          <td>{money(fromPaise(day.interestPaidPaise))}</td>
                                          <td>{money(fromPaise(day.principalPaidPaise))}</td>
                                          <td>
                                            <strong>
                                              {money(fromPaise(day.totalAmountPaise))}
                                            </strong>
                                          </td>
                                          <td>
                                            <button
                                              type="button"
                                              aria-expanded={activeDay}
                                              className={
                                                'button small ' +
                                                (activeDay ? 'primary' : 'secondary')
                                              }
                                              onClick={e => {
                                                e.stopPropagation();
                                                setCollectionDate(activeDay ? '' : dayKey);
                                              }}
                                            >
                                              {activeDay ? 'Showing ▾' : 'View ▸'}
                                            </button>
                                          </td>
                                        </tr>
                                        {activeDay && (
                                          <tr className="date-breakdown-row">
                                            <td colSpan={6}>
                                              <div className="date-breakdown-card">
                                                <div className="date-breakdown-head">
                                                  <div>
                                                    <strong>{dayLabel} breakdown</strong>
                                                    <span className="muted">
                                                      {day.paymentCount}{' '}
                                                      {day.paymentCount === 1
                                                        ? 'receipt'
                                                        : 'receipts'}{' '}
                                                      · {money(fromPaise(day.totalAmountPaise))}
                                                    </span>
                                                  </div>
                                                  <button
                                                    type="button"
                                                    className="button secondary small"
                                                    onClick={() => setCollectionDate('')}
                                                  >
                                                    Hide
                                                  </button>
                                                </div>

                                                {day.clientBreakdowns.length > 0 && (
                                                  <div className="date-client-summary-grid">
                                                    {day.clientBreakdowns.map(cb => (
                                                      <div
                                                        key={cb.clientId || cb.clientName}
                                                        className="date-client-summary-chip"
                                                      >
                                                        <div className="date-client-summary-top">
                                                          <strong>{cb.clientName}</strong>
                                                          <span className="badge">
                                                            {cb.paymentCount}{' '}
                                                            {cb.paymentCount === 1
                                                              ? 'receipt'
                                                              : 'receipts'}
                                                          </span>
                                                        </div>
                                                        <div className="date-client-summary-amount">
                                                          {money(fromPaise(cb.totalAmountPaise))}
                                                        </div>
                                                        <div className="date-client-summary-meta">
                                                          Interest{' '}
                                                          {money(fromPaise(cb.interestPaidPaise))} ·
                                                          Principal{' '}
                                                          {money(fromPaise(cb.principalPaidPaise))}
                                                        </div>
                                                      </div>
                                                    ))}
                                                  </div>
                                                )}

                                                <div className="date-breakdown-table-wrap">
                                                  <table className="date-breakdown-table">
                                                    <thead>
                                                      <tr>
                                                        <th>Receipt</th>
                                                        <th>Client</th>
                                                        <th>Interest</th>
                                                        <th>Principal</th>
                                                        <th>Amount</th>
                                                        <th></th>
                                                      </tr>
                                                    </thead>
                                                    <tbody>
                                                      {day.payments.map(p => {
                                                        const loanRecord = loan(p.loan_id);
                                                        const clientName =
                                                          client(loanRecord?.client_id || '')
                                                            ?.name || 'Recorded client';
                                                        const loanTag = loanRecord
                                                          ? `Loan ${loanRecord.id
                                                              .slice(0, 6)
                                                              .toUpperCase()} (${
                                                              isInstallmentLoan(loanRecord)
                                                                ? `${getExpectedInstallmentCount(loanRecord)}x ${isSemimonthlyInstallmentLoan(loanRecord) ? '15-day EMI' : 'EMI'}`
                                                                : 'Monthly'
                                                            })`
                                                          : '';
                                                        return (
                                                          <tr key={p.id}>
                                                            <td>
                                                              <strong>
                                                                {p.id.slice(0, 8).toUpperCase()}
                                                              </strong>
                                                              <small>
                                                                {[loanTag, p.method]
                                                                  .filter(Boolean)
                                                                  .join(' · ')}
                                                              </small>
                                                            </td>
                                                            <td>{clientName}</td>
                                                            <td>{money(p.interest_paid)}</td>
                                                            <td>{money(p.principal_paid)}</td>
                                                            <td>
                                                              <strong>{money(p.amount)}</strong>
                                                            </td>
                                                            <td>
                                                              <button
                                                                type="button"
                                                                className="text-button"
                                                                onClick={() => setReceipt(p)}
                                                              >
                                                                <ReceiptIcon size={13} /> Receipt
                                                              </button>
                                                            </td>
                                                          </tr>
                                                        );
                                                      })}
                                                    </tbody>
                                                  </table>
                                                </div>
                                              </div>
                                            </td>
                                          </tr>
                                        )}
                                      </Fragment>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          ) : (
                            <p className="empty">No collections recorded yet.</p>
                          )}
                        </section>

                        <section className="panel">
                          <div className="panel-head">
                            <h2>
                              Payments ledger{' '}
                              <small>
                                {selectedDay
                                  ? `Filtered to ${selectedDay.paidOn ? date(selectedDay.paidOn) : 'selected date'} · ${selectedDay.paymentCount} ${selectedDay.paymentCount === 1 ? 'receipt' : 'receipts'} · ${money(fromPaise(selectedDay.totalAmountPaise))}`
                                  : `${visiblePayments.length} receipts`}
                              </small>
                            </h2>
                            {selectedDay && (
                              <button
                                type="button"
                                className="text-button"
                                onClick={() => setCollectionDate('')}
                              >
                                Clear date filter
                              </button>
                            )}
                          </div>
                          {transactionTable(visiblePayments)}
                        </section>
                      </>
                    );
                  })()}
                </>
              )}
              {page === 'questions' && owner && (
                <>
                  <PageIntro
                    eyebrow="CLEAR QUESTIONS, CLEAR ANSWERS"
                    title="Client questions."
                    subtitle="Direct communication about loan balances, receipts and statements."
                    actions={
                      <button
                        type="button"
                        className="button primary"
                        onClick={() => open('question')}
                      >
                        <PlusIcon size={14} /> Ask a question
                      </button>
                    }
                  />
                  <QuestionThreads
                    queries={data.queries}
                    messages={data.messages}
                    clients={data.clients}
                    activeThreadId={thread}
                    onSelectThread={setThread}
                    owner={true}
                    onReload={reload}
                    notify={notify}
                    onAskQuestion={() => open('question')}
                  />
                </>
              )}
              {page === 'profile' && !owner && (
                <BorrowerProfileView
                  borrower={data.clients[0]}
                  queries={data.queries}
                  messages={data.messages}
                  clients={data.clients}
                  activeThreadId={thread}
                  onSelectThread={setThread}
                  onReload={reload}
                  notify={notify}
                  onAskQuestion={() => open('question')}
                />
              )}
              {page === 'wallet' && owner && (
                <VaultPanel
                  row={vaultRow}
                  setRow={setVaultRow}
                  keyValue={vaultKey}
                  setKey={setVaultKey}
                  unlockedAt={vaultUnlockedAt}
                  clients={data.clients}
                  refreshedAt={data.refreshed_at}
                  onChanged={async () => {
                    await reload({force: true});
                    broadcastWorkspaceChange();
                  }}
                  onManageCredentials={c => open('credentials', c.id)}
                />
              )}
              {page === 'reports' && owner && (
                <>
                  <PageIntro
                    eyebrow="STATEMENTS & REPORTS"
                    title="Account statements."
                    subtitle="Detailed ledger records ready for printing, PDF export and review."
                    actions={
                      <button
                        type="button"
                        className="button secondary"
                        onClick={() => window.print()}
                      >
                        Print statement
                      </button>
                    }
                  />
                  {owner && (
                    <div className="filter-group">
                      <label htmlFor="reports-client-select" className="filter">
                        Filter by client
                      </label>
                      <select
                        id="reports-client-select"
                        value={chosenClient}
                        onChange={e => setChosenClient(e.target.value)}
                      >
                        <option value="">All clients</option>
                        {data.clients.map(c => (
                          <option key={c.id} value={c.id}>
                            {c.name} · {c.customer_code}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <section className="panel printable">
                    <div className="statement-head">
                      <div>
                        <h2>Velmurugan Capital</h2>
                        <p className="muted">
                          Coimbatore · Clarity in every account · Statement as of{' '}
                          {date(data.business_date || businessDate())}
                        </p>
                      </div>
                      <span className="badge">Official statement</span>
                    </div>
                    <div className="stats">
                      <Stat
                        label="Total loans"
                        value={String(
                          data.loans.filter(
                            l => !chosenClient || l.client_id === chosenClient
                          ).length
                        )}
                      />
                      <Stat
                        label="Outstanding capital"
                        value={money(
                          sumMoney(
                            data.loans
                              .filter(l => !chosenClient || l.client_id === chosenClient)
                              .map(l => l.balance.principal)
                          )
                        )}
                        feature
                      />
                      <Stat
                        label="Unpaid interest"
                        value={money(
                          sumMoney(
                            data.loans
                              .filter(l => !chosenClient || l.client_id === chosenClient)
                              .map(l => l.balance.interest)
                          )
                        )}
                      />
                    </div>
                    <h3>Payments on record</h3>
                    {transactionTable(
                      data.payments.filter(p => {
                        if (!chosenClient) return true;
                        const l = loan(p.loan_id);
                        return l?.client_id === chosenClient;
                      })
                    )}
                  </section>
                </>
              )}
              {page === 'settings' && owner && (
                <>
                  <PageIntro
                    eyebrow="BACKUPS & AUDIT"
                    title="Settings & data protection."
                    subtitle="Review your data guarantees, export records and verify system state."
                  />
                  <AdministratorPanel profile={profile} onNotify={notify} />
                  <section className="panel" id="settings-cleared-loans-history" style={{marginBottom: 22}}>
                    <div className="panel-head">
                      <div>
                        <h2>
                          History of cleared loans{' '}
                          <small>{(data.archived_loans || []).length} archived</small>
                        </h2>
                        <p className="muted" style={{marginTop: 4, fontSize: 12.5}}>
                          Cleared loans deleted from client dashboards are stored here with full payment totals and can be restored anytime.
                        </p>
                      </div>
                      {(data.archived_loans || []).length > 0 && (
                        <input
                          type="search"
                          className="search"
                          placeholder="Search cleared client or loan…"
                          value={clearedHistorySearch}
                          onChange={e => setClearedHistorySearch(e.target.value)}
                          aria-label="Search history of cleared loans"
                        />
                      )}
                    </div>
                    {(() => {
                      const archived = data.archived_loans || [];
                      const q = clearedHistorySearch.trim().toLowerCase();
                      const filtered = archived.filter(
                        a =>
                          !q ||
                          a.client_name.toLowerCase().includes(q) ||
                          a.customer_code.toLowerCase().includes(q) ||
                          a.id.toLowerCase().includes(q)
                      );
                      if (!archived.length) {
                        return (
                          <p className="empty">
                            No cleared loans deleted from client dashboards yet. When a loan reaches ₹0 balance and you click Delete on that loan card, it moves here.
                          </p>
                        );
                      }
                      if (!filtered.length) {
                        return <p className="empty">No cleared loans match your search.</p>;
                      }
                      return (
                        <div className="table-scroll">
                          <table>
                            <thead>
                              <tr>
                                <th>Client</th>
                                <th>Loan / Terms</th>
                                <th>Original Loan</th>
                                <th>Total Repaid</th>
                                <th>Moved to History</th>
                                <th>Action</th>
                              </tr>
                            </thead>
                            <tbody>
                              {filtered.map(item => (
                                <tr key={item.id}>
                                  <td>
                                    <div className="person">
                                      <span className="avatar">{avatarInitial(item.client_name)}</span>
                                      <div>
                                        <strong>{item.client_name}</strong>
                                        <small>{item.customer_code}</small>
                                      </div>
                                    </div>
                                  </td>
                                  <td>
                                    <strong className="account-code">
                                      #{item.id.slice(0, 8).toUpperCase()}
                                    </strong>
                                    <small>
                                      {item.monthly_rate}% · Borrowed {date(item.disbursed_on)}
                                    </small>
                                  </td>
                                  <td className="money">{money(item.original_principal)}</td>
                                  <td>
                                    <div className="money">
                                      <strong>{money(item.total_repaid)}</strong>
                                    </div>
                                    <small>
                                      {money(item.interest_paid)} int · {item.payments_count} receipt
                                      {item.payments_count === 1 ? '' : 's'}
                                    </small>
                                  </td>
                                  <td>
                                    <span>{dateTimeIst(item.cleared_archived_at)}</span>
                                    <small>
                                      {item.last_paid_on ? `Last paid ${date(item.last_paid_on)}` : 'Settled'}
                                    </small>
                                  </td>
                                  <td>
                                    <button
                                      type="button"
                                      className="button secondary small"
                                      disabled={restoringLoanId === item.id}
                                      onClick={async () => {
                                        setRestoringLoanId(item.id);
                                        try {
                                          await rpc('finance_restore_cleared_loan', {p_loan: item.id});
                                          await reload({force: true});
                                          broadcastWorkspaceChange();
                                          notify('Loan restored to client dashboard.');
                                        } catch (err) {
                                          notify(errorMessage(err));
                                        } finally {
                                          setRestoringLoanId(null);
                                        }
                                      }}
                                    >
                                      {restoringLoanId === item.id ? 'Restoring…' : 'Restore'}
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      );
                    })()}
                  </section>
                  <div className="dashboard-grid">
                    <section className="panel">
                      <div className="panel-head">
                        <h2>Business records & executive archive</h2>
                      </div>
                      <div className="panel-body">
                        <p>
                          Financial records are stored in Supabase PostgreSQL with tamper-evident sequential receipting. All customer passwords, zero-knowledge secret vault ciphertext, and administrative credentials are automatically excluded from document archives.
                        </p>
                        <div className="settings-archive-actions">
                          <button
                            type="button"
                            className="button primary"
                            onClick={() => {
                              const bytes = generateDocxArchive(data);
                              downloadDocx(`velmurugan-capital-archive-${businessDate()}.docx`, bytes);
                              setArchiveDownloaded(true);
                              notify('Executive DOCX archive downloaded successfully.');
                            }}
                          >
                            <ReceiptIcon size={15} /> Download executive archive (.docx)
                          </button>
                          <button
                            type="button"
                            className="button secondary"
                            onClick={() => {
                              download(
                                `velmurugan-business-records-${businessDate()}.json`,
                                {
                                  application: 'Velmurugan Capital',
                                  exportedAt: new Date().toISOString(),
                                  ...data
                                }
                              );
                              notify('Business records downloaded (JSON).');
                            }}
                          >
                            Download raw ledger (JSON)
                          </button>
                        </div>
                        {archiveDownloaded && (
                          <div style={{marginTop: 12}}>
                            <span className="drive-status-badge verified">
                              <CheckIcon size={12} /> Executive DOCX archive downloaded for this session
                            </span>
                          </div>
                        )}

                        <div className="drive-connector-box">
                          <div style={{display: 'flex', alignItems: 'center', gap: 8}}>
                            <ShieldIcon size={16} />
                            <strong style={{fontSize: 13, color: '#f0f6fc'}}>Google Drive & External Cold Storage</strong>
                          </div>
                          <p className="muted" style={{fontSize: 12, lineHeight: 1.5}}>
                            A folder URL identifies the destination folder only and cannot authorize Google Drive directly. Cloud synchronization requires an authorized OAuth connector. To archive your records to Google Drive or external cold storage, download the executive DOCX archive or JSON ledger above and upload it manually to your destination folder.
                          </p>
                          <div className="drive-connector-input-row">
                            <input
                              type="url"
                              placeholder="Destination reference (e.g. https://drive.google.com/drive/folders/...)"
                              value={driveUrl}
                              onChange={e => {
                                const val = e.target.value;
                                setDriveUrl(val);
                                try {
                                  if (val.trim()) window.localStorage.setItem('velmurugan-drive-url', val);
                                  else window.localStorage.removeItem('velmurugan-drive-url');
                                } catch {}
                              }}
                              aria-label="Google Drive backup folder URL reference"
                            />
                          </div>
                        </div>
                      </div>
                    </section>

                    <section className="panel danger-zone-panel">
                      <div className="panel-head">
                        <h2>Permanent Ledger Purge (Danger Zone)</h2>
                      </div>
                      <div className="panel-body">
                        <div className="purge-warning-box">
                          <strong>Irreversible Permanent Purge Safeguard:</strong>
                          <p style={{margin: '6px 0 0'}}>
                            Permanent purge removes all customer accounts, loan contracts, payment receipts, and query tickets from active operations. Administrative owner profiles, encryption keys, and system audit configurations are preserved.
                          </p>
                        </div>
                        {profile?.is_primary ? (
                          <div style={{display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap'}}>
                            <button
                              type="button"
                              className="button danger"
                              onClick={() => {
                                setFormError('');
                                setPurgeInput('');
                                setModal('purge_ledger');
                              }}
                            >
                              Initiate permanent ledger purge...
                            </button>
                            <small style={{color: archiveDownloaded ? '#34d399' : '#f87171'}}>
                              {archiveDownloaded ? '✓ Pre-purge archive downloaded' : '⚠ Pre-purge archive recommended'}
                            </small>
                          </div>
                        ) : (
                          <p className="muted" style={{margin: 0}}>
                            Reserved for the Primary Administrator. Co-financer accounts cannot purge the ledger.
                          </p>
                        )}
                        {purgeSafetyResult && (
                          <div className="purge-safety-badge">
                            {purgeSafetyResult}
                          </div>
                        )}
                      </div>
                    </section>

                    <section className="panel">
                      <div className="panel-head">
                        <h2>Security policy</h2>
                      </div>
                      <div className="panel-body steps">
                        <p>
                          <b>01</b>All financial ledger operations are validated server-side by
                          Supabase PostgreSQL row-level security and RPC functions.
                        </p>
                        <p>
                          <b>02</b>Client login passwords and secret notes are stored with
                          zero-knowledge AES-GCM encryption. The server never receives your
                          master wallet key.
                        </p>
                        <p>
                          <b>03</b>Financer operations require verified email OTP tokens.
                        </p>
                        <p>
                          <b>04</b>Client session invalidation is immediate upon disabling access.
                        </p>
                      </div>
                    </section>
                  </div>
                </>
              )}
            </>
          )}
        </main>
      </div>

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}

      {modal && (
        <ModalFrame
          wide={modal === 'payment' && showPaymentSchedule}
          title={
            {
              client: 'Add client',
              edit_client: 'Edit client details',
              loan: 'Give money',
              edit_loan: 'Update loan record',
              payment: 'Get money',
              credentials: 'Client login & secret wallet',
              question: 'Ask a question',
              client_detail: 'Client account & history',
              delete_client: 'Delete client & all records',
              delete_loan: 'Delete cleared loan',
              purge_ledger: 'Permanent ledger purge safeguard'
            }[modal] || ''
          }
          onClose={() => {
            if (!saving) close();
          }}
        >
          {modal === 'client_detail' && activeClient ? (
            (() => {
              const detailClient =
                data.clients.find(item => item.id === activeClient.id) || activeClient;
              return (
            <div className="client-detail-panel">
              <div className="client-detail-header">
                <div className="client-detail-identity">
                  <span className="avatar gold-avatar">{avatarInitial(detailClient.name)}</span>
                  <div>
                    <div style={{display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap'}}>
                      <h3>{detailClient.name}</h3>
                      {owner && (
                        <button
                          type="button"
                          className="button secondary small"
                          style={{padding: '3px 8px', fontSize: 11}}
                          onClick={() => {
                            setFormError('');
                            setDetailNotice('');
                            setChosenClient(detailClient.id);
                            setModal('edit_client');
                          }}
                        >
                          Edit info
                        </button>
                      )}
                    </div>
                    <div className="client-detail-chips">
                      <span className="pill account-code">
                        ID: {detailClient.customer_code}
                      </span>
                      <CopyButton text={detailClient.customer_code} label="ID" />
                      {detailClient.phone && (
                        <>
                          <a
                            href={'tel:' + detailClient.phone}
                            className="pill phone-link"
                            title="Call client"
                          >
                            <PhoneIcon size={12} /> {detailClient.phone}
                          </a>
                          <CopyButton text={detailClient.phone} label="Phone" />
                        </>
                      )}
                      {detailClient.alternate_phone && (
                        <>
                          <a
                            href={'tel:' + detailClient.alternate_phone}
                            className="pill phone-link"
                            title="Call alternate phone"
                          >
                            <PhoneIcon size={12} /> Alt: {detailClient.alternate_phone}
                          </a>
                          <CopyButton text={detailClient.alternate_phone} label="Alt phone" />
                        </>
                      )}
                      <span className={'badge ' + (detailClient.active ? '' : 'warm')}>
                        {detailClient.active ? 'Active' : 'Disabled'}
                      </span>
                      <span
                        className={'badge ' + (detailClient.auth_user_id ? '' : 'warm')}
                      >
                        {detailClient.auth_user_id ? 'Login Created' : 'No Login'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Financial Summary */}
              <div className="client-detail-stats">
                {(() => {
                  const clientLoans = data.loans.filter(
                    l => l.client_id === detailClient.id
                  );
                  const clientPayments = data.payments.filter(p =>
                    clientLoans.some(l => l.id === p.loan_id)
                  );
                  const totalBorrowed = sumMoney(
                    clientLoans.map(l => l.original_principal)
                  );
                  const principalBalance = sumMoney(
                    clientLoans.map(l => l.balance.principal)
                  );
                  const interestBalance = sumMoney(
                    clientLoans.map(l => l.balance.interest)
                  );
                  const totalPaid = sumMoney(clientPayments.map(p => p.amount));

                  return (
                    <>
                      <div className="client-stat-card">
                        <small>Total Borrowed</small>
                        <strong>{money(totalBorrowed)}</strong>
                      </div>
                      <div className="client-stat-card">
                        <small>Principal Balance</small>
                        <strong
                          style={{
                            color: principalBalance > 0 ? 'var(--teal-text)' : 'inherit'
                          }}
                        >
                          {money(principalBalance)}
                        </strong>
                      </div>
                      <div className="client-stat-card">
                        <small>Unpaid Interest</small>
                        <strong>{money(interestBalance)}</strong>
                      </div>
                      <div className="client-stat-card">
                        <small>Total Repaid</small>
                        <strong style={{color: 'var(--teal-text)'}}>
                          {money(totalPaid)}
                        </strong>
                      </div>
                    </>
                  );
                })()}
              </div>

              <div
                style={{
                  background: '#0f1d2e',
                  border: '1px solid rgba(56, 189, 248, 0.18)',
                  color: '#f0f6fc',
                  padding: '12px 14px',
                  borderRadius: 'var(--radius-sm)',
                  fontSize: 13,
                  lineHeight: 1.6,
                  marginBottom: 16
                }}
              >
                <p>
                  <strong>Primary Phone:</strong> {detailClient.phone || 'Not provided'}
                </p>
                <p>
                  <strong>Alternate Phone:</strong> {detailClient.alternate_phone || 'Not provided'}
                </p>
                <p>
                  <strong>Address:</strong> {detailClient.address || 'Address not recorded'}
                </p>
                <p>
                  <strong>Work / Occupation:</strong> {detailClient.work || 'Not specified'}
                </p>
                <p>
                  <strong>Client Since:</strong> {date(detailClient.created_at)}
                </p>
              </div>

              {/* Associated Loans Section */}
              <div className="client-detail-section">
                <h4>
                  <span>
                    Associated Loans (
                    {data.loans.filter(l => l.client_id === activeClient.id).length})
                  </span>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => {
                      close();
                      open('loan', activeClient.id);
                    }}
                  >
                    + Give new loan
                  </button>
                </h4>
                <div className="client-history-list">
                  {data.loans.filter(l => l.client_id === activeClient.id).length === 0 ? (
                    <p className="empty">No loans on record for this client.</p>
                  ) : (
                    data.loans
                      .filter(l => l.client_id === activeClient.id)
                      .map(l => (
                        <div key={l.id} className="client-history-item">
                          <div>
                            <strong>Loan #{l.id.slice(0, 8).toUpperCase()}</strong>
                            <small>
                              Disbursed {date(l.disbursed_on)} ·{' '}
                              {isMonthlyRateFlatInstallmentLoan(l)
                                ? `${l.monthly_rate}%/mo (${getInstallmentTotalRatePercent(l)}% total) · ${l.installment_months} mo${isSemimonthlyInstallmentLoan(l) ? ` · ${getExpectedInstallmentCount(l)}x every 15 days` : ''}`
                                : isLegacyFlatTotalLoan(l)
                                ? `${l.monthly_rate}% total · ${l.installment_months} mo`
                                : isInstallmentLoan(l)
                                ? `${l.monthly_rate}% / month · ${l.installment_months} mo`
                                : `${l.monthly_rate}% / month`}
                            </small>
                            <small>Next due: {date(l.next_due_on)}</small>
                          </div>
                          <div style={{textAlign: 'right'}}>
                            <div className="money">
                              <strong>{money(l.balance.principal)}</strong> balance
                            </div>
                            <small style={{display: 'block'}}>
                              {money(l.balance.interest)} interest
                            </small>
                            <div style={{marginTop: 4, display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap'}}>
                              {Number(l.balance.max_payment ?? l.balance.total) > 0 && (
                                <button
                                  type="button"
                                  className="text-button"
                                  onClick={() => {
                                    close();
                                    open('payment', activeClient.id, l.id);
                                  }}
                                >
                                  Repay ↙
                                </button>
                              )}
                              {owner && !isLoanClosed(l) && (
                                <button
                                  type="button"
                                  className="text-button"
                                  onClick={() => openEditLoan(l)}
                                >
                                  Change record
                                </button>
                              )}
                              {owner && (
                                <button
                                  type="button"
                                  className="text-button danger-text"
                                  onClick={() => {
                                    setFormError('');
                                    setDetailNotice('');
                                    setActiveClient(null);
                                    setChosenClient(l.client_id);
                                    setChosenLoan(l.id);
                                    setModal('delete_loan');
                                  }}
                                >
                                  <TrashIcon size={13} /> Delete
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      ))
                  )}
                </div>
              </div>

              {/* Payment History Section */}
              <div className="client-detail-section">
                <h4>
                  <span>
                    Payment History (
                    {(() => {
                      const clientLoans = data.loans.filter(
                        l => l.client_id === activeClient.id
                      );
                      return data.payments.filter(p =>
                        clientLoans.some(l => l.id === p.loan_id)
                      ).length;
                    })()}
                    )
                  </span>
                </h4>
                <div className="client-history-list">
                  {(() => {
                    const clientLoans = data.loans.filter(
                      l => l.client_id === activeClient.id
                    );
                    const payments = data.payments.filter(p =>
                      clientLoans.some(l => l.id === p.loan_id)
                    );
                    if (!payments.length)
                      return <p className="empty">No payments recorded yet.</p>;
                    return payments.map(p => (
                      <div key={p.id} className="client-history-item">
                        <div>
                          <strong>{money(p.amount)}</strong>
                          <small>
                            {date(p.paid_on)} · {p.method} · Ref: {p.reference || 'None'}
                          </small>
                          <small>
                            Interest: {money(p.interest_paid)} · Principal:{' '}
                            {money(p.principal_paid)}
                          </small>
                        </div>
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => setReceipt(p)}
                        >
                          <ReceiptIcon size={12} /> Receipt
                        </button>
                      </div>
                    ));
                  })()}
                </div>
              </div>

              {/* Quick Actions Footer */}
              <div className="client-quick-actions">
                <button
                  type="button"
                  className="button primary"
                  onClick={() => {
                    close();
                    open('loan', activeClient.id);
                  }}
                >
                  <GiveMoneyIcon size={14} /> Give money
                </button>
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => {
                    close();
                    open('payment', activeClient.id);
                  }}
                >
                  <GetMoneyIcon size={14} /> Get money
                </button>
                {owner && (
                  <button
                    type="button"
                    className="button secondary"
                    onClick={() => {
                      close();
                      open('credentials', activeClient.id);
                    }}
                  >
                    <LockIcon size={14} /> Secret wallet
                  </button>
                )}
              </div>

              {owner && (
                <>
                  {detailNotice && (
                    <div className="notice success" role="status" style={{marginTop: 14}}>
                      {detailNotice}
                    </div>
                  )}
                  <ErrorText message={formError} />
                  <div
                    style={{
                      marginTop: 18,
                      paddingTop: 14,
                      borderTop: '1px solid var(--line)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 10,
                      flexWrap: 'wrap'
                    }}
                  >
                    <button
                      type="button"
                      className="button secondary small"
                      disabled={togglingClientId === activeClient.id}
                      onClick={async () => {
                        setTogglingClientId(activeClient.id);
                        setFormError('');
                        setDetailNotice('');
                        try {
                          const newActive = !activeClient.active;
                          await rpc('finance_set_client_active', {
                            p_client: activeClient.id,
                            p_active: newActive
                          });
                          setActiveClient({...activeClient, active: newActive});
                          const msg = `Client marked as ${newActive ? 'active' : 'inactive'}.`;
                          setDetailNotice(msg);
                          notify(msg);
                          await reload({force: true});
                          broadcastWorkspaceChange();
                        } catch (e) {
                          setFormError(errorMessage(e));
                        } finally {
                          setTogglingClientId(null);
                        }
                      }}
                    >
                      {togglingClientId === activeClient.id
                        ? 'Updating…'
                        : activeClient.active
                        ? 'Archive client (make inactive)'
                        : 'Reactivate client'}
                    </button>
                    <button
                      type="button"
                      className="button danger-outline small"
                      onClick={() => {
                        setFormError('');
                        setDetailNotice('');
                        setChosenClient(activeClient.id);
                        setModal('delete_client');
                      }}
                    >
                      Delete client & history 🗑
                    </button>
                  </div>
                </>
              )}
            </div>
              );
            })()
          ) : modal === 'credentials' && !vaultKey ? (
            vaultRow ? (
              <VaultPanel
                row={vaultRow}
                setRow={setVaultRow}
                keyValue={null}
                setKey={setVaultKey}
                unlockedAt={null}
                clients={[]}
                refreshedAt={data.refreshed_at}
                onChanged={() => reload({force: true})}
              />
            ) : (
              <div>
                <p>Set up your Secret Wallet and save its recovery kit before creating a client password.</p>
                <button type="button" className="button secondary" onClick={() => {
                  close();
                  setPage('wallet');
                }}>Set up Secret Wallet</button>
              </div>
            )
          ) : (
            <form onSubmit={submit}>
              {modal === 'client' && (
                <>
                  <div className="fields">
                    <Field label="Full name" name="name" required maxLength={100} />
                    <Field
                      label="Customer ID"
                      name="code"
                      required
                      pattern="[A-Za-z0-9-]{3,30}"
                      placeholder="26VMC001"
                      maxLength={30}
                    />
                    <Field label="Mobile number" name="phone" type="tel" maxLength={20} />
                    <Field label="Work" name="work" maxLength={100} />
                  </div>
                  <Field label="Address" name="address" maxLength={250} />
                  <p className="fine">
                    After saving, unlock the wallet and choose Create login to set a password
                    for this ID.
                  </p>
                </>
              )}
              {modal === 'edit_client' && (
                <>
                  {(() => {
                    const c =
                      data.clients.find(item => item.id === chosenClient) || activeClient;
                    return (
                      <>
                        <div className="fields">
                          <Field
                            label="Full name"
                            name="name"
                            defaultValue={c?.name || ''}
                            required
                            maxLength={100}
                          />
                          <Field
                            label="Customer ID (read only)"
                            name="code"
                            value={c?.customer_code || ''}
                            disabled
                          />
                        </div>
                        <div className="fields">
                          <Field
                            label="Mobile number"
                            name="phone"
                            type="tel"
                            defaultValue={c?.phone || ''}
                            maxLength={20}
                          />
                          <Field
                            label="Work"
                            name="work"
                            defaultValue={c?.work || ''}
                            maxLength={100}
                          />
                        </div>
                        <Field
                          label="Address"
                          name="address"
                          defaultValue={c?.address || ''}
                          maxLength={250}
                        />
                        <p className="fine">
                          Updates will be saved securely to the Supabase client records.
                        </p>
                      </>
                    );
                  })()}
                </>
              )}
              {modal === 'edit_loan' && (
                <>
                  {(() => {
                    const l = data.loans.find(item => item.id === chosenLoan);
                    const c = l ? data.clients.find(item => item.id === l.client_id) : null;
                    const isInst = l ? isInstallmentLoan(l) : false;
                    const isFlatV2 = l ? isMonthlyRateFlatInstallmentLoan(l) : false;
                    const isSemi = l ? isSemimonthlyInstallmentLoan(l) : false;
                    const loanPayments = l ? getLoanPayments(l.id, data.payments) : [];
                    const hasPayments = loanPayments.length > 0;
                    const capitalPaidPaise = l
                      ? Math.max(0, toPaise(l.original_principal) - toPaise(l.balance.principal))
                      : 0;
                    const earliestPaymentDate =
                      loanPayments.length > 0
                        ? loanPayments.reduce(
                            (min, p) => (p.paid_on < min ? p.paid_on : min),
                            loanPayments[0].paid_on
                          )
                        : '';
                    const capitalRateLocked = isInst && (!isFlatV2 || hasPayments);
                    const effectiveDate = editLoanDate || l?.disbursed_on || '';
                    const draftAmountPaise = Math.max(
                      0,
                      toPaise(editLoanAmount !== '' ? editLoanAmount : l?.original_principal || 0)
                    );
                    const draftRemainingPaise = Math.max(0, draftAmountPaise - capitalPaidPaise);
                    const draftRate = Number(
                      editLoanRate !== '' ? editLoanRate : l?.monthly_rate ?? 0
                    );
                    const estMonthlyInterestPaise = estimateMonthlyInterestPaise({
                      balance: {
                        principal: fromPaise(draftRemainingPaise),
                        interest: 0,
                        total: fromPaise(draftRemainingPaise)
                      },
                      monthly_rate: draftRate
                    });
                    const totalInstPreviewCount = isInst
                      ? l?.installment_months
                        ? getExpectedInstallmentCount(l)
                        : 4
                      : 4;
                    const previewDates = Array.from(
                      {length: Math.min(4, Math.max(1, totalInstPreviewCount))},
                      (_, idx) =>
                        isInst
                          ? getInstallmentScheduledDueOnYmd(
                              effectiveDate,
                              idx + 1,
                              isSemi ? 'semimonthly' : 'monthly'
                            )
                          : getMonthlyInterestScheduledDueOnYmd(effectiveDate, idx + 1)
                    ).filter(Boolean);

                    return (
                      <div key={l?.id || 'edit-loan'}>
                        <p className="muted" style={{marginBottom: 16}}>
                          Update capital, interest rate, or loan date for loan{' '}
                          <strong>#{l?.id.slice(0, 8).toUpperCase()}</strong> ({c?.name}).
                        </p>
                        <div className="fields">
                          <Field
                            label="Capital / Originally borrowed (₹)"
                            name="amount"
                            type="number"
                            value={editLoanAmount}
                            onChange={e => setEditLoanAmount(e.target.value)}
                            required
                            min={capitalPaidPaise > 0 ? String(fromPaise(capitalPaidPaise)) : '0.01'}
                            max="100000000"
                            step="0.01"
                            disabled={capitalRateLocked}
                          />
                          <Field
                            label={
                              l && isLegacyFlatTotalLoan(l)
                                ? 'Total interest rate (%)'
                                : 'Monthly interest rate (%)'
                            }
                            name="rate"
                            type="number"
                            value={editLoanRate}
                            onChange={e => setEditLoanRate(e.target.value)}
                            required
                            min="0"
                            max="100"
                            step="0.0001"
                            disabled={capitalRateLocked}
                            autoFocus={!capitalRateLocked}
                          />
                        </div>
                        <div className="fields">
                          <Field
                            label="Date given (Borrowed on)"
                            name="date"
                            type="date"
                            value={editLoanDate}
                            onChange={e => setEditLoanDate(e.target.value)}
                            max={earliestPaymentDate || (data.business_date || businessDate())}
                            required
                            autoFocus={capitalRateLocked}
                          />
                        </div>

                        {(capitalPaidPaise > 0 || earliestPaymentDate) && (
                          <p className="fine" style={{marginTop: 4, marginBottom: 10}}>
                            Capital repaid so far: <strong>{money(fromPaise(capitalPaidPaise))}</strong>
                            {earliestPaymentDate
                              ? ` · Earliest payment: ${date(earliestPaymentDate)} (loan date must stay on or before this date)`
                              : ''}
                            .
                          </p>
                        )}
                        {capitalRateLocked && (
                          <p className="fine" style={{marginTop: 4, marginBottom: 10}}>
                            Installment capital and rate are locked once payments are recorded or on legacy schedules. You can still change the loan date above.
                          </p>
                        )}

                        <div className="repayment-calculator" aria-live="polite">
                          <div className="repayment-calc-head">
                            <span>Updated Loan Schedule Preview</span>
                            <span className="pill">
                              {isInst
                                ? isSemi
                                  ? 'Every 15 days (+15d)'
                                  : 'Monthly (same date)'
                                : `${money(fromPaise(estMonthlyInterestPaise))}/mo est.`}
                            </span>
                          </div>
                          <div className="repayment-breakdown">
                            <div className="repayment-row">
                              <span>Date given</span>
                              <strong>{effectiveDate ? date(effectiveDate) : '—'}</strong>
                            </div>
                            <div className="repayment-row">
                              <span>First due date</span>
                              <strong>{previewDates[0] ? date(previewDates[0]) : '—'}</strong>
                            </div>
                            <div className="repayment-row">
                              <span>Upcoming due dates</span>
                              <strong>
                                {previewDates.length > 0
                                  ? `${previewDates.map(d => date(d)).join(' → ')} → …`
                                  : '—'}
                              </strong>
                            </div>
                            <div className="repayment-row">
                              <span>Updated capital</span>
                              <strong>{money(fromPaise(draftAmountPaise))}</strong>
                            </div>
                            {!isInst && (
                              <div className="repayment-row highlight">
                                <span>
                                  Monthly interest ({Number.isFinite(draftRate) ? draftRate : 0}%/mo on {money(fromPaise(draftRemainingPaise))} remaining)
                                </span>
                                <strong style={{color: 'var(--gold-text)'}}>
                                  {money(fromPaise(estMonthlyInterestPaise))}
                                </strong>
                              </div>
                            )}
                          </div>
                        </div>

                        <p className="fine">
                          {isInst
                            ? 'Changing the loan date shifts all installment due dates directly from the new Date given.'
                            : 'Changing the loan date rebuilds due dates directly from Date given (monthly on the same date); changing capital updates principal balances and posted bases; changing interest rate applies to future assessments.'}
                        </p>
                      </div>
                    );
                  })()}
                </>
              )}
              {modal === 'delete_client' && (
                <>
                  {(() => {
                    const c =
                      data.clients.find(item => item.id === chosenClient) || activeClient;
                    const clientLoans = data.loans.filter(l => l.client_id === chosenClient);
                    const clientPayments = data.payments.filter(p =>
                      clientLoans.some(l => l.id === p.loan_id)
                    );
                    const totalBalance = sumMoney(
                      clientLoans.map(l => l.balance.total)
                    );

                    return (
                      <div className="delete-confirm-box">
                        <div className="delete-warning-banner">
                          <strong>⚠️ Permanent Deletion Warning</strong>
                          <p style={{margin: '6px 0 0'}}>
                            You are about to permanently delete <strong>{c?.name}</strong> ({c?.customer_code}) and erase all records from the database.
                          </p>
                        </div>
                        {totalBalance > 0 && (
                          <div className="delete-outstanding-alert">
                            <strong>Active Balance Alert:</strong>
                            <p style={{margin: '4px 0 0'}}>
                              This client currently has an outstanding balance of{' '}
                              <strong>{money(totalBalance)}</strong>.
                            </p>
                          </div>
                        )}
                        <dl style={{margin: '14px 0', fontSize: 13, lineHeight: 1.8}}>
                          <dt style={{color: 'var(--text-muted)', fontWeight: 600}}>
                            Records to be erased:
                          </dt>
                          <dd>• {clientLoans.length} loan account(s)</dd>
                          <dd>• {clientPayments.length} repayment receipt(s)</dd>
                          <dd>• All monthly interest charges and questions</dd>
                          <dd>• Client secret wallet entry</dd>
                        </dl>
                        <p className="fine" style={{color: '#dc3545', margin: '8px 0 16px'}}>
                          This action is irreversible and cannot be undone.
                        </p>
                        <div style={{display: 'flex', gap: 10}}>
                          <button
                            type="button"
                            className="button secondary full"
                            onClick={() => close()}
                            disabled={saving}
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            className="button danger full"
                            disabled={saving}
                          >
                            {saving ? 'Deleting permanently…' : 'Yes, Delete Everything'}
                          </button>
                        </div>
                      </div>
                    );
                  })()}
                </>
              )}
              {modal === 'delete_loan' && (
                <>
                  {(() => {
                    const targetLoan = loan(chosenLoan);
                    const targetClient = targetLoan ? client(targetLoan.client_id) : undefined;
                    if (!targetLoan) {
                      return (
                        <div className="delete-confirm-box">
                          <p className="muted">This loan record is no longer on the active dashboard.</p>
                          <button
                            type="button"
                            className="button secondary full"
                            onClick={() => close()}
                          >
                            Close
                          </button>
                        </div>
                      );
                    }
                    const cleared = isLoanClosed(targetLoan);
                    const loanPaymentsCount = data.payments.filter(
                      p => p.loan_id === targetLoan.id
                    ).length;
                    return (
                      <div className="delete-confirm-box">
                        {cleared ? (
                          <>
                            <div className="delete-warning-banner">
                              <strong>Move Cleared Loan to History?</strong>
                              <p style={{margin: '6px 0 0'}}>
                                Loan <strong>#{targetLoan.id.slice(0, 8).toUpperCase()}</strong> for{' '}
                                <strong>{targetClient?.name || 'Client'}</strong> (
                                {targetClient?.customer_code || '—'}) is fully cleared (₹0.00 remaining).
                              </p>
                            </div>
                            <dl style={{margin: '14px 0', fontSize: 13, lineHeight: 1.8}}>
                              <dt style={{color: 'var(--text-muted)', fontWeight: 600}}>
                                Loan summary:
                              </dt>
                              <dd>• Original Loan: {money(targetLoan.original_principal)}</dd>
                              <dd>• Borrowed on: {date(targetLoan.disbursed_on)}</dd>
                              <dd>• Receipts recorded: {loanPaymentsCount}</dd>
                            </dl>
                            <p className="fine" style={{margin: '8px 0 16px'}}>
                              Deleting this cleared loan removes it from the client’s dashboard and keeps only remaining loans visible. Its full record will be added to{' '}
                              <strong>Settings → History of cleared loans</strong>.
                            </p>
                            <div style={{display: 'flex', gap: 10}}>
                              <button
                                type="button"
                                className="button secondary full"
                                onClick={() => close()}
                                disabled={saving}
                              >
                                Cancel
                              </button>
                              <button
                                type="submit"
                                className="button danger full"
                                disabled={saving}
                              >
                                {saving ? 'Moving to history…' : 'Yes, Delete to Cleared History'}
                              </button>
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="delete-outstanding-alert">
                              <strong>Cannot Delete Yet — Loan Still Active</strong>
                              <p style={{margin: '6px 0 0'}}>
                                Loan <strong>#{targetLoan.id.slice(0, 8).toUpperCase()}</strong> for{' '}
                                <strong>{targetClient?.name || 'Client'}</strong> still has an outstanding balance of{' '}
                                <strong>{money(targetLoan.balance.total)}</strong> (
                                {money(targetLoan.balance.principal)} capital +{' '}
                                {money(targetLoan.balance.interest)} interest).
                              </p>
                            </div>
                            <p className="fine" style={{margin: '12px 0 16px'}}>
                              Only cleared loans with ₹0.00 remaining balance can be deleted from the client dashboard into{' '}
                              <strong>Settings → History of cleared loans</strong>.
                            </p>
                            <div style={{display: 'flex', gap: 10}}>
                              <button
                                type="button"
                                className="button secondary full"
                                onClick={() => close()}
                              >
                                Close
                              </button>
                              <button
                                type="button"
                                className="button primary full"
                                onClick={() => open('payment', targetLoan.client_id, targetLoan.id)}
                              >
                                <GetMoneyIcon size={15} /> Record repayment
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })()}
                </>
              )}
              {modal === 'purge_ledger' && (
                <div className="delete-confirm-box">
                  <div className="delete-warning-banner">
                    <strong>⚠️ Irreversible Permanent Purge Safeguard</strong>
                    <p style={{margin: '6px 0 0'}}>
                      You are about to permanently erase all client accounts, loans, payment receipts, secret wallet records, and client authentication accounts from Supabase.
                    </p>
                  </div>
                  <dl style={{margin: '14px 0', fontSize: 13, lineHeight: 1.8}}>
                    <dt style={{color: 'var(--text-muted)', fontWeight: 600}}>
                      Scope of ledger purge:
                    </dt>
                    <dd>• All client accounts and contact profiles</dd>
                    <dd>• All active and archived loan contracts</dd>
                    <dd>• All sequential payment receipts and interest assessments</dd>
                    <dd>• All support questions and wallet encryption items</dd>
                    <dd style={{color: '#34d399', fontWeight: 600}}>
                      ✓ Preserved: Owner administrative account ({profile?.email || 'owner'}) and system configurations
                    </dd>
                  </dl>
                  <div style={{margin: '12px 0'}}>
                    <label htmlFor="purge-confirmation-input" style={{color: '#f87171', fontWeight: 600}}>
                      Type <code>PURGE-VELMURUGAN-FINANCE</code> to confirm:
                    </label>
                    <input
                      id="purge-confirmation-input"
                      type="text"
                      value={purgeInput}
                      onChange={e => setPurgeInput(e.target.value)}
                      placeholder="PURGE-VELMURUGAN-FINANCE"
                      autoFocus
                      required
                      style={{
                        borderColor: purgeInput.trim() === 'PURGE-VELMURUGAN-FINANCE' ? '#34d399' : '#ef4444',
                        letterSpacing: '0.05em',
                        fontFamily: 'monospace'
                      }}
                    />
                  </div>
                  <p className="fine" style={{color: '#ef4444', margin: '8px 0 16px'}}>
                    This action is destructive and immediately executed on the database. Ensure you have downloaded an executive DOCX archive before proceeding.
                  </p>
                  <div style={{display: 'flex', gap: 10}}>
                    <button
                      type="button"
                      className="button secondary full"
                      onClick={() => close()}
                      disabled={saving}
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="button danger full"
                      disabled={saving || purgeInput.trim() !== 'PURGE-VELMURUGAN-FINANCE'}
                    >
                      {saving ? 'Purging database…' : 'Yes, Purge Entire Ledger'}
                    </button>
                  </div>
                </div>
              )}
              {modal === 'loan' && (
                <>
                  <label htmlFor="loan-modal-client-select">Client</label>
                  <select
                    id="loan-modal-client-select"
                    name="client"
                    defaultValue={chosenClient}
                    required
                  >
                    <option value="">Select a client</option>
                    {data.clients
                      .filter(c => c.active)
                      .map(c => (
                        <option key={c.id} value={c.id}>
                          {c.name} · {c.customer_code}
                        </option>
                      ))}
                  </select>

                  <div className="loan-terms-toggle-block">
                    <span className="loan-terms-label">Repayment schedule structure</span>
                    <div className="loan-scope-bar" role="group" aria-label="Repayment terms">
                      <button
                        type="button"
                        className={
                          'loan-scope-btn ' +
                          (loanTermsMode === 'monthly_remaining_v1' ? 'active' : '')
                        }
                        aria-pressed={loanTermsMode === 'monthly_remaining_v1'}
                        onClick={() => setLoanTermsMode('monthly_remaining_v1')}
                      >
                        Monthly simple interest
                      </button>
                      <button
                        type="button"
                        className={
                          'loan-scope-btn ' +
                          (loanTermsMode === 'installment_flat_v2' ? 'active' : '')
                        }
                        aria-pressed={loanTermsMode === 'installment_flat_v2'}
                        onClick={() => setLoanTermsMode('installment_flat_v2')}
                      >
                        Installments
                      </button>
                    </div>
                  </div>

                  {loanTermsMode === 'installment_flat_v2' && (
                    <div className="loan-terms-toggle-block">
                      <span className="loan-terms-label">Installment schedule</span>
                      <div className="loan-scope-bar" role="group" aria-label="Installment frequency">
                        <button
                          type="button"
                          className={
                            'loan-scope-btn ' +
                            (loanInstallmentFrequency === 'monthly' ? 'active' : '')
                          }
                          aria-pressed={loanInstallmentFrequency === 'monthly'}
                          onClick={() => setLoanInstallmentFrequency('monthly')}
                        >
                          Monthly (same date)
                        </button>
                        <button
                          type="button"
                          className={
                            'loan-scope-btn ' +
                            (loanInstallmentFrequency === 'semimonthly' ? 'active' : '')
                          }
                          aria-pressed={loanInstallmentFrequency === 'semimonthly'}
                          onClick={() => setLoanInstallmentFrequency('semimonthly')}
                        >
                          Every 15 days (+15 days)
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="fields">
                    <Field
                      label="Amount given (₹)"
                      name="amount"
                      type="number"
                      value={loanAmountDraft}
                      onChange={e => setLoanAmountDraft(e.target.value)}
                      required
                      min="0.01"
                      max="100000000"
                      step="0.01"
                    />
                    <Field
                      label="Monthly interest rate (%)"
                      name="rate"
                      type="number"
                      value={loanRateDraft}
                      onChange={e => setLoanRateDraft(e.target.value)}
                      required
                      min="0"
                      max="100"
                      step="0.0001"
                    />
                  </div>
                  <div className="fields">
                    <Field
                      label="Date given"
                      name="date"
                      type="date"
                      value={loanDateDraft}
                      onChange={e => setLoanDateDraft(e.target.value)}
                      max={data.business_date || businessDate()}
                      required
                    />
                    {loanTermsMode === 'installment_flat_v2' && (
                      <Field
                        label="Installment months"
                        name="months"
                        type="number"
                        value={loanMonthsDraft}
                        onChange={e => setLoanMonthsDraft(e.target.value)}
                        required
                        min="1"
                        max="360"
                        step="1"
                      />
                    )}
                  </div>

                  {loanTermsMode === 'monthly_remaining_v1' &&
                    (() => {
                      const pPaise = Math.max(0, toPaise(loanAmountDraft));
                      const rPct = Number(loanRateDraft || 0);
                      const estInterestPaise = estimateMonthlyInterestPaise({
                        balance: {
                          principal: fromPaise(pPaise),
                          interest: 0,
                          total: fromPaise(pPaise)
                        },
                        monthly_rate: rPct
                      });
                      const upcomingDates = [1, 2, 3, 4]
                        .map(n => getMonthlyInterestScheduledDueOnYmd(loanDateDraft, n))
                        .filter(Boolean);
                      const anchorDay = Number((loanDateDraft || '').slice(8, 10) || 0);
                      return (
                        <div className="repayment-calculator" aria-live="polite">
                          <div className="repayment-calc-head">
                            <span>Monthly Simple Interest Schedule Preview</span>
                            <span className="pill">
                              {money(fromPaise(estInterestPaise))}/mo
                            </span>
                          </div>
                          <div className="repayment-breakdown">
                            <div className="repayment-row">
                              <span>Schedule</span>
                              <strong>
                                Monthly on same date from Date given
                                {anchorDay > 28 ? ' (month-end in short months)' : ''}
                              </strong>
                            </div>
                            <div className="repayment-row">
                              <span>First Due Date</span>
                              <strong>
                                {upcomingDates[0] ? date(upcomingDates[0]) : '—'}
                              </strong>
                            </div>
                            <div className="repayment-row">
                              <span>Upcoming Due Dates</span>
                              <strong>
                                {upcomingDates.length > 0
                                  ? `${upcomingDates.map(d => date(d)).join(' → ')} → …`
                                  : '—'}
                              </strong>
                            </div>
                            <div className="repayment-row">
                              <span>Principal</span>
                              <strong>{money(fromPaise(pPaise))}</strong>
                            </div>
                            <div className="repayment-row highlight">
                              <span>
                                Monthly Simple Interest ({Number.isFinite(rPct) ? rPct : 0}%/mo on remaining capital)
                              </span>
                              <strong style={{color: 'var(--gold-text)'}}>
                                {money(fromPaise(estInterestPaise))}
                              </strong>
                            </div>
                          </div>
                        </div>
                      );
                    })()}

                  {loanTermsMode === 'installment_flat_v2' &&
                    (() => {
                      const pPaise = toPaise(loanAmountDraft);
                      const rPct = Number(loanRateDraft || 0);
                      const mNum = Number(loanMonthsDraft || 0);
                      const totalRatePct = Number((rPct * mNum).toFixed(4));
                      const isSemimonthly = loanInstallmentFrequency === 'semimonthly';
                      let schedule: ReturnType<typeof calculateMonthlyRateInstallments> | null = null;
                      let previewErr = '';
                      if (loanAmountDraft && loanMonthsDraft) {
                        try {
                          schedule = calculateMonthlyRateInstallments(
                            pPaise,
                            rPct,
                            mNum,
                            loanInstallmentFrequency
                          );
                        } catch (err) {
                          previewErr = (err as Error).message;
                        }
                      }
                      const scheduleWithDates = schedule
                        ? schedule.map((row, idx) => ({
                            ...row,
                            dueOn: getInstallmentScheduledDueOnYmd(
                              loanDateDraft,
                              idx + 1,
                              loanInstallmentFrequency
                            )
                          }))
                        : [];
                      const totalInt = schedule
                        ? schedule.reduce((s, r) => s + r.interest, 0)
                        : 0;
                      const totalPay = schedule
                        ? schedule.reduce((s, r) => s + r.payment, 0)
                        : 0;
                      const equalInstallments =
                        schedule &&
                        schedule.length > 0 &&
                        schedule[0].payment === schedule[schedule.length - 1].payment;
                      return (
                        <div className="repayment-calculator" aria-live="polite">
                          <div className="repayment-calc-head">
                            <span>Frozen Installment Schedule Preview</span>
                            {schedule && schedule[0] && (
                              <span className="pill">
                                {isSemimonthly
                                  ? equalInstallments
                                    ? '15-day '
                                    : '15-day ≈ '
                                  : equalInstallments
                                  ? 'EMI '
                                  : 'EMI ≈ '}
                                {money(fromPaise(schedule[0].payment))}
                                {isSemimonthly ? '/due' : '/mo'}
                              </span>
                            )}
                          </div>
                          {previewErr && <p className="repayment-note">{previewErr}</p>}
                          {schedule && schedule.length > 0 && (
                            <>
                              <div className="repayment-breakdown">
                                <div className="repayment-row">
                                  <span>Schedule</span>
                                  <strong>
                                    {mNum} {mNum === 1 ? 'month' : 'months'} · {schedule.length}{' '}
                                    {schedule.length === 1 ? 'installment' : 'installments'} (
                                    {isSemimonthly ? 'Every 15 days' : 'Monthly on same date'})
                                  </strong>
                                </div>
                                <div className="repayment-row">
                                  <span>First Due Date</span>
                                  <strong>
                                    {scheduleWithDates[0]?.dueOn
                                      ? date(scheduleWithDates[0].dueOn)
                                      : '—'}
                                  </strong>
                                </div>
                                <div className="repayment-row">
                                  <span>Principal</span>
                                  <strong>{money(fromPaise(pPaise))}</strong>
                                </div>
                                <div className="repayment-row">
                                  <span>
                                    Total Interest ({rPct}%/mo × {mNum} mo = {totalRatePct}%)
                                  </span>
                                  <strong style={{color: 'var(--gold-text)'}}>
                                    {money(fromPaise(totalInt))}
                                  </strong>
                                </div>
                                <div className="repayment-row highlight">
                                  <span>
                                    Total Repayment ({schedule.length}{' '}
                                    {schedule.length === 1 ? 'installment' : 'installments'})
                                  </span>
                                  <strong>{money(fromPaise(totalPay))}</strong>
                                </div>
                              </div>
                              <div className="table-scroll installment-preview-table">
                                <table>
                                  <thead>
                                    <tr>
                                      <th>#</th>
                                      <th>Due</th>
                                      <th>Principal</th>
                                      <th>Interest</th>
                                      <th>Total</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {scheduleWithDates.map(row => (
                                      <tr key={row.number}>
                                        <td>#{row.number}</td>
                                        <td>{row.dueOn ? date(row.dueOn) : '—'}</td>
                                        <td>{money(fromPaise(row.principal))}</td>
                                        <td>{money(fromPaise(row.interest))}</td>
                                        <td><strong>{money(fromPaise(row.payment))}</strong></td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </>
                          )}
                        </div>
                      );
                    })()}

                  <label className="checkbox">
                    <input type="checkbox" name="approve" required />
                    {loanTermsMode === 'installment_flat_v2'
                      ? `I confirm the frozen installment schedule above (${loanRateDraft || '0'}%/mo × ${loanMonthsDraft || '0'} months = ${Number((Number(loanRateDraft || 0) * Number(loanMonthsDraft || 0)).toFixed(4))}% total interest on original principal; due ${loanInstallmentFrequency === 'semimonthly' ? 'every 15 days from Date given' : 'monthly on the same date from Date given'}); payments allocate chronologically across unpaid installments, clearing interest before principal.`
                      : 'I confirm monthly simple interest on remaining principal; first interest due on the same date next month from Date given; payments clear interest first; no compounding or extra late penalty.'}
                  </label>
                  <p className="fine">
                    A top-up creates a separate loan. For existing historical balances, use
                    the reviewed import procedure.
                  </p>
                </>
              )}
              {modal === 'payment' && (
                <>
                  <label htmlFor="payment-modal-client-select">
                    Client
                    <select
                      id="payment-modal-client-select"
                      value={paymentClient}
                      onChange={e => {
                        const nextClient = e.target.value;
                        setPaymentClient(nextClient);
                        const nextLoans = getPaymentSelectableLoans(
                          data.loans,
                          nextClient
                        );
                        setPaymentLoan(nextLoans[0]?.id || '');
                        clearPaymentAmounts();
                      }}
                    >
                      <option value="">All clients</option>
                      {paymentClientOptions.map(c => (
                        <option key={c.id} value={c.id}>
                          {c.name} · {c.customer_code}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label htmlFor="payment-modal-loan-select">
                    Loan
                    <select
                      id="payment-modal-loan-select"
                      name="loan"
                      value={effectivePaymentLoan}
                      onChange={e => {
                        setPaymentLoan(e.target.value);
                        setPaymentAmount('');
                        setPaymentInterestAmount('');
                        setPaymentCapitalAmount('');
                      }}
                      required
                    >
                      <option value="">
                        {visiblePaymentLoans.length
                          ? 'Select a loan'
                          : paymentClient
                          ? 'No unpaid loans for this client'
                          : 'No unpaid loans available'}
                      </option>
                      {visiblePaymentLoans.map(l => (
                        <option key={l.id} value={l.id}>
                          {client(l.client_id)?.name} · {l.id.slice(0, 8)} ·{' '}
                          {isInstallmentLoan(l)
                            ? `${getExpectedInstallmentCount(l) || l.installment_months || ''}x ${isSemimonthlyInstallmentLoan(l) ? '15-day EMI' : 'EMI'} · Max ${money(l.balance.max_payment ?? l.balance.total)}`
                            : `${money(l.balance.total)} (Principal: ${money(l.balance.principal)}, Interest: ${money(l.balance.interest)})`}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label htmlFor="payment-modal-date-input">
                    Payment date
                    <input
                      id="payment-modal-date-input"
                      name="date"
                      type="date"
                      required
                      disabled={!visiblePaymentLoans.length}
                      min={selectedPaymentLoan?.disbursed_on || undefined}
                      max={data.business_date || businessDate()}
                      value={paymentDate || data.business_date || businessDate()}
                      onChange={e => setPaymentDate(e.currentTarget.value)}
                    />
                    <small style={{fontSize: 11.5, color: 'var(--text-muted)', marginTop: 4, display: 'block'}}>
                      {paymentDate && paymentDate < (data.business_date || businessDate())
                        ? `Recording past payment for ${date(paymentDate)}${
                            !selectedPaymentIsInstallment && capitalPortionPaise > 0
                              ? ' · monthly interest charges after this date will recalculate from reduced capital.'
                              : '.'
                          }`
                        : `Defaults to today (${date(data.business_date || businessDate())}). Choose any past date from ${
                            selectedPaymentLoan ? date(selectedPaymentLoan.disbursed_on) : 'disbursement'
                          } onward.`}
                    </small>
                  </label>

                  {visiblePaymentLoans.length === 0 && (
                    <p className="fine" style={{marginTop: 0}}>
                      {paymentClient
                        ? 'This client has no unpaid loans to collect.'
                        : 'There are currently no unpaid loans to collect.'}
                    </p>
                  )}

                  {!selectedPaymentLoan || selectedPaymentIsInstallment ? (
                    <label htmlFor="payment-modal-amount-input">
                      Amount received (₹)
                      <input
                        id="payment-modal-amount-input"
                        name="amount"
                        type="number"
                        required
                        min="0.01"
                        max={
                          selectedPaymentLoan
                            ? Math.min(100000000, selectedPaymentMax)
                            : 100000000
                        }
                        step="0.01"
                        disabled={!visiblePaymentLoans.length}
                        value={paymentAmount}
                        onChange={e => setPaymentAmount(e.target.value)}
                        placeholder="Enter repayment amount"
                      />
                    </label>
                  ) : (
                    (() => {
                      const estInterestPaise =
                        estimateMonthlyInterestPaise(selectedPaymentLoan);
                      const postedInterestValue = fromPaise(availableInterestPaise);
                      const estInterestValue = fromPaise(estInterestPaise);
                      const remainingPrincipalValue = fromPaise(availablePrincipalPaise);
                      return (
                        <div className="fields">
                          <div className="split-field-col">
                            <label htmlFor="payment-modal-interest-input">
                              Interest category (₹)
                              <input
                                id="payment-modal-interest-input"
                                name="interest_amount"
                                type="number"
                                min="0"
                                max="100000000"
                                step="0.01"
                                value={paymentInterestAmount}
                                onChange={e => setPaymentInterestAmount(e.target.value)}
                                placeholder="0.00"
                              />
                            </label>
                            <div className="split-quick-row">
                              {availableInterestPaise > 0 ? (
                                <button
                                  type="button"
                                  className="quick-fill-btn"
                                  onClick={() =>
                                    setPaymentInterestAmount(String(postedInterestValue))
                                  }
                                >
                                  Posted due: {money(postedInterestValue)}
                                </button>
                              ) : (
                                estInterestPaise > 0 && (
                                  <button
                                    type="button"
                                    className="quick-fill-btn"
                                    onClick={() =>
                                      setPaymentInterestAmount(String(estInterestValue))
                                    }
                                  >
                                    Cycle est.: {money(estInterestValue)}
                                  </button>
                                )
                              )}
                              {monthlySplitPreview.interestPaise > 0 && (
                                <button
                                  type="button"
                                  className="quick-fill-btn"
                                  onClick={() => setPaymentInterestAmount('')}
                                >
                                  Clear
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="split-field-col">
                            <label htmlFor="payment-modal-capital-input">
                              Capital category (₹)
                              <input
                                id="payment-modal-capital-input"
                                name="capital_amount"
                                type="number"
                                min="0"
                                max={Math.min(100000000, remainingPrincipalValue)}
                                step="0.01"
                                value={paymentCapitalAmount}
                                onChange={e => setPaymentCapitalAmount(e.target.value)}
                                placeholder="0.00"
                              />
                            </label>
                            <div className="split-quick-row">
                              {availablePrincipalPaise > 0 && (
                                <button
                                  type="button"
                                  className="quick-fill-btn"
                                  onClick={() =>
                                    setPaymentCapitalAmount(String(remainingPrincipalValue))
                                  }
                                >
                                  Full capital: {money(remainingPrincipalValue)}
                                </button>
                              )}
                              {monthlySplitPreview.principalPaise > 0 && (
                                <button
                                  type="button"
                                  className="quick-fill-btn"
                                  onClick={() => setPaymentCapitalAmount('')}
                                >
                                  Clear
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })()
                  )}

                  {selectedPaymentLoan &&
                    (() => {
                      const effectiveBizDate = data.business_date || businessDate();
                      const dueSchedule = summarizePaymentLoanDueSchedule(
                        selectedPaymentLoan,
                        data.charges,
                        selectedPaymentInstallments,
                        data.payments,
                        paymentAmount,
                        monthlySplitPreview.interestPaise,
                        effectiveBizDate
                      );
                      return (
                        <div className="payment-schedule-card">
                          <div className="payment-schedule-bar">
                            <div className="payment-schedule-summary">
                              <div className="payment-schedule-chips">
                                <span className="payment-schedule-chip">
                                  <strong>{dueSchedule.scheduledCount}</strong>{' '}
                                  {dueSchedule.kind === 'monthly' ? 'posted' : 'scheduled'}
                                </span>
                                <span className="payment-schedule-chip is-paid">
                                  <strong>{dueSchedule.paidCount}</strong> paid
                                </span>
                                <span className="payment-schedule-chip is-pending">
                                  <strong>{dueSchedule.remainingCount}</strong> yet to pay
                                </span>
                              </div>
                              <small className="payment-schedule-target">
                                {dueSchedule.currentTargetDueOn ? (
                                  <>
                                    Currently paying toward:{' '}
                                    <strong>
                                      {dueSchedule.currentTargetLabel
                                        ? `${dueSchedule.currentTargetLabel} · `
                                        : ''}
                                      {date(dueSchedule.currentTargetDueOn)}
                                    </strong>{' '}
                                    ({money(fromPaise(dueSchedule.currentTargetRemainingPaise))})
                                  </>
                                ) : (
                                  'All scheduled dues paid'
                                )}
                              </small>
                            </div>
                            <button
                              type="button"
                              className="button secondary small"
                              aria-expanded={showPaymentSchedule}
                              onClick={() => setShowPaymentSchedule(s => !s)}
                            >
                              {showPaymentSchedule ? 'Hide due schedule' : 'View due schedule'}
                            </button>
                          </div>

                          {showPaymentSchedule && (
                            <div className="payment-schedule-table-wrap table-scroll">
                              <table>
                                <thead>
                                  <tr>
                                    <th>#</th>
                                    <th>Due date</th>
                                    <th>
                                      {dueSchedule.kind === 'installment'
                                        ? 'Principal'
                                        : 'Capital basis'}
                                    </th>
                                    <th>
                                      {dueSchedule.kind === 'installment'
                                        ? 'Interest'
                                        : 'Interest due'}
                                    </th>
                                    <th>Total due</th>
                                    <th>Paid</th>
                                    <th>Remaining</th>
                                    <th>Status</th>
                                    <th>Action</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {dueSchedule.rows.map(row => (
                                    <tr
                                      key={row.key}
                                      className={
                                        (row.draftAppliedPaise > 0
                                          ? 'schedule-row-applying '
                                          : '') +
                                        (row.isCurrentTarget ? 'schedule-row-current' : '')
                                      }
                                    >
                                      <td>
                                        <strong>{row.numberLabel}</strong>
                                      </td>
                                      <td>{date(row.dueOn)}</td>
                                      <td className="num">
                                        {money(fromPaise(row.principalPaise))}
                                      </td>
                                      <td className="num">
                                        {money(fromPaise(row.interestPaise))}
                                      </td>
                                      <td className="num">
                                        <strong>{money(fromPaise(row.totalDuePaise))}</strong>
                                      </td>
                                      <td className="num">
                                        {money(fromPaise(row.paidPaise))}
                                      </td>
                                      <td className="num">
                                        {money(fromPaise(row.remainingPaise))}
                                      </td>
                                      <td>
                                        <div className="installment-status-cell">
                                          <span
                                            className={
                                              'borrower-charge-badge ' +
                                              chargeBadgeTone(row.status)
                                            }
                                          >
                                            {row.statusLabel}
                                          </span>
                                          {row.isCurrentTarget && (
                                            <span className="schedule-applying-pill is-target">
                                              {row.isUpcomingForecast
                                                ? 'Next due'
                                                : 'Paying next'}
                                            </span>
                                          )}
                                          {row.draftAppliedPaise > 0 && (
                                            <span className="schedule-applying-pill">
                                              +{money(fromPaise(row.draftAppliedPaise))}
                                            </span>
                                          )}
                                        </div>
                                      </td>
                                      <td>
                                        {!row.isPaid && row.remainingPaise > 0 ? (
                                          <button
                                            type="button"
                                            className="quick-fill-btn"
                                            onClick={() => {
                                              if (dueSchedule.kind === 'installment') {
                                                setPaymentAmount(
                                                  String(
                                                    fromPaise(row.cumulativeRemainingPaise)
                                                  )
                                                );
                                              } else {
                                                setPaymentInterestAmount(
                                                  String(
                                                    fromPaise(row.cumulativeRemainingPaise)
                                                  )
                                                );
                                              }
                                            }}
                                          >
                                            {dueSchedule.kind === 'installment'
                                              ? `Pay thru ${row.numberLabel}`
                                              : row.isUpcomingForecast
                                              ? 'Fill next est.'
                                              : `Clear thru ${row.numberLabel}`}
                                          </button>
                                        ) : (
                                          <small className="muted">—</small>
                                        )}
                                      </td>
                                    </tr>
                                  ))}
                                  {!dueSchedule.rows.length && (
                                    <tr>
                                      <td colSpan={9} className="empty">
                                        No due schedule entries posted yet for this loan.
                                      </td>
                                    </tr>
                                  )}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      );
                    })()}

                  {selectedPaymentLoan &&
                    (() => {
                      const effectiveBizDate = data.business_date || businessDate();
                      const instLedger = selectedPaymentIsInstallment
                        ? allocateLoanInstallments(
                            selectedPaymentLoan,
                            selectedPaymentInstallments,
                            effectiveBizDate
                          )
                        : null;
                      const nextInstDueAmount = instLedger?.nextInstallment
                        ? fromPaise(instLedger.nextInstallment.unpaidTotalPaise)
                        : 0;
                      const dueNowAmount = instLedger
                        ? fromPaise(instLedger.dueNowPaise)
                        : 0;
                      const monthlyCycleEstPaise = !selectedPaymentIsInstallment
                        ? estimateMonthlyInterestPaise(selectedPaymentLoan)
                        : 0;
                      return (
                        <div className="repayment-calculator" aria-live="polite">
                          <div className="repayment-calc-head">
                            <span>
                              {selectedPaymentIsInstallment
                                ? 'Installment Allocation Preview'
                                : 'Interest & Capital Split Preview'}
                            </span>
                            <div className="repayment-quick-buttons">
                              {selectedPaymentIsInstallment ? (
                                <>
                                  {dueNowAmount > 0 && (
                                    <button
                                      type="button"
                                      className="quick-fill-btn"
                                      onClick={() => setPaymentAmount(String(dueNowAmount))}
                                    >
                                      Due now: {money(dueNowAmount)}
                                    </button>
                                  )}
                                  {nextInstDueAmount > 0 && (
                                    <button
                                      type="button"
                                      className="quick-fill-btn"
                                      onClick={() =>
                                        setPaymentAmount(String(nextInstDueAmount))
                                      }
                                    >
                                      Next EMI: {money(nextInstDueAmount)}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="quick-fill-btn"
                                    onClick={() =>
                                      setPaymentAmount(String(selectedPaymentMax))
                                    }
                                  >
                                    Full Schedule: {money(selectedPaymentMax)}
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  className="quick-fill-btn"
                                  onClick={() => {
                                    setPaymentInterestAmount(
                                      availableInterestPaise > 0
                                        ? String(fromPaise(availableInterestPaise))
                                        : ''
                                    );
                                    setPaymentCapitalAmount(
                                      availablePrincipalPaise > 0
                                        ? String(fromPaise(availablePrincipalPaise))
                                        : ''
                                    );
                                  }}
                                >
                                  Settle all due: {money(selectedPaymentMax)}
                                </button>
                              )}
                            </div>
                          </div>
                          <div className="repayment-breakdown">
                            <div className="repayment-row">
                              <span>
                                {selectedPaymentIsInstallment
                                  ? 'Full Remaining Schedule'
                                  : 'Total Posted Due'}
                              </span>
                              <strong>{money(selectedPaymentMax)}</strong>
                            </div>
                            <div className="repayment-row">
                              <small>
                                {selectedPaymentIsInstallment
                                  ? '• Due / Overdue Interest'
                                  : '• Posted Unpaid Interest Due'}
                              </small>
                              <span className="money">
                                {money(selectedPaymentLoan.balance.interest)}
                              </span>
                            </div>
                            {!selectedPaymentIsInstallment &&
                              availableInterestPaise === 0 &&
                              monthlyCycleEstPaise > 0 && (
                                <div className="repayment-row">
                                  <small>
                                    • Upcoming Interest Est. ({date(selectedPaymentLoan.next_due_on)})
                                  </small>
                                  <span className="money">
                                    {money(fromPaise(monthlyCycleEstPaise))}
                                  </span>
                                </div>
                              )}
                            {!selectedPaymentIsInstallment &&
                              Number(selectedPaymentLoan.balance.advance_interest || 0) > 0 && (
                                <div className="repayment-row">
                                  <small>• Advance Interest Already Credited</small>
                                  <span className="money">
                                    {money(selectedPaymentLoan.balance.advance_interest || 0)}
                                  </span>
                                </div>
                              )}
                            <div className="repayment-row">
                              <small>• Remaining Capital</small>
                              <span className="money">
                                {money(selectedPaymentLoan.balance.principal)}
                              </span>
                            </div>
                            <div className="repayment-row highlight">
                              <span>
                                {selectedPaymentIsInstallment
                                  ? 'Payment Breakdown:'
                                  : 'Receipt Summary:'}
                              </span>
                              <span />
                            </div>
                            <div className="repayment-row">
                              <span>
                                {selectedPaymentIsInstallment
                                  ? '1. Interest Cleared (first):'
                                  : '1. Interest Category:'}
                              </span>
                              <strong style={{color: 'var(--gold-text)'}}>
                                {money(interestPortion)}
                              </strong>
                            </div>
                            <div className="repayment-row">
                              <span>
                                {selectedPaymentIsInstallment
                                  ? '2. Capital Reduced:'
                                  : '2. Capital Category:'}
                              </span>
                              <strong style={{color: 'var(--teal-text)'}}>
                                {money(capitalPortion)}
                              </strong>
                            </div>
                            {!selectedPaymentIsInstallment && (
                              <div className="repayment-row">
                                <span>Total Receipt Amount:</span>
                                <strong style={{color: 'var(--text)'}}>
                                  {money(fromPaise(monthlySplitPreview.totalPaise))}
                                </strong>
                              </div>
                            )}
                            <div className="repayment-row highlight">
                              <span>New Remaining Principal:</span>
                              <strong style={{color: 'var(--text)'}}>
                                {money(
                                  fromPaise(
                                    Math.max(
                                      0,
                                      toPaise(selectedPaymentLoan.balance.principal) -
                                        capitalPortionPaise
                                    )
                                  )
                                )}
                              </strong>
                            </div>
                            {!selectedPaymentIsInstallment && (
                              <div className="repayment-row">
                                <small>• Posted Interest Remaining After Receipt</small>
                                <span className="money">
                                  {money(
                                    fromPaise(monthlySplitPreview.remainingPostedInterestPaise)
                                  )}
                                </span>
                              </div>
                            )}
                          </div>
                          {selectedInstallmentPreview &&
                            selectedInstallmentPreview.allocations.length > 0 && (
                              <div className="installment-alloc-preview-list">
                                <small>Installments covered by this payment:</small>
                                {selectedInstallmentPreview.allocations.map(a => (
                                  <div key={a.installmentNumber} className="repayment-row">
                                    <span>
                                      #{a.installmentNumber} ({date(a.dueOn)})
                                    </span>
                                    <span>
                                      {money(fromPaise(a.interestPaise))} int +{' '}
                                      {money(fromPaise(a.principalPaise))} cap
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          {!selectedPaymentIsInstallment &&
                            monthlySplitPreview.capitalExceedsRemaining && (
                              <p className="repayment-note" style={{color: '#fca5a5'}}>
                                Capital entered exceeds remaining principal (
                                {money(selectedPaymentLoan.balance.principal)}).
                              </p>
                            )}
                          {!selectedPaymentIsInstallment &&
                            monthlySplitPreview.advanceInterestPaise > 0 && (
                              <p className="repayment-note" style={{color: '#95c9df'}}>
                                Includes{' '}
                                {money(fromPaise(monthlySplitPreview.advanceInterestPaise))}{' '}
                                pre-posting / advance interest credited toward the next monthly
                                due charge.
                              </p>
                            )}
                          <p className="repayment-note">
                            {selectedPaymentIsInstallment ? (
                              <>
                                Conforms to{' '}
                                <code>
                                  {selectedPaymentLoan?.terms_code || 'installment_flat_v1'}
                                </code>
                                . Payments allocate chronologically across unpaid installments,
                                clearing interest before principal on each installment.
                              </>
                            ) : (
                              <>
                                Custom <code>monthly_remaining_v1</code> category split. Enter
                                Interest, Capital, or both based on what is due; any unpaid posted
                                interest stays separate from remaining capital.
                              </>
                            )}
                          </p>
                        </div>
                      );
                    })()}

                  <div className="fields">
                    <label htmlFor="payment-modal-method-select">
                      Method
                      <select id="payment-modal-method-select" name="method">
                        <option value="cash">Cash</option>
                        <option value="bank">Bank transfer</option>
                        <option value="upi">UPI</option>
                        <option value="other">Other</option>
                      </select>
                    </label>
                    <Field label="Reference (optional)" name="reference" maxLength={200} />
                  </div>
                  <p className="fine">
                    Receipts cannot be deleted once recorded. A tamper-evident sequential ID
                    is assigned in Supabase.
                  </p>
                </>
              )}
              {modal === 'credentials' && (
                <>
                  <p className="muted">
                    Save the client password into your browser-encrypted secret wallet. The
                    wallet copy is encrypted in your browser before it is saved.
                  </p>
                  <label>
                    Password
                    <input
                      name="password"
                      type="password"
                      autoComplete="new-password"
                      required
                      minLength={12}
                      maxLength={128}
                    />
                  </label>
                  <label>
                    Private notes for this client
                    <textarea
                      name="notes"
                      placeholder="Leave blank to keep existing wallet notes, or enter notes (e.g. Identity documents, guarantor details…)"
                      maxLength={20000}
                    />
                  </label>
                  <p className="fine">
                    Your financer wallet password never leaves your browser. Leaving private notes blank preserves any existing notes saved in the secret wallet.
                  </p>
                </>
              )}
              {modal === 'question' && (
                <>
                  {owner && (
                    <>
                      <label htmlFor="question-modal-client-select">Client</label>
                      <select
                        id="question-modal-client-select"
                        name="client"
                        defaultValue={chosenClient}
                        required
                      >
                        <option value="">Select a client</option>
                        {data.clients.map(c => (
                          <option key={c.id} value={c.id}>
                            {c.name} · {c.customer_code}
                          </option>
                        ))}
                      </select>
                    </>
                  )}
                  <Field label="Subject" name="subject" required maxLength={150} />
                  <label>
                    Your question
                    <textarea name="body" required maxLength={4000} />
                  </label>
                </>
              )}
              <ErrorText message={formError} />
              {modal !== 'delete_client' && modal !== 'delete_loan' && modal !== 'purge_ledger' && (
                <button
                  type="submit"
                  className="button primary full"
                  disabled={
                    saving || (modal === 'payment' && !visiblePaymentLoans.length)
                  }
                >
                  <span>{saving ? 'Saving securely…' : 'Save to Supabase'}</span>
                  {!saving && <ArrowRightIcon size={14} />}
                </button>
              )}
            </form>
          )}
        </ModalFrame>
      )}

      {receipt && (
        <ModalFrame title="Payment receipt" onClose={() => setReceipt(null)}>
          <div className="receipt">
            <span className="eyebrow">VELMURUGAN CAPITAL</span>
            <h2>{money(receipt.amount)}</h2>
            <p>Payment received · {date(receipt.paid_on)}</p>
            <dl>
              <dt>Receipt ID</dt>
              <dd>
                <div style={{display: 'flex', alignItems: 'center', gap: 6}}>
                  <span>{receipt.id}</span>
                  <CopyButton text={receipt.id} label="Receipt ID" />
                </div>
              </dd>
              <dt>Client</dt>
              <dd>{client(loan(receipt.loan_id)?.client_id || '')?.name}</dd>
              <dt>Customer ID</dt>
              <dd>{client(loan(receipt.loan_id)?.client_id || '')?.customer_code}</dd>
              <dt>Loan</dt>
              <dd>{receipt.loan_id}</dd>
              <dt>Interest paid</dt>
              <dd>{money(receipt.interest_paid)}</dd>
              <dt>Capital paid</dt>
              <dd>{money(receipt.principal_paid)}</dd>
              <dt>Method / reference</dt>
              <dd>
                {receipt.method} · {receipt.reference || '—'}
              </dd>
              {(data.installment_allocations || []).some(a => a.payment_id === receipt.id) && (
                <>
                  <dt>Installments</dt>
                  <dd>
                    {(data.installment_allocations || [])
                      .filter(a => a.payment_id === receipt.id)
                      .sort((a, b) => a.installment_number - b.installment_number)
                      .map(
                        a =>
                          `#${a.installment_number} (${money(a.interest_paid)} int + ${money(a.principal_paid)} cap)`
                      )
                      .join(', ')}
                  </dd>
                </>
              )}
            </dl>
            <div className="receipt-modal-actions">
              <button
                type="button"
                className="button primary"
                onClick={() => downloadReceiptFile(receipt)}
              >
                Download receipt
              </button>
              <button
                type="button"
                className="button secondary"
                onClick={() => window.print()}
              >
                Print / Save PDF
              </button>
            </div>
          </div>
        </ModalFrame>
      )}

      {!owner && (
        <nav className="borrower-bottom-nav" aria-label="Borrower Navigation">
          <button
            type="button"
            className={'bottom-nav-item ' + (page === 'overview' ? 'active' : '')}
            onClick={() => {
              setPage('overview');
              setSelectedLoanId(null);
              setLoansFilter('active');
              setReceipt(null);
              window.scrollTo({top: 0, behavior: 'smooth'});
            }}
            aria-current={page === 'overview' ? 'page' : undefined}
          >
            <OverviewIcon size={20} />
            <span>Home</span>
          </button>
          <button
            type="button"
            className={'bottom-nav-item ' + (page === 'loans' ? 'active' : '')}
            onClick={() => {
              setPage('loans');
              setSelectedLoanId(null);
              setLoansFilter('active');
              setReceipt(null);
              window.scrollTo({top: 0, behavior: 'smooth'});
            }}
            aria-current={page === 'loans' ? 'page' : undefined}
          >
            <LoansIcon size={20} />
            <span>Loans</span>
          </button>
          <button
            type="button"
            className={'bottom-nav-item ' + (page === 'profile' ? 'active' : '')}
            onClick={() => {
              setPage('profile');
              setSelectedLoanId(null);
              setLoansFilter('active');
              setReceipt(null);
              window.scrollTo({top: 0, behavior: 'smooth'});
            }}
            aria-current={page === 'profile' ? 'page' : undefined}
          >
            <UserIcon size={20} />
            <span>Profile</span>
          </button>
        </nav>
      )}
    </div>
  );
}

function PageIntro({
  eyebrow,
  title,
  subtitle,
  actions
}: {
  eyebrow: string;
  title: string;
  subtitle: string;
  actions?: ReactNode;
}) {
  return (
    <div className="page-intro">
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        <p className="muted">{subtitle}</p>
      </div>
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}

function Stat({
  label,
  value,
  hint,
  feature,
  onClick
}: {
  label: string;
  value: string;
  hint?: string;
  feature?: boolean;
  onClick?: () => void;
}) {
  return (
    <section
      className={'stat ' + (feature ? 'feature' : '') + (onClick ? ' clickable' : '')}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={
        onClick
          ? e => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onClick();
              }
            }
          : undefined
      }
    >
      <div className="stat-head">
        <p>{label}</p>
        {onClick && <span className="stat-arrow" aria-hidden="true">→</span>}
      </div>
      <strong>{value}</strong>
      {hint && <small>{hint}</small>}
    </section>
  );
}

function OwnerOverviewExcelSheet({
  workspace,
  businessDateValue,
  onBackSummary,
  onDetail,
  onPayment,
  onGiveMoney,
  onNotify
}: {
  workspace: Workspace;
  businessDateValue: string;
  onBackSummary: () => void;
  onDetail: (c: Client) => void;
  onPayment: (l: Loan) => void;
  onGiveMoney: (clientId: string) => void;
  onNotify: (msg: string) => void;
}) {
  const [filter, setFilter] = useState<OverviewSheetFilter>('all');
  const [sort, setSort] = useState<OverviewSheetSort>('unpaid_first');
  const [sheetSearch, setSheetSearch] = useState('');

  const model = buildOverviewExcelSheet(workspace, {
    filter,
    sort,
    search: sheetSearch,
    businessDate: businessDateValue
  });
  const summary = model.portfolioSummary;
  const totals = model.visibleTotals;

  const filterOptions: {id: OverviewSheetFilter; label: string; count: number}[] = [
    {id: 'all', label: 'All loans & clients', count: summary.totalLoansCount + summary.noLoanMembersCount},
    {id: 'unpaid_interest', label: 'Unpaid interest', count: summary.unpaidLoansCount},
    {id: 'paid_interest', label: 'Interest cleared', count: summary.paidLoansCount},
    {id: 'active', label: 'Active loans', count: summary.activeLoansCount},
    {id: 'closed', label: 'Closed', count: summary.closedLoansCount}
  ];

  return (
    <section className="panel excel-sheet-panel">
      <div className="excel-print-header">
        <strong>VELMURUGAN CAPITAL — CLIENT INTEREST & CAPITAL EXCEL SHEET</strong>
        <span>
          As of {date(businessDateValue)} · Clients: {summary.totalClientsCount} · Unpaid Interest Members:{' '}
          {summary.unpaidInterestMembersCount} · Interest Cleared (Active): {summary.paidInterestMembersCount} · Closed:{' '}
          {summary.closedMembersCount} · Capital Remaining: {money(fromPaise(summary.totalCapitalRemainingPaise))} · Unpaid Interest:{' '}
          {money(fromPaise(summary.totalInterestUnpaidPaise))}
        </span>
      </div>

      <div className="panel-head excel-sheet-head">
        <div>
          <h2>
            Client Interest & Capital Excel Sheet{' '}
            <small>
              {totals.clientCount} {totals.clientCount === 1 ? 'client' : 'clients'} ·{' '}
              {totals.loanCount} {totals.loanCount === 1 ? 'loan' : 'loans'}
            </small>
          </h2>
          <p className="muted" style={{marginTop: 4, fontSize: 12.5}}>
            All loans for the same client stay grouped together consecutively — any newly added loan appears right under that client.
          </p>
        </div>
        <div className="excel-sheet-actions">
          <button type="button" className="button secondary small" onClick={onBackSummary}>
            ← Overview summary
          </button>
          <button
            type="button"
            className="button primary small"
            onClick={() => {
              const bytes = buildOverviewXlsx(model);
              downloadOverviewXlsx(
                `velmurugan-capital-overview-sheet-${businessDateValue || businessDate()}.xlsx`,
                bytes
              );
              onNotify('Excel sheet (.xlsx) downloaded.');
            }}
          >
            <DownloadIcon size={14} /> Download Excel (.xlsx)
          </button>
          <button
            type="button"
            className="button secondary small"
            onClick={() => {
              const csv = buildOverviewCsv(model);
              downloadOverviewCsv(
                `velmurugan-capital-overview-sheet-${businessDateValue || businessDate()}.csv`,
                csv
              );
              onNotify('Spreadsheet (.csv) downloaded.');
            }}
          >
            Export CSV
          </button>
          <button
            type="button"
            className="button secondary small"
            onClick={() => window.print()}
          >
            <PrinterIcon size={14} /> Print hard copy
          </button>
        </div>
      </div>

      <div className="excel-sheet-kpi-grid">
        <div className="excel-kpi-card">
          <small>Total members</small>
          <strong>{summary.totalClientsCount}</strong>
          <span>{summary.borrowersWithLoansCount} with loans</span>
        </div>
        <div className={'excel-kpi-card ' + (summary.unpaidInterestMembersCount > 0 ? 'alert' : '')}>
          <small>Members yet to pay interest</small>
          <strong>{summary.unpaidInterestMembersCount}</strong>
          <span>
            {summary.overdueMembersCount > 0
              ? `${summary.overdueMembersCount} overdue · `
              : ''}
            {money(fromPaise(summary.totalInterestUnpaidPaise))} unpaid
          </span>
        </div>
        <div className="excel-kpi-card ok">
          <small>Members interest paid / cleared</small>
          <strong>{summary.paidInterestMembersCount}</strong>
          <span>
            {summary.closedMembersCount > 0
              ? `+ ${summary.closedMembersCount} closed · `
              : ''}
            {money(fromPaise(summary.totalInterestPaidPaise))} total paid
          </span>
        </div>
        <div className="excel-kpi-card">
          <small>Total capital remaining</small>
          <strong>{money(fromPaise(summary.totalCapitalRemainingPaise))}</strong>
          <span>
            Out of {money(fromPaise(summary.totalOriginalPrincipalPaise))} disbursed
          </span>
        </div>
      </div>

      <div className="excel-sheet-toolbar">
        <div className="excel-sheet-filters" role="group" aria-label="Filter Excel sheet rows">
          {filterOptions.map(opt => (
            <button
              key={opt.id}
              type="button"
              className={'excel-filter-chip ' + (filter === opt.id ? 'active' : '')}
              onClick={() => setFilter(opt.id)}
            >
              {opt.label} <span>{opt.count}</span>
            </button>
          ))}
        </div>
        <div className="excel-sheet-controls">
          <select
            aria-label="Sort Excel sheet by"
            value={sort}
            onChange={e => setSort(e.target.value as OverviewSheetSort)}
          >
            <option value="unpaid_first">Sort: Unpaid interest first</option>
            <option value="client_name">Sort: Client name (A–Z)</option>
            <option value="capital_desc">Sort: Capital remaining (High–Low)</option>
            <option value="due_date">Sort: Earliest due date</option>
          </select>
          <input
            type="search"
            className="search"
            placeholder="Search client name, ID or phone…"
            value={sheetSearch}
            onChange={e => setSheetSearch(e.target.value)}
            aria-label="Search client Excel sheet"
          />
        </div>
      </div>

      <div className="excel-sheet-wrap">
        <table className="excel-sheet-table">
          <thead>
            <tr>
              <th>S.No</th>
              <th>Client</th>
              <th>Loan & Type</th>
              <th>Disbursed</th>
              <th>Due Date</th>
              <th>Rate</th>
              <th className="num">Loan Amount</th>
              <th className="num">Next Interest</th>
              <th className="num">Interest Paid</th>
              <th className="num">Interest Unpaid</th>
              <th className="num">Capital Remaining</th>
              <th className="num">Total Balance</th>
              <th>Last Paid</th>
              <th>Status</th>
              <th className="excel-col-actions">Actions</th>
            </tr>
          </thead>
          <tbody>
            {model.rows.length === 0 ? (
              <tr>
                <td colSpan={15}>
                  <p className="empty">No client loans match this filter or search.</p>
                </td>
              </tr>
            ) : (
              model.rows.map((row, idx) => {
                if (row.kind === 'subtotal') {
                  return (
                    <tr
                      key={`sub-${row.client.id}-${idx}`}
                      className="excel-row-subtotal"
                    >
                      <td></td>
                      <td colSpan={2}>
                        <strong>
                          Client Total — {row.client.name} ({row.loanCount} loans)
                        </strong>
                        <small>{row.client.customer_code}</small>
                      </td>
                      <td colSpan={3} className="muted">
                        Grouped client subtotal
                      </td>
                      <td className="num">
                        <strong>{money(fromPaise(row.originalPrincipalPaise))}</strong>
                      </td>
                      <td className="num">
                        <strong>{money(fromPaise(row.estNextInterestPaise))}</strong>
                      </td>
                      <td className="num">
                        <strong>{money(fromPaise(row.interestPaidPaise))}</strong>
                      </td>
                      <td className={'num ' + (row.interestUnpaidPaise > 0 ? 'excel-cell-unpaid' : '')}>
                        <strong>{money(fromPaise(row.interestUnpaidPaise))}</strong>
                      </td>
                      <td className="num">
                        <strong>{money(fromPaise(row.capitalRemainingPaise))}</strong>
                      </td>
                      <td className="num">
                        <strong>{money(fromPaise(row.totalBalancePaise))}</strong>
                      </td>
                      <td></td>
                      <td>
                        <span className={'excel-status-pill ' + (row.hasUnpaidInterest ? 'unpaid' : 'paid')}>
                          {row.hasUnpaidInterest ? 'UNPAID' : 'CLEAR'}
                        </span>
                      </td>
                      <td className="excel-col-actions">
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => onGiveMoney(row.client.id)}
                        >
                          + Loan
                        </button>
                      </td>
                    </tr>
                  );
                }

                const continuation = !row.isFirstForClient;
                return (
                  <tr
                    key={`${row.client.id}-${row.loan?.id || 'none'}`}
                    className={
                      (continuation ? 'excel-row-continuation ' : '') +
                      (row.isLastForClient ? 'excel-row-group-end ' : '')
                    }
                  >
                    <td className="excel-sno">{row.sNo}</td>
                    <td>
                      <button
                        type="button"
                        className="excel-client-btn"
                        onClick={() => onDetail(row.client)}
                        title="View client details"
                      >
                        <strong>
                          {continuation ? `↳ ${row.client.name}` : row.client.name}
                        </strong>
                        <small>
                          {row.client.customer_code}
                          {row.client.phone ? ` · ${row.client.phone}` : ''}
                          {row.clientLoanCount > 1
                            ? ` · Loan ${row.loanIndexInClient}/${row.clientLoanCount}`
                            : ''}
                        </small>
                      </button>
                    </td>
                    <td>
                      <strong>{row.loanRef}</strong>
                      <small>{row.loanTypeLabel}</small>
                    </td>
                    <td>{row.disbursedOn ? date(row.disbursedOn) : '—'}</td>
                    <td>
                      {row.dueDate ? date(row.dueDate) : row.closed ? 'Settled' : '—'}
                    </td>
                    <td>{row.rateLabel}</td>
                    <td className="num">{money(fromPaise(row.originalPrincipalPaise))}</td>
                    <td className="num">{money(fromPaise(row.estNextInterestPaise))}</td>
                    <td className="num excel-cell-paid">
                      {money(fromPaise(row.interestPaidPaise))}
                    </td>
                    <td className={'num ' + (row.interestUnpaidPaise > 0 ? 'excel-cell-unpaid' : '')}>
                      {money(fromPaise(row.interestUnpaidPaise))}
                    </td>
                    <td className="num">{money(fromPaise(row.capitalRemainingPaise))}</td>
                    <td className="num">
                      <strong>{money(fromPaise(row.totalBalancePaise))}</strong>
                    </td>
                    <td>{row.lastPaidOn ? date(row.lastPaidOn) : '—'}</td>
                    <td>
                      <span className={'excel-status-pill ' + row.statusKind}>
                        {row.statusLabel}
                      </span>
                    </td>
                    <td className="excel-col-actions">
                      {row.loan && Number(row.loan.balance.max_payment ?? row.loan.balance.total) > 0 ? (
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => onPayment(row.loan!)}
                        >
                          Collect
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => onGiveMoney(row.client.id)}
                        >
                          + Loan
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
          {model.rows.length > 0 && (
            <tfoot>
              <tr className="excel-row-grand-total">
                <td>TOTAL</td>
                <td>
                  <strong>
                    {totals.clientCount} {totals.clientCount === 1 ? 'client' : 'clients'}
                  </strong>
                  <small>
                    {totals.loanCount} {totals.loanCount === 1 ? 'loan' : 'loans'}
                  </small>
                </td>
                <td colSpan={4}>Grand Total</td>
                <td className="num">{money(fromPaise(totals.originalPrincipalPaise))}</td>
                <td className="num">{money(fromPaise(totals.estNextInterestPaise))}</td>
                <td className="num">{money(fromPaise(totals.interestPaidPaise))}</td>
                <td className="num">{money(fromPaise(totals.interestUnpaidPaise))}</td>
                <td className="num">{money(fromPaise(totals.capitalRemainingPaise))}</td>
                <td className="num">{money(fromPaise(totals.totalBalancePaise))}</td>
                <td colSpan={2}></td>
                <td className="excel-col-actions"></td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </section>
  );
}

function ClientTable({
  clients,
  loans,
  onView,
  onDetail
}: {
  clients: Client[];
  loans: Loan[];
  onView: (id: string) => void;
  onDetail?: (c: Client) => void;
}) {
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Client</th>
            <th>Capital</th>
            <th>Interest</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {clients.map(c => {
            const ls = loans.filter(l => l.client_id === c.id);
            return (
              <tr key={c.id}>
                <td>
                  <div
                    className="person"
                    style={{cursor: onDetail ? 'pointer' : 'default'}}
                    onClick={() => onDetail && onDetail(c)}
                  >
                    <span className="avatar">{avatarInitial(c.name)}</span>
                    <div>
                      <strong>{c.name}</strong>
                      <small>{c.customer_code}</small>
                    </div>
                  </div>
                </td>
                <td>
                  {money(sumMoney(ls.map(l => l.balance.principal)))}
                </td>
                <td>
                  {money(sumMoney(ls.map(l => l.balance.interest)))}
                </td>
                <td>
                  <div style={{display: 'flex', gap: 6, alignItems: 'center'}}>
                    {onDetail && (
                      <button
                        type="button"
                        className="button secondary small"
                        onClick={() => onDetail(c)}
                      >
                        Details
                      </button>
                    )}
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => onView(c.id)}
                    >
                      Loans <ChevronRightIcon size={12} />
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!clients.length && <p className="empty">No client records yet.</p>}
    </div>
  );
}

function OwnerLoansWorkspace({
  clients,
  loans,
  installments,
  businessDateValue,
  chosenClient,
  search,
  onChangeSearch,
  onSelectClient,
  onGiveMoney,
  onPayment,
  onEditRate,
  onDeleteLoan
}: {
  clients: Client[];
  loans: Loan[];
  installments: LoanInstallment[];
  businessDateValue: string;
  chosenClient: string;
  search: string;
  onChangeSearch: (value: string) => void;
  onSelectClient: (clientId: string) => void;
  onGiveMoney: (clientId?: string) => void;
  onPayment: (loan: Loan) => void;
  onEditRate: (loan: Loan) => void;
  onDeleteLoan: (loan: Loan) => void;
}) {
  const boxes = summarizeClientLoanBoxes(
    clients,
    loans,
    installments,
    businessDateValue
  );
  const selectedBox = chosenClient
    ? boxes.find(b => b.client.id === chosenClient)
    : undefined;

  if (selectedBox) {
    const monthlyLoans = selectedBox.items
      .filter(i => i.kind === 'monthly')
      .map(i => i.loan);
    const installmentLoans = selectedBox.items
      .filter(i => i.kind === 'installment')
      .map(i => i.loan);
    const firstPayable = selectedBox.items.find(i => !i.settled)?.loan;

    return (
      <>
        <div className="loans-drilldown-bar">
          <button
            type="button"
            className="button secondary small"
            onClick={() => onSelectClient('')}
          >
            ← All client boxes
          </button>
          <select
            id="loans-client-select"
            value={chosenClient}
            onChange={e => onSelectClient(e.target.value)}
            aria-label="Switch client"
          >
            <option value="">All client boxes</option>
            {boxes.map(b => (
              <option key={b.client.id} value={b.client.id}>
                {b.client.name} · {b.client.customer_code} ({b.items.length})
              </option>
            ))}
          </select>
        </div>

        <PageIntro
          eyebrow={`CLIENT LOANS · ${selectedBox.client.customer_code}`}
          title={selectedBox.client.name}
          subtitle={`${selectedBox.items.length} loan${selectedBox.items.length === 1 ? '' : 's'} received · ${selectedBox.monthlyCount} monthly interest · ${selectedBox.installmentCount} installment · Total outstanding ${money(fromPaise(selectedBox.totalOutstandingPaise))}`}
          actions={
            <>
              {firstPayable && (
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => onPayment(firstPayable)}
                >
                  <GetMoneyIcon size={15} /> Get money
                </button>
              )}
              <button
                type="button"
                className="button primary"
                onClick={() => onGiveMoney(selectedBox.client.id)}
              >
                <GiveMoneyIcon size={15} /> Give money
              </button>
            </>
          }
        />

        {monthlyLoans.length > 0 && (
          <section className="client-loans-group">
            <div className="loans-group-head">
              <h3>
                Monthly interest loans <small>{monthlyLoans.length}</small>
              </h3>
            </div>
            <LoanCards
              loans={monthlyLoans}
              clients={clients}
              installments={installments}
              businessDateValue={businessDateValue}
              owner
              onPayment={onPayment}
              onEditRate={onEditRate}
              onDeleteLoan={onDeleteLoan}
            />
          </section>
        )}

        {installmentLoans.length > 0 && (
          <section className="client-loans-group">
            <div className="loans-group-head">
              <h3>
                Installment loans <small>{installmentLoans.length}</small>
              </h3>
            </div>
            <LoanCards
              loans={installmentLoans}
              clients={clients}
              installments={installments}
              businessDateValue={businessDateValue}
              owner
              onPayment={onPayment}
              onEditRate={onEditRate}
              onDeleteLoan={onDeleteLoan}
            />
          </section>
        )}

        {selectedBox.items.length === 0 && (
          <section className="panel">
            <p className="empty">
              No loans received by {selectedBox.client.name} yet.
            </p>
          </section>
        )}
      </>
    );
  }

  const query = search.trim().toLowerCase();
  const visibleBoxes = boxes.filter(
    b =>
      !query ||
      b.client.name.toLowerCase().includes(query) ||
      b.client.customer_code.toLowerCase().includes(query) ||
      b.client.phone.toLowerCase().includes(query) ||
      (b.client.alternate_phone || '').toLowerCase().includes(query)
  );

  return (
    <>
      <PageIntro
        eyebrow="CAPITAL & TERMS"
        title="Loans by client."
        subtitle="Every square box represents a client with the monthly-interest and installment loans they received. Click a box to open their loans."
        actions={
          <button
            type="button"
            className="button primary"
            onClick={() => onGiveMoney()}
          >
            <GiveMoneyIcon size={15} /> Give money
          </button>
        }
      />

      <div className="client-loan-toolbar">
        <input
          className="search"
          placeholder="Search client name, ID or phone…"
          value={search}
          onChange={e => onChangeSearch(e.target.value)}
          aria-label="Search clients on loans page"
        />
        <select
          id="loans-client-select"
          value={chosenClient}
          onChange={e => onSelectClient(e.target.value)}
          aria-label="Open a client's loans"
        >
          <option value="">All clients ({boxes.length})</option>
          {boxes.map(b => (
            <option key={b.client.id} value={b.client.id}>
              {b.client.name} · {b.client.customer_code} ({b.items.length})
            </option>
          ))}
        </select>
      </div>

      <div className="client-loan-box-grid">
        {visibleBoxes.map(box => {
          const badgeText =
            box.items.length === 0
              ? 'No loans'
              : box.attentionCount > 0
              ? `${box.attentionCount} need attention`
              : box.activeCount === 0
              ? 'Settled'
              : `${box.items.length} ${box.items.length === 1 ? 'loan' : 'loans'}`;

          return (
            <button
              key={box.client.id}
              type="button"
              className={
                'client-loan-box' +
                (box.attentionCount > 0 ? ' has-attention' : '') +
                (box.items.length === 0 ? ' is-empty' : '')
              }
              onClick={() => onSelectClient(box.client.id)}
            >
              <div className="client-loan-box-head">
                <div className="client-loan-box-identity">
                  <span className="avatar">{avatarInitial(box.client.name)}</span>
                  <div>
                    <strong>{box.client.name}</strong>
                    <small>{box.client.customer_code}</small>
                  </div>
                </div>
                <span className={'badge ' + (box.attentionCount > 0 ? 'warm' : '')}>
                  {badgeText}
                </span>
              </div>

              <div className="client-loan-box-totals">
                <div>
                  <small>Total outstanding</small>
                  <strong>{money(fromPaise(box.totalOutstandingPaise))}</strong>
                </div>
                <div className="client-loan-box-tags">
                  {box.monthlyCount > 0 && (
                    <span className="client-loan-type-tag">
                      {box.monthlyCount} monthly
                    </span>
                  )}
                  {box.installmentCount > 0 && (
                    <span className="client-loan-type-tag">
                      {box.installmentCount} installment
                    </span>
                  )}
                </div>
              </div>

              <div className="client-loan-box-list">
                {box.items.slice(0, 4).map(item => (
                  <div key={item.loan.id} className="client-loan-mini-row">
                    <div className="client-loan-mini-main">
                      <strong>{item.kindLabel}</strong>
                      <small>
                        #{item.loan.id.slice(0, 8).toUpperCase()} · {item.rateLabel}
                      </small>
                    </div>
                    <div className="client-loan-mini-right">
                      <strong>
                        {money(
                          fromPaise(
                            item.settled ? item.originalPaise : item.outstandingPaise
                          )
                        )}
                      </strong>
                      <small className={item.hasAttention ? 'warn-text' : ''}>
                        {item.statusLabel}
                      </small>
                    </div>
                  </div>
                ))}
                {box.items.length > 4 && (
                  <p className="client-loan-box-more">
                    +{box.items.length - 4} more loan{box.items.length - 4 === 1 ? '' : 's'} inside
                  </p>
                )}
                {box.items.length === 0 && (
                  <p className="client-loan-box-empty">
                    No loans issued yet for this client.
                  </p>
                )}
              </div>

              <div className="client-loan-box-foot">
                <span>
                  {box.items.length > 0
                    ? `View ${box.items.length} ${box.items.length === 1 ? 'loan' : 'loans'}`
                    : 'Open client account'}
                </span>
                <ChevronRightIcon size={14} />
              </div>
            </button>
          );
        })}
      </div>

      {!visibleBoxes.length && (
        <section className="panel">
          <p className="empty">
            {search ? 'No client matches your search.' : 'No clients added yet.'}
          </p>
        </section>
      )}
    </>
  );
}

function LoanCards({
  loans,
  clients,
  installments = [],
  businessDateValue,
  owner,
  onPayment,
  onEditRate,
  onDeleteLoan
}: {
  loans: Loan[];
  clients: Client[];
  installments?: LoanInstallment[];
  businessDateValue?: string;
  owner: boolean;
  onPayment: (l: Loan) => void;
  onEditRate?: (l: Loan) => void;
  onDeleteLoan?: (l: Loan) => void;
}) {
  const effectiveDate = businessDateValue || businessDate();
  return (
    <div className="loan-grid">
      {loans.map(l => {
        const installmentMode = isInstallmentLoan(l);
        const flatInstallmentMode = isFlatInstallmentLoan(l);
        const monthlyRateFlatMode = isMonthlyRateFlatInstallmentLoan(l);
        const legacyFlatTotalMode = isLegacyFlatTotalLoan(l);
        const semimonthlyMode = isSemimonthlyInstallmentLoan(l);
        const instLedger = installmentMode
          ? allocateLoanInstallments(l, installments, effectiveDate)
          : null;
        const totalInstallmentsCount =
          instLedger?.rows.length || getExpectedInstallmentCount(l) || Number(l.installment_months || 0);
        const settled = isLoanClosed(l);
        const hasAttention = installmentMode
          ? Boolean(instLedger && (instLedger.overdueCount > 0 || instLedger.dueTodayCount > 0 || Number(l.balance.interest) > 0))
          : Number(l.balance.interest) > 0;
        const badgeLabel = settled
          ? 'Settled'
          : instLedger && instLedger.overdueCount > 0
          ? `${instLedger.overdueCount} overdue`
          : instLedger && instLedger.dueTodayCount > 0
          ? `${instLedger.dueTodayCount} due today`
          : Number(l.balance.interest) > 0
          ? 'Interest unpaid'
          : installmentMode
          ? `${totalInstallmentsCount || ''}x ${semimonthlyMode ? '15-day EMI' : 'EMI'}`
          : 'Active';

        return (
          <article className="loan-card" key={l.id}>
            <div className="panel-head">
              <div>
                <h2>{clients.find(c => c.id === l.client_id)?.name}</h2>
                <small>
                  Loan {l.id.slice(0, 8).toUpperCase()}
                  {installmentMode && l.installment_months
                    ? monthlyRateFlatMode
                      ? ` · ${totalInstallmentsCount}x ${semimonthlyMode ? '15-day EMI' : 'monthly EMI'} (${l.installment_months} mo)`
                      : flatInstallmentMode
                      ? ` · ${l.installment_months}x flat EMI`
                      : ` · ${l.installment_months}x reducing EMI`
                    : ''}
                </small>
              </div>
              <div style={{display: 'flex', alignItems: 'center', gap: 8}}>
                <span className={'badge ' + (hasAttention && !settled ? 'warm' : '')}>
                  {badgeLabel}
                </span>
                {owner && onDeleteLoan && (
                  <button
                    type="button"
                    className={'loan-delete-icon-btn ' + (settled ? 'is-settled' : 'is-locked')}
                    title={
                      settled
                        ? 'Delete cleared loan to Settings history'
                        : 'Clear remaining balance before deleting this loan'
                    }
                    aria-label={
                      settled
                        ? `Delete cleared loan ${l.id.slice(0, 8).toUpperCase()}`
                        : `Loan ${l.id.slice(0, 8).toUpperCase()} is not yet cleared`
                    }
                    onClick={() => onDeleteLoan(l)}
                  >
                    <TrashIcon size={14} />
                  </button>
                )}
              </div>
            </div>
            <div className="loan-facts">
              <Fact label="Originally borrowed" value={money(l.original_principal)} />
              <Fact
                label={legacyFlatTotalMode ? 'Total interest rate' : 'Monthly rate'}
                value={
                  monthlyRateFlatMode
                    ? `${l.monthly_rate}%/mo (${getInstallmentTotalRatePercent(l)}% total)`
                    : legacyFlatTotalMode
                    ? `${l.monthly_rate}% total`
                    : `${l.monthly_rate}%`
                }
              />
              <Fact label="Capital remaining" value={money(l.balance.principal)} />
              <Fact
                label={installmentMode ? 'Due unpaid interest' : 'Unpaid interest'}
                value={money(l.balance.interest)}
              />
              <Fact label="Total outstanding" value={money(l.balance.total)} />
              {installmentMode && instLedger ? (
                <>
                  <Fact
                    label="Overdue installments"
                    value={String(instLedger.overdueCount)}
                  />
                  <Fact label="Borrowed on" value={date(l.disbursed_on)} />
                  <Fact
                    label="Installments left"
                    value={`${instLedger.remainingCount} / ${totalInstallmentsCount}`}
                  />
                  <Fact
                    label="Next installment due"
                    value={
                      instLedger.nextInstallment
                        ? `${date(instLedger.nextInstallment.installment.due_on)} (${money(fromPaise(instLedger.nextInstallment.unpaidTotalPaise))})`
                        : 'All installments paid'
                    }
                  />
                </>
              ) : (
                <>
                  <Fact
                    label="Next interest estimate"
                    value={money(fromPaise(estimateMonthlyInterestPaise(l)))}
                  />
                  <Fact label="Borrowed on" value={date(l.disbursed_on)} />
                  <Fact label="First interest due" value={date(l.first_due_on)} />
                  <Fact
                    label="Next interest due"
                    value={
                      Number(l.balance.principal) > 0
                        ? date(l.next_due_on)
                        : 'No further capital interest'
                    }
                  />
                </>
              )}
            </div>
            <p className="fine">
              {monthlyRateFlatMode
                ? `Frozen installment schedule (${l.monthly_rate}%/mo × ${l.installment_months} months = ${getInstallmentTotalRatePercent(l)}% total; due ${semimonthlyMode ? 'every 15 days' : 'monthly'} per frozen schedule); payments allocate chronologically, clearing interest before principal.`
                : flatInstallmentMode
                ? 'Frozen total-interest installment schedule: one-time interest applied to original principal; payments allocate across installments chronologically, clearing interest before principal.'
                : installmentMode
                ? 'Frozen reducing-balance installment schedule: payments allocate across installments chronologically, clearing interest before principal.'
                : 'Posted interest is due separately from capital. No principal instalment schedule or extra overdue penalty has been added.'}
            </p>
            {owner && (
              <div style={{display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap'}}>
                {!settled && (
                  <button
                    type="button"
                    className="button secondary"
                    onClick={() => onPayment(l)}
                  >
                    <GetMoneyIcon size={15} /> Record repayment
                  </button>
                )}
                {onEditRate && !settled && (
                  <button
                    type="button"
                    className="button secondary"
                    onClick={() => onEditRate(l)}
                  >
                    <RefreshIcon size={14} /> Change record
                  </button>
                )}
                {settled && onDeleteLoan && (
                  <button
                    type="button"
                    className="button danger-outline small"
                    onClick={() => onDeleteLoan(l)}
                  >
                    <TrashIcon size={14} /> Delete cleared loan
                  </button>
                )}
              </div>
            )}
          </article>
        );
      })}
      {!loans.length && <p className="empty">No loans match this account.</p>}
    </div>
  );
}

function Fact({label, value}: {label: string; value: string}) {
  return (
    <div>
      <small>{label}</small>
      <strong>{value}</strong>
    </div>
  );
}

function Field({
  label,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & {label: string}) {
  return (
    <label>
      {label}
      <input {...props} />
    </label>
  );
}

function ModalFrame({
  title,
  onClose,
  wide = false,
  children
}: {
  title: string;
  onClose: () => void;
  wide?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
    return () => ref.current?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={wide ? 'dialog-wide' : undefined}
      onCancel={e => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="modal-head">
        <h2>{title}</h2>
        <button
          type="button"
          className="close"
          aria-label="Close dialog"
          onClick={onClose}
        >
          ×
        </button>
      </div>
      <div className="modal-body">{children}</div>
    </dialog>
  );
}

function QuestionThreads({
  queries,
  messages,
  clients,
  activeThreadId,
  onSelectThread,
  owner,
  onReload,
  notify,
  onAskQuestion
}: {
  queries: Question[];
  messages: Message[];
  clients: Client[];
  activeThreadId: string;
  onSelectThread: (id: string) => void;
  owner: boolean;
  onReload: () => Promise<void>;
  notify: (msg: string) => void;
  onAskQuestion?: () => void;
}) {
  const [resolvingId, setResolvingId] = useState('');
  const [replyBusy, setReplyBusy] = useState(false);
  const current = queries.find(q => q.id === activeThreadId) || queries[0];
  const client = (id: string) => clients.find(c => c.id === id);
  const threadMessages = current ? messages.filter(m => m.query_id === current.id) : [];

  return (
    <div className="questions-layout">
      <section className="panel thread-list">
        <div className="panel-head">
          <h2>All threads</h2>
        </div>
        {!queries.length ? (
          <p className="empty">No questions asked yet.</p>
        ) : (
          queries.map(q => (
            <button
              type="button"
              key={q.id}
              className={
                'thread-item ' +
                (current?.id === q.id ? 'active' : '')
              }
              onClick={() => onSelectThread(q.id)}
            >
              <strong>{q.subject}</strong>
              <small>
                {client(q.client_id)?.name || 'Client'} · {date(q.created_at)}
              </small>
              <span className={'badge ' + (q.status === 'open' ? 'warm' : '')}>
                {q.status}
              </span>
            </button>
          ))
        )}
      </section>
      <section className="panel thread-view">
        {!current ? (
          <div className="panel-body">
            <p className="empty">Select a thread to view messages.</p>
            {onAskQuestion && (
              <button
                type="button"
                className="button primary"
                onClick={onAskQuestion}
                style={{marginTop: 12}}
              >
                <PlusIcon size={14} /> Ask a question
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="panel-head">
              <div>
                <h2>{current.subject}</h2>
                <small>
                  {client(current.client_id)?.name || 'Client'} · Started{' '}
                  {date(current.created_at)}
                </small>
              </div>
              {owner && current.status === 'open' && (
                <button
                  type="button"
                  className="button secondary small"
                  disabled={resolvingId === current.id}
                  onClick={async () => {
                    setResolvingId(current.id);
                    try {
                      await rpc('finance_resolve_question', {
                        p_query: current.id,
                        p_resolved: true
                      });
                      await onReload();
                      broadcastWorkspaceChange();
                      notify('Question marked resolved.');
                    } catch (e) {
                      notify(errorMessage(e));
                    } finally {
                      setResolvingId('');
                    }
                  }}
                >
                  {resolvingId === current.id ? 'Resolving…' : 'Mark resolved'}
                </button>
              )}
            </div>
            <div className="thread-body">
              {threadMessages.map(m => {
                const threadClient = client(current.client_id);
                const isOwnerAuthor =
                  m.author === 'owner' ||
                  (Boolean(m.author) &&
                    (!threadClient?.auth_user_id || m.author !== threadClient.auth_user_id));
                return (
                  <div
                    key={m.id}
                    className={'message ' + (isOwnerAuthor ? 'from-owner' : 'from-client')}
                  >
                    <small>
                      {isOwnerAuthor ? 'Financer' : threadClient?.name || 'Client'} ·{' '}
                      {date(m.created_at)}
                    </small>
                    <p>{m.body}</p>
                  </div>
                );
              })}
              {current.status === 'open' ? (
                <form
                  className="reply-form"
                  onSubmit={async e => {
                    e.preventDefault();
                    if (replyBusy) return;
                    const form = e.currentTarget;
                    const body = String(new FormData(form).get('reply'));
                    if (!body.trim()) return;
                    setReplyBusy(true);
                    try {
                      await rpc('finance_reply_question', {
                        p_query: current.id,
                        p_body: body
                      });
                      form.reset();
                      await onReload();
                      broadcastWorkspaceChange();
                    } catch (err) {
                      notify(errorMessage(err));
                    } finally {
                      setReplyBusy(false);
                    }
                  }}
                >
                  <textarea
                    name="reply"
                    placeholder="Write a clear reply…"
                    required
                    maxLength={4000}
                    disabled={replyBusy}
                  />
                  <button type="submit" className="button primary" disabled={replyBusy}>
                    {replyBusy ? 'Sending…' : 'Send reply'} {!replyBusy && <ArrowRightIcon size={14} />}
                  </button>
                </form>
              ) : (
                <p className="fine">This question has been marked resolved.</p>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function monthLabel(monthKey: string): string {
  if (!/^\d{4}-\d{2}$/.test(monthKey)) return monthKey;
  const d = new Date(monthKey + '-01T12:00:00Z');
  if (Number.isNaN(d.getTime())) return monthKey;
  return d.toLocaleDateString('en-IN', {timeZone: 'Asia/Kolkata', month: 'long', year: 'numeric'});
}

function chargeBadgeTone(status: string): string {
  if (status === 'paid' || status === 'settled') return 'paid';
  if (status === 'overdue' || status === 'partial_overdue') return 'overdue';
  if (status === 'due_today' || status === 'partial_due_today' || status === 'partial') return 'warm';
  return 'neutral';
}

function BorrowerHomeView({
  borrower,
  loans,
  charges,
  payments,
  installments,
  businessDateValue,
  onOpenLoans
}: {
  borrower?: Client;
  loans: Loan[];
  charges: InterestCharge[];
  payments: Payment[];
  installments: LoanInstallment[];
  businessDateValue: string;
  onOpenLoans: (tab?: 'active' | 'closed') => void;
}) {
  const summary = summarizeBorrowerHome(
    loans,
    charges,
    payments,
    businessDateValue,
    installments
  );
  const monthText = monthLabel(summary.currentMonthKey);

  const overdueBreakdownParts: string[] = [];
  if (summary.overdueInstallmentCount > 0) {
    overdueBreakdownParts.push(
      `${summary.overdueInstallmentCount} ${summary.overdueInstallmentCount === 1 ? 'installment' : 'installments'}`
    );
  }
  if (summary.overdueChargeCount > 0) {
    overdueBreakdownParts.push(
      `${summary.overdueChargeCount} monthly ${summary.overdueChargeCount === 1 ? 'charge' : 'charges'}`
    );
  }
  const overdueBreakdownText = overdueBreakdownParts.join(' · ');

  const interestHint =
    summary.overdueCount > 0
      ? `${summary.overdueCount} overdue (${overdueBreakdownText})`
      : summary.dueTodayCount > 0
      ? `${summary.dueTodayCount} due today · ${money(summary.unpaidInterest)} open`
      : summary.unpaidChargeCount > 0
      ? `${summary.unpaidChargeCount} open posted ${summary.unpaidChargeCount === 1 ? 'charge' : 'charges'}`
      : 'No unpaid posted charges';

  const upcomingHint =
    summary.advanceInterestCredit > 0
      ? `After ${money(summary.advanceInterestCredit)} advance credit · ${
          summary.earliestNextDueOn
            ? `Next charge ${date(summary.earliestNextDueOn)}`
            : 'Active loans'
        }`
      : summary.earliestNextDueOn
      ? `Pre-posting estimate · Next charge ${date(summary.earliestNextDueOn)}`
      : 'No active principal accruing interest';

  const activeLoansHint =
    summary.closedLoansCount > 0
      ? `${summary.closedLoansCount} closed · Access receipts in Loans`
      : summary.totalLoansCount > 0
      ? 'All recorded loans active'
      : 'No loans on record';

  const isCleared =
    summary.statusKind === 'cleared_paid' ||
    summary.statusKind === 'cleared_upcoming' ||
    summary.statusKind === 'cleared_mixed' ||
    summary.statusKind === 'settled';

  const statusClass = isCleared
    ? 'status-cleared'
    : summary.statusKind === 'overdue'
    ? 'status-overdue'
    : 'status-warm';

  let statusBadge = 'Posted interest cleared';
  let statusMeta = `${monthText} · As of ${date(businessDateValue)}`;
  let statusHeadline = '';
  let statusBody = '';

  if (summary.statusKind === 'cleared_paid') {
    statusBadge = 'Current month paid';
    statusMeta = `${monthText} · Paid in full`;
    statusHeadline = `${money(summary.currentMonthPaidAmount)} posted for ${monthText} paid in full`;
    statusBody =
      `All due charges through ${monthText} are cleared.` +
      (summary.upcomingInterestEstimate > 0 && summary.earliestNextDueOn
        ? ` Next pre-posting monthly estimate of ${money(summary.upcomingInterestEstimate)} is expected on ${date(summary.earliestNextDueOn)}.`
        : '');
  } else if (summary.statusKind === 'cleared_upcoming') {
    statusBadge = 'Posted interest cleared · Upcoming (pre-posting)';
    statusMeta = `${monthText} · Not yet posted`;
    statusHeadline = `No posted interest due yet · Upcoming estimate ${money(summary.upcomingInterestEstimate)}`;
    statusBody =
      `All prior charges are cleared. Your next scheduled charge is pre-posting (not yet due) with upcoming interest estimated at ${money(summary.upcomingInterestEstimate)} on ${summary.earliestNextDueOn ? date(summary.earliestNextDueOn) : 'next due date'}.`;
  } else if (summary.statusKind === 'cleared_mixed') {
    statusBadge = 'Posted interest cleared · Paid & upcoming';
    statusMeta = `${monthText} · ${summary.paidCurrentMonthLoansCount} paid · ${summary.prePostingLoansCount} upcoming`;
    statusHeadline = `No unpaid due interest · ${summary.paidCurrentMonthLoansCount} paid, ${summary.prePostingLoansCount} upcoming`;
    statusBody =
      `${monthText} payments of ${money(summary.currentMonthPaidAmount)} are cleared on ${summary.paidCurrentMonthLoansCount} ${summary.paidCurrentMonthLoansCount === 1 ? 'loan' : 'loans'}; upcoming pre-posting interest across active loans is estimated at ${money(summary.upcomingInterestEstimate)}.`;
  } else if (summary.statusKind === 'settled') {
    statusBadge = summary.totalLoansCount > 0 ? 'All loans settled' : 'No active loans';
    statusMeta = `As of ${date(businessDateValue)}`;
    statusHeadline =
      summary.totalLoansCount > 0
        ? 'All loan balances and posted interest settled'
        : 'No active loans on record';
    statusBody =
      summary.closedLoansCount > 0
        ? 'Closed loan ledgers and paid receipts remain available under Loans.'
        : 'Active loans and monthly interest status will appear here once disbursed.';
  } else if (summary.statusKind === 'overdue') {
    statusBadge = `${summary.overdueCount} overdue (${overdueBreakdownText})`;
    statusMeta = `${money(summary.overdueAmount)} overdue · As of ${date(businessDateValue)}`;
    statusHeadline =
      summary.overdueInstallmentCount > 0 && summary.overdueChargeCount === 0
        ? `${summary.overdueInstallmentCount} overdue ${summary.overdueInstallmentCount === 1 ? 'installment' : 'installments'} (${money(summary.overdueAmount)})`
        : `${money(summary.overdueAmount)} overdue across ${summary.overdueCount} ${summary.overdueCount === 1 ? 'item' : 'items'}`;
    statusBody =
      'Unpaid past-due charges or installments are recorded on your account. Repayments clear interest before reducing principal.';
  } else if (summary.statusKind === 'due_today') {
    statusBadge = `${summary.dueTodayCount} due today`;
    statusMeta = `${date(businessDateValue)} · Open today`;
    statusHeadline = `${money(summary.unpaidInterest)} due today`;
    statusBody = `Charges or installments are due today (${date(businessDateValue)}). Repayments clear interest before reducing principal.`;
  } else {
    statusBadge = 'Unpaid posted interest';
    statusMeta = `${summary.unpaidChargeCount} open posted`;
    statusHeadline = `${money(summary.unpaidInterest)} posted interest open`;
    statusBody =
      'Posted monthly charges remain unpaid on your active loans. Repayments clear posted interest before reducing principal.';
  }

  return (
    <>
      <PageIntro
        eyebrow="ACCOUNT SUMMARY"
        title={'Hello, ' + (borrower?.name.split(' ')[0] || 'there') + '.'}
        subtitle="Key balances across your Velmurugan Capital loans."
        actions={
          <button
            type="button"
            className="button primary"
            onClick={() => onOpenLoans('active')}
          >
            View loans <ChevronRightIcon size={14} />
          </button>
        }
      />

      <section className={'borrower-home-status ' + statusClass}>
        <div className="borrower-home-status-top">
          <span
            className={
              'borrower-charge-badge ' +
              (isCleared
                ? 'paid'
                : summary.statusKind === 'overdue'
                ? 'overdue'
                : 'warm')
            }
          >
            {isCleared && <CheckIcon size={13} />}
            <span>{statusBadge}</span>
          </span>
          <span className="borrower-hero-counter">{statusMeta}</span>
        </div>
        <strong className="borrower-home-status-title">{statusHeadline}</strong>
        <p className="borrower-home-status-copy">{statusBody}</p>
      </section>

      <div className="stats borrower-home-stats">
        <Stat
          label="Total outstanding"
          value={money(summary.totalBalance)}
          hint={
            summary.activeLoansCount > 0
              ? `Principal ${money(summary.remainingPrincipal)} + due interest ${money(summary.unpaidInterest)}`
              : 'No outstanding balance'
          }
          feature
          onClick={() => onOpenLoans('active')}
        />
        <Stat
          label="Upcoming interest estimate"
          value={money(summary.upcomingInterestEstimate)}
          hint={upcomingHint}
          onClick={() => onOpenLoans('active')}
        />
        <Stat
          label="Posted unpaid interest"
          value={money(summary.unpaidInterest)}
          hint={interestHint}
          onClick={() => onOpenLoans('active')}
        />
        <Stat
          label="Active loans"
          value={String(summary.activeLoansCount)}
          hint={activeLoansHint}
          onClick={() =>
            onOpenLoans(
              summary.activeLoansCount === 0 && summary.closedLoansCount > 0
                ? 'closed'
                : 'active'
            )
          }
        />
      </div>
    </>
  );
}

function BorrowerLoansView({
  loans,
  charges,
  payments,
  installments,
  installmentAllocations,
  businessDateValue,
  selectedLoanId,
  loanFilter,
  onChangeLoanFilter,
  onSelectLoan,
  onReceipt,
  onDownloadReceipt
}: {
  loans: Loan[];
  charges: InterestCharge[];
  payments: Payment[];
  installments: LoanInstallment[];
  installmentAllocations: InstallmentAllocation[];
  businessDateValue: string;
  selectedLoanId: string | null;
  loanFilter: 'active' | 'closed';
  onChangeLoanFilter: (tab: 'active' | 'closed') => void;
  onSelectLoan: (loanId: string | null) => void;
  onReceipt: (payment: Payment) => void;
  onDownloadReceipt: (payment: Payment) => void;
}) {
  const activeLoan = selectedLoanId
    ? loans.find(l => l.id === selectedLoanId) || null
    : null;

  if (!activeLoan) {
    const {activeLoans, closedLoans} = partitionAndSortBorrowerLoans(
      loans,
      charges,
      payments,
      businessDateValue,
      installments
    );
    const showingClosed = loanFilter === 'closed' && closedLoans.length > 0;
    const visibleLoans = showingClosed ? closedLoans : activeLoans;
    const closedIds = new Set(closedLoans.map(l => l.id));
    const closedReceipts = payments
      .filter(p => closedIds.has(p.loan_id))
      .slice()
      .sort(
        (a, b) =>
          b.paid_on.localeCompare(a.paid_on) ||
          b.created_at.localeCompare(a.created_at)
      );

    return (
      <>
        <PageIntro
          eyebrow="YOUR LOANS"
          title="Your loans."
          subtitle="Active loans are shown first. Open any loan for current-month interest status and paid receipts."
        />

        {closedLoans.length > 0 && (
          <div className="loan-scope-bar" role="group" aria-label="Loan status filter">
            <button
              type="button"
              className={'loan-scope-btn ' + (!showingClosed ? 'active' : '')}
              aria-pressed={!showingClosed}
              onClick={() => onChangeLoanFilter('active')}
            >
              Active loans ({activeLoans.length})
            </button>
            <button
              type="button"
              className={'loan-scope-btn ' + (showingClosed ? 'active' : '')}
              aria-pressed={showingClosed}
              onClick={() => onChangeLoanFilter('closed')}
            >
              Closed &amp; receipts ({closedLoans.length})
            </button>
          </div>
        )}

        <div className="loan-grid">
          {visibleLoans.map(l => {
            const installmentMode = isInstallmentLoan(l);
            const loanPayments = getLoanPayments(l.id, payments);
            const settled = isLoanClosed(l);

            if (installmentMode) {
              const instLedger = allocateLoanInstallments(
                l,
                installments,
                businessDateValue
              );
              const instCount = instLedger.rows.length || getExpectedInstallmentCount(l) || Number(l.installment_months || 0);
              const needsAttention =
                instLedger.overdueCount > 0 ||
                instLedger.dueTodayCount > 0 ||
                Number(l.balance.interest) > 0;
              const badgeText = settled
                ? 'Settled'
                : instLedger.overdueCount > 0
                ? `${instLedger.overdueCount} overdue`
                : instLedger.dueTodayCount > 0
                ? `${instLedger.dueTodayCount} due today`
                : `${instLedger.remainingCount}/${instCount} left`;

              const isFlat = isFlatInstallmentLoan(l);
              const isMonthlyRateFlat = isMonthlyRateFlatInstallmentLoan(l);
              const isLegacyFlatTotal = isLegacyFlatTotalLoan(l);
              const isSemi = isSemimonthlyInstallmentLoan(l);
              return (
                <article
                  className="loan-card loan-card-action"
                  key={l.id}
                  onClick={() => onSelectLoan(l.id)}
                >
                  <div className="panel-head">
                    <div>
                      <h2>
                        Loan #{l.id.slice(0, 8).toUpperCase()}
                        <span className="loan-borrowed-amount">
                          Borrowed {money(l.original_principal)}
                        </span>
                      </h2>
                      <small>
                        Disbursed on {date(l.disbursed_on)} ·{' '}
                        {instCount}
                        {isMonthlyRateFlat
                          ? isSemi
                            ? `x 15-day EMI (${l.installment_months} mo)`
                            : 'x monthly EMI'
                          : isFlat
                          ? 'x flat EMI'
                          : 'x reducing EMI'}
                      </small>
                    </div>
                    <span className={'badge ' + (needsAttention && !settled ? 'warm' : '')}>
                      {badgeText}
                    </span>
                  </div>
                  <div className="loan-facts">
                    <Fact
                      label="Total outstanding"
                      value={money(l.balance.total)}
                    />
                    <Fact
                      label="Overdue count"
                      value={String(instLedger.overdueCount)}
                    />
                    <Fact
                      label={isLegacyFlatTotal ? 'Total interest' : 'Monthly rate'}
                      value={
                        isMonthlyRateFlat
                          ? `${l.monthly_rate}%/mo (${getInstallmentTotalRatePercent(l)}% total) · ${l.installment_months}m`
                          : isLegacyFlatTotal
                          ? `${l.monthly_rate}% total · ${l.installment_months || instLedger.rows.length}m`
                          : `${l.monthly_rate}% · ${l.installment_months || instLedger.rows.length}m`
                      }
                    />
                    <Fact
                      label="Next due amount"
                      value={
                        settled || !instLedger.nextInstallment
                          ? money(0)
                          : money(fromPaise(instLedger.nextInstallment.unpaidTotalPaise))
                      }
                    />
                    <Fact
                      label="Next due date"
                      value={
                        instLedger.nextInstallment
                          ? date(instLedger.nextInstallment.installment.due_on)
                          : 'Settled'
                      }
                    />
                    <Fact label="Paid receipts" value={String(loanPayments.length)} />
                  </div>
                  <div className="loan-card-footer">
                    <button
                      type="button"
                      className="button primary loan-open-btn"
                      onClick={e => {
                        e.stopPropagation();
                        onSelectLoan(l.id);
                      }}
                    >
                      Open loan details <ChevronRightIcon size={14} />
                    </button>
                  </div>
                </article>
              );
            }

            const ledger = allocateLoanInterestCharges(
              l,
              charges,
              payments,
              businessDateValue
            );
            const cm = ledger.currentMonthStatus;
            const needsAttention =
              cm.state === 'overdue' ||
              cm.state === 'due_today' ||
              cm.state === 'partial' ||
              cm.priorUnpaidPaise > 0 ||
              Number(l.balance.interest) > 0;
            const badgeText = settled
              ? 'Settled'
              : cm.hasPostedCharge && cm.unpaidPaise > 0
              ? cm.label
              : cm.priorUnpaidPaise > 0
              ? 'Prior interest unpaid'
              : cm.hasPostedCharge && cm.state === 'paid'
              ? 'Current month paid'
              : 'Pre-posting';

            return (
              <article
                className="loan-card loan-card-action"
                key={l.id}
                onClick={() => onSelectLoan(l.id)}
              >
                <div className="panel-head">
                  <div>
                      <h2>
                        Loan #{l.id.slice(0, 8).toUpperCase()}
                        <span className="loan-borrowed-amount">
                          Borrowed {money(l.original_principal)}
                        </span>
                      </h2>
                    <small>Disbursed on {date(l.disbursed_on)}</small>
                  </div>
                  <span className={'badge ' + (needsAttention && !settled ? 'warm' : '')}>
                    {badgeText}
                  </span>
                </div>
                <div className="loan-facts">
                  <Fact
                    label="Total outstanding"
                    value={money(l.balance.total)}
                  />
                  <Fact
                    label="Posted unpaid interest"
                    value={money(l.balance.interest)}
                  />
                  <Fact
                    label="Monthly rate"
                    value={String(l.monthly_rate) + '%'}
                  />
                  <Fact
                    label={
                      ledger.unallocatedInterestPaidPaise > 0
                        ? `Next due (${money(fromPaise(ledger.unallocatedInterestPaidPaise))} adv. credit)`
                        : 'Next due amount'
                    }
                    value={
                      Number(l.balance.principal) > 0
                        ? money(fromPaise(ledger.upcomingInterestEstimatePaise))
                        : money(0)
                    }
                  />
                  <Fact label="Current month" value={cm.label} />
                  <Fact label="Paid receipts" value={String(loanPayments.length)} />
                </div>
                <div className="loan-card-footer">
                  <button
                    type="button"
                    className="button primary loan-open-btn"
                    onClick={e => {
                      e.stopPropagation();
                      onSelectLoan(l.id);
                    }}
                  >
                    Open loan details <ChevronRightIcon size={14} />
                  </button>
                </div>
              </article>
            );
          })}
          {!visibleLoans.length && (
            <section className="panel loan-empty-panel">
              <div className="panel-body">
                {loans.length === 0 ? (
                  <p className="empty">No loans found for this account.</p>
                ) : (
                  <>
                    <p className="empty" style={{marginBottom: 14}}>
                      No active loans right now.
                    </p>
                    {closedLoans.length > 0 && (
                      <button
                        type="button"
                        className="button primary"
                        onClick={() => onChangeLoanFilter('closed')}
                      >
                        View closed loans &amp; paid receipts ({closedLoans.length})
                      </button>
                    )}
                  </>
                )}
              </div>
            </section>
          )}
        </div>

        {showingClosed && (
          <section className="panel" style={{marginTop: 20}}>
            <div className="panel-head">
              <div>
                <h2>Closed loan paid receipts</h2>
                <small>
                  {closedReceipts.length}{' '}
                  {closedReceipts.length === 1 ? 'receipt' : 'receipts'} from closed loans
                </small>
              </div>
            </div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Loan</th>
                    <th>Receipt / Date</th>
                    <th>Amount</th>
                    <th>Interest cleared</th>
                    <th>Capital reduced</th>
                    <th>Method / Reference</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {closedReceipts.map(p => (
                    <tr key={p.id}>
                      <td>Loan #{p.loan_id.slice(0, 8).toUpperCase()}</td>
                      <td>
                        <strong>#{p.id.slice(0, 8).toUpperCase()}</strong>
                        <small>{date(p.paid_on)}</small>
                      </td>
                      <td><strong>{money(p.amount)}</strong></td>
                      <td>{money(p.interest_paid)}</td>
                      <td>{money(p.principal_paid)}</td>
                      <td>{p.method} · {p.reference || '—'}</td>
                      <td>
                        <div className="receipt-row-actions">
                          <button
                            type="button"
                            className="text-button"
                            onClick={() => onReceipt(p)}
                          >
                            <ReceiptIcon size={13} /> View
                          </button>
                          <button
                            type="button"
                            className="button secondary small-btn"
                            onClick={() => onDownloadReceipt(p)}
                          >
                            Download receipt
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!closedReceipts.length && (
                <p className="empty">No paid receipts recorded on closed loans.</p>
              )}
            </div>
          </section>
        )}
      </>
    );
  }

  const loanPayments = getLoanPayments(activeLoan.id, payments);

  if (isInstallmentLoan(activeLoan)) {
    const instLedger = allocateLoanInstallments(
      activeLoan,
      installments,
      businessDateValue
    );
    const cm = instLedger.currentMonthStatus;
    const monthText = monthLabel(cm.monthKey);
    const statusTone =
      instLedger.overdueCount > 0 || cm.state === 'overdue' || cm.label.includes('Overdue')
        ? 'overdue'
        : instLedger.dueTodayCount > 0 || cm.state === 'due_today' || cm.state === 'partial'
        ? 'warm'
        : isLoanClosed(activeLoan) || cm.state === 'paid'
        ? 'paid'
        : 'neutral';
    const nextInst = instLedger.nextInstallment;

    const isFlat = isFlatInstallmentLoan(activeLoan);
    const isMonthlyRateFlat = isMonthlyRateFlatInstallmentLoan(activeLoan);
    const isSemi = isSemimonthlyInstallmentLoan(activeLoan);
    const monthsCount = activeLoan.installment_months || instLedger.rows.length;
    const totalInstCount =
      instLedger.rows.length || getExpectedInstallmentCount(activeLoan) || monthsCount;
    const totalRatePct = getInstallmentTotalRatePercent(activeLoan);
    return (
      <>
        <div className="borrower-back-bar">
          <button
            type="button"
            className="button secondary"
            onClick={() => onSelectLoan(null)}
          >
            ← Back to loans
          </button>
        </div>

        <PageIntro
          eyebrow={'LOAN #' + activeLoan.id.slice(0, 8).toUpperCase()}
          title="Installment schedule & paid history."
          subtitle={
            isMonthlyRateFlat
              ? `Disbursed on ${date(activeLoan.disbursed_on)} · ${totalInstCount} installments (${monthsCount} mo${isSemi ? ', every 15 days' : ''}) at ${activeLoan.monthly_rate}%/mo (${totalRatePct}% total)`
              : isFlat
              ? `Disbursed on ${date(activeLoan.disbursed_on)} · ${monthsCount} installments at ${activeLoan.monthly_rate}% total interest`
              : `Disbursed on ${date(activeLoan.disbursed_on)} · ${monthsCount}x reducing EMI at ${activeLoan.monthly_rate}%/month`
          }
        />

        <section className={'borrower-month-status-card status-' + statusTone}>
          <div className="borrower-hero-top">
            <span
              className={
                'borrower-charge-badge ' +
                (instLedger.overdueCount > 0
                  ? 'overdue'
                  : instLedger.dueTodayCount > 0
                  ? 'warm'
                  : statusTone === 'paid'
                  ? 'paid'
                  : 'neutral')
              }
            >
              {instLedger.overdueCount > 0
                ? `${instLedger.overdueCount} overdue`
                : cm.label}
            </span>
            <span className="borrower-hero-counter">
              {instLedger.paidCount} of {instLedger.rows.length} paid · As of {date(businessDateValue)}
            </span>
          </div>

          <div className="borrower-detail-metrics">
            <div>
              <small>Overdue installments</small>
              <strong>
                {instLedger.overdueCount > 0
                  ? `${instLedger.overdueCount} (${money(fromPaise(instLedger.overduePaise))})`
                  : '0'}
              </strong>
            </div>
            <div>
              <small>Next installment due</small>
              <strong>
                {nextInst
                  ? money(fromPaise(nextInst.unpaidTotalPaise))
                  : money(0)}
              </strong>
            </div>
            <div>
              <small>Upcoming interest ({monthText})</small>
              <strong>
                {money(fromPaise(instLedger.upcomingInterestEstimatePaise))}
              </strong>
            </div>
            <div>
              <small>Next due date</small>
              <strong>
                {nextInst ? date(nextInst.installment.due_on) : 'Settled'}
              </strong>
            </div>
          </div>

          <div className="loan-facts borrower-detail-facts">
            <Fact label="Originally borrowed" value={money(activeLoan.original_principal)} />
            <Fact label="Capital remaining" value={money(activeLoan.balance.principal)} />
            <Fact label="Due unpaid interest" value={money(activeLoan.balance.interest)} />
            <Fact
              label="Total schedule remaining"
              value={money(fromPaise(instLedger.maxPaymentPaise))}
            />
            <Fact label="First due date" value={date(activeLoan.first_due_on)} />
            <Fact
              label="Term"
              value={
                isMonthlyRateFlat
                  ? `${monthsCount} months (${totalInstCount} ${isSemi ? 'every 15 days' : 'monthly'})`
                  : `${activeLoan.installment_months || instLedger.rows.length} months`
              }
            />
          </div>

          <div className="borrower-allocation-note">
            <strong>Terms ({activeLoan.terms_code || 'installment_flat_v1'}):</strong>
            <span>
              {isMonthlyRateFlat
                ? ` Frozen installment schedule (${activeLoan.monthly_rate}%/month × ${monthsCount} months = ${totalRatePct}% total interest on original principal; due ${isSemi ? 'every 15 days' : 'monthly'} per frozen schedule): payments allocate chronologically across installments, clearing interest before principal on each installment.`
                : isFlat
                ? ` Frozen total-interest schedule (${activeLoan.monthly_rate}% applied once to original principal): payments allocate chronologically across installments, clearing interest before principal on each installment.`
                : ' Frozen reducing-balance schedule: payments allocate chronologically across installments, clearing interest before principal on each installment.'}
            </span>
          </div>
        </section>

        <section className="panel" style={{marginTop: 20}}>
          <div className="panel-head">
            <div>
              <h2>Installment schedule</h2>
              <small>
                {instLedger.paidCount} paid · {instLedger.remainingCount} remaining
              </small>
            </div>
          </div>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Due date</th>
                  <th>Principal</th>
                  <th>Interest</th>
                  <th>Total due</th>
                  <th>Paid</th>
                  <th>Remaining</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {instLedger.rows.map(row => {
                  const rowReceipts = row.isPaid
                    ? getInstallmentReceipts(
                        activeLoan.id,
                        row.installment.id,
                        installmentAllocations,
                        loanPayments
                      )
                    : [];
                  return (
                    <tr key={row.installment.id}>
                      <td><strong>#{row.installment.installment_number}</strong></td>
                      <td>{date(row.installment.due_on)}</td>
                      <td>{money(fromPaise(row.principalDuePaise))}</td>
                      <td>{money(fromPaise(row.interestDuePaise))}</td>
                      <td><strong>{money(fromPaise(row.totalDuePaise))}</strong></td>
                      <td>{money(fromPaise(row.totalPaidPaise))}</td>
                      <td>{money(fromPaise(row.unpaidTotalPaise))}</td>
                      <td>
                        <div className="installment-status-cell">
                          <span className={'borrower-charge-badge ' + chargeBadgeTone(row.status)}>
                            {row.statusLabel}
                          </span>
                          {rowReceipts.map(p => (
                            <button
                              key={p.id}
                              type="button"
                              className="button secondary small-btn"
                              onClick={() => onDownloadReceipt(p)}
                              title={`Download receipt #${p.id.slice(0, 8).toUpperCase()} (${date(p.paid_on)})`}
                            >
                              {rowReceipts.length > 1
                                ? `Download receipt #${p.id.slice(0, 8).toUpperCase()}`
                                : 'Download receipt'}
                            </button>
                          ))}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!instLedger.rows.length && (
              <p className="empty">No installment schedule rows found for this loan.</p>
            )}
          </div>
        </section>

        <section className="panel" style={{marginTop: 20}}>
          <div className="panel-head">
            <div>
              <h2>Paid history</h2>
              <small>
                {loanPayments.length}{' '}
                {loanPayments.length === 1 ? 'receipt' : 'receipts'} for this loan
              </small>
            </div>
          </div>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Receipt / Date</th>
                  <th>Amount</th>
                  <th>Interest cleared</th>
                  <th>Capital reduced</th>
                  <th>Installments / Reference</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {loanPayments.map(p => {
                  const allocs = installmentAllocations
                    .filter(a => a.payment_id === p.id)
                    .sort((a, b) => a.installment_number - b.installment_number);
                  const allocSummary = allocs.length
                    ? allocs.map(a => `#${a.installment_number}`).join(', ')
                    : '';
                  return (
                    <tr key={p.id}>
                      <td>
                        <strong>#{p.id.slice(0, 8).toUpperCase()}</strong>
                        <small>{date(p.paid_on)}</small>
                        <CopyButton text={p.id} label="ID" />
                      </td>
                      <td><strong>{money(p.amount)}</strong></td>
                      <td>{money(p.interest_paid)}</td>
                      <td>{money(p.principal_paid)}</td>
                      <td>
                        {allocSummary ? `${allocSummary} · ` : ''}
                        {p.method} · {p.reference || '—'}
                      </td>
                      <td>
                        <div className="receipt-row-actions">
                          <button
                            type="button"
                            className="text-button"
                            onClick={() => onReceipt(p)}
                          >
                            <ReceiptIcon size={13} /> View
                          </button>
                          <button
                            type="button"
                            className="button secondary small-btn"
                            onClick={() => onDownloadReceipt(p)}
                          >
                            Download receipt
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!loanPayments.length && (
              <p className="empty">No payments recorded for this loan yet.</p>
            )}
          </div>
        </section>
      </>
    );
  }

  const ledger = allocateLoanInterestCharges(
    activeLoan,
    charges,
    payments,
    businessDateValue
  );
  const cm = ledger.currentMonthStatus;
  const monthText = monthLabel(cm.monthKey);
  const statusTone =
    cm.state === 'overdue' || cm.label.includes('Overdue')
      ? 'overdue'
      : cm.state === 'due_today' ||
        cm.state === 'partial' ||
        cm.priorUnpaidPaise > 0
      ? 'warm'
      : cm.state === 'paid' || cm.state === 'settled'
      ? 'paid'
      : 'neutral';

  return (
    <>
      <div className="borrower-back-bar">
        <button
          type="button"
          className="button secondary"
          onClick={() => onSelectLoan(null)}
        >
          ← Back to loans
        </button>
      </div>

      <PageIntro
        eyebrow={'LOAN #' + activeLoan.id.slice(0, 8).toUpperCase()}
        title="Current-month interest & paid history."
        subtitle={`Disbursed on ${date(activeLoan.disbursed_on)} · Rate ${activeLoan.monthly_rate}% monthly simple interest`}
      />

      <section className={'borrower-month-status-card status-' + statusTone}>
        <div className="borrower-hero-top">
          <span
            className={
              'borrower-charge-badge ' +
              chargeBadgeTone(
                cm.state === 'partial' && cm.label.includes('Overdue')
                  ? 'partial_overdue'
                  : cm.state
              )
            }
          >
            {cm.label}
          </span>
          <span className="borrower-hero-counter">
            {monthText} · As of {date(businessDateValue)}
          </span>
        </div>

        <div className="borrower-detail-metrics">
          {cm.hasPostedCharge ? (
            <>
              <div>
                <small>Posted interest ({monthText})</small>
                <strong>{money(fromPaise(cm.postedPaise))}</strong>
              </div>
              <div>
                <small>Cleared by payments</small>
                <strong>{money(fromPaise(cm.paidPaise))}</strong>
              </div>
              <div>
                <small>Unpaid this month</small>
                <strong>{money(fromPaise(cm.unpaidPaise))}</strong>
              </div>
              <div>
                <small>Due date</small>
                <strong>{cm.dueOn ? date(cm.dueOn) : '—'}</strong>
              </div>
            </>
          ) : cm.state === 'settled' ? (
            <>
              <div>
                <small>Posted interest ({monthText})</small>
                <strong>{money(0)}</strong>
              </div>
              <div>
                <small>Remaining principal</small>
                <strong>{money(0)}</strong>
              </div>
              <div>
                <small>Upcoming estimate</small>
                <strong>{money(0)}</strong>
              </div>
              <div>
                <small>Status</small>
                <strong>Settled</strong>
              </div>
            </>
          ) : (
            <>
              <div>
                <small>Upcoming interest estimate ({monthText})</small>
                <strong>{money(fromPaise(ledger.upcomingInterestEstimatePaise))}</strong>
              </div>
              <div>
                <small>Posting status</small>
                <strong>Pre-posting (not yet posted)</strong>
              </div>
              <div>
                <small>Next posting date</small>
                <strong>{cm.dueOn ? date(cm.dueOn) : '—'}</strong>
              </div>
              <div>
                <small>Posted unpaid interest</small>
                <strong>{money(activeLoan.balance.interest)}</strong>
              </div>
            </>
          )}
        </div>

        {cm.priorUnpaidPaise > 0 && (
          <p className="borrower-prior-warning">
            Prior-month unpaid posted interest: {money(fromPaise(cm.priorUnpaidPaise))}. Recorded interest payments apply oldest-first before clearing current-month charges.
          </p>
        )}

        <div className="loan-facts borrower-detail-facts">
          <Fact label="Originally borrowed" value={money(activeLoan.original_principal)} />
          <Fact label="Capital remaining" value={money(activeLoan.balance.principal)} />
          <Fact label="Posted unpaid interest" value={money(activeLoan.balance.interest)} />
          <Fact label="Total outstanding" value={money(activeLoan.balance.total)} />
          <Fact label="First interest due" value={date(activeLoan.first_due_on)} />
          <Fact
            label="Next interest due"
            value={
              Number(activeLoan.balance.principal) > 0
                ? date(activeLoan.next_due_on)
                : 'No further charges'
            }
          />
        </div>

        <div className="borrower-allocation-note">
          <strong>Terms ({activeLoan.terms_code || 'monthly_remaining_v1'}):</strong>
          <span>
            {' '}Simple interest accrues monthly on remaining principal. Repayments clear posted unpaid interest before reducing principal.
          </span>
        </div>
      </section>

      <section className="panel" style={{marginTop: 20}}>
        <div className="panel-head">
          <div>
            <h2>Posted monthly interest charges</h2>
            <small>
              {ledger.rowsNewestFirst.length}{' '}
              {ledger.rowsNewestFirst.length === 1 ? 'charge' : 'charges'} posted
            </small>
          </div>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Due date</th>
                <th>Principal basis</th>
                <th>Rate</th>
                <th>Posted</th>
                <th>Cleared</th>
                <th>Unpaid</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {ledger.rowsNewestFirst.map(row => (
                <tr key={row.charge.id}>
                  <td>{date(row.charge.due_on)}</td>
                  <td>{money(row.charge.principal_basis)}</td>
                  <td>{row.charge.rate}%</td>
                  <td><strong>{money(fromPaise(row.amountPaise))}</strong></td>
                  <td>{money(fromPaise(row.paidPaise))}</td>
                  <td>{money(fromPaise(row.unpaidPaise))}</td>
                  <td>
                    <span className={'borrower-charge-badge ' + chargeBadgeTone(row.status)}>
                      {row.statusLabel}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!ledger.rowsNewestFirst.length && (
            <p className="empty">No monthly interest charges have been posted for this loan yet.</p>
          )}
        </div>
      </section>

      <section className="panel" style={{marginTop: 20}}>
        <div className="panel-head">
          <div>
            <h2>Paid history</h2>
            <small>
              {loanPayments.length}{' '}
              {loanPayments.length === 1 ? 'receipt' : 'receipts'} for this loan
            </small>
          </div>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Receipt / Date</th>
                <th>Amount</th>
                <th>Interest cleared</th>
                <th>Capital reduced</th>
                <th>Method / Reference</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {loanPayments.map(p => (
                <tr key={p.id}>
                  <td>
                    <strong>#{p.id.slice(0, 8).toUpperCase()}</strong>
                    <small>{date(p.paid_on)}</small>
                    <CopyButton text={p.id} label="ID" />
                  </td>
                  <td><strong>{money(p.amount)}</strong></td>
                  <td>{money(p.interest_paid)}</td>
                  <td>{money(p.principal_paid)}</td>
                  <td>{p.method} · {p.reference || '—'}</td>
                  <td>
                    <div className="receipt-row-actions">
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => onReceipt(p)}
                      >
                        <ReceiptIcon size={13} /> View
                      </button>
                      <button
                        type="button"
                        className="button secondary small-btn"
                        onClick={() => onDownloadReceipt(p)}
                      >
                        Download receipt
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!loanPayments.length && (
            <p className="empty">No payments recorded for this loan yet.</p>
          )}
        </div>
      </section>
    </>
  );
}

function BorrowerProfileView({
  borrower,
  queries,
  messages,
  clients,
  activeThreadId,
  onSelectThread,
  onReload,
  notify,
  onAskQuestion
}: {
  borrower?: Client;
  queries: Question[];
  messages: Message[];
  clients: Client[];
  activeThreadId: string;
  onSelectThread: (id: string) => void;
  onReload: () => Promise<void>;
  notify: (msg: string) => void;
  onAskQuestion: () => void;
}) {
  return (
    <>
      <PageIntro
        eyebrow="BORROWER PROFILE & MESSAGES"
        title="Profile & communications."
        subtitle="Your registered borrower records, financer contact details, and direct questions."
        actions={
          <button
            type="button"
            className="button primary"
            onClick={onAskQuestion}
          >
            <PlusIcon size={14} /> Ask a question
          </button>
        }
      />

      <section className="panel borrower-profile-card">
        <div className="borrower-profile-header">
          <div className="borrower-profile-identity">
            <span className="avatar gold-avatar">
              {avatarInitial(borrower?.name, 'C')}
            </span>
            <div>
              <h3>{borrower?.name || 'Borrower'}</h3>
              <div className="client-detail-chips">
                <span className="pill account-code">
                  ID: {borrower?.customer_code || '—'}
                </span>
                {borrower?.customer_code && (
                  <CopyButton text={borrower.customer_code} label="ID" />
                )}
                {borrower?.phone && (
                  <>
                    <a
                      href={'tel:' + borrower.phone}
                      className="pill phone-link"
                      title="Call primary phone"
                    >
                      <PhoneIcon size={12} /> {borrower.phone}
                    </a>
                    <CopyButton text={borrower.phone} label="Phone" />
                  </>
                )}
                {borrower?.alternate_phone && (
                  <>
                    <a
                      href={'tel:' + borrower.alternate_phone}
                      className="pill phone-link"
                      title="Call alternate phone"
                    >
                      <PhoneIcon size={12} /> Alt: {borrower.alternate_phone}
                    </a>
                    <CopyButton text={borrower.alternate_phone} label="Alt phone" />
                  </>
                )}
                <span className={'badge ' + (borrower?.active ? '' : 'warm')}>
                  {borrower?.active ? 'Active' : 'Disabled'}
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="borrower-profile-grid">
          <div className="borrower-profile-field">
            <small>Full Name</small>
            <strong>{borrower?.name || '—'}</strong>
          </div>
          <div className="borrower-profile-field">
            <small>Customer Account ID</small>
            <strong>{borrower?.customer_code || '—'}</strong>
          </div>
          <div className="borrower-profile-field">
            <small>Primary Phone Number</small>
            <strong>{borrower?.phone || 'Not provided'}</strong>
          </div>
          <div className="borrower-profile-field">
            <small>Alternate Phone Number</small>
            <strong>{borrower?.alternate_phone || 'Not provided'}</strong>
          </div>
          <div className="borrower-profile-field">
            <small>Occupation / Work</small>
            <strong>{borrower?.work || 'Not specified'}</strong>
          </div>
          <div className="borrower-profile-field">
            <small>Account Status</small>
            <strong style={{color: '#34d399'}}>Active & Verified</strong>
          </div>
          <div className="borrower-profile-field">
            <small>Registered Address</small>
            <strong>{borrower?.address || 'Not specified'}</strong>
          </div>
          <div className="borrower-profile-field">
            <small>Account Created</small>
            <strong>{borrower?.created_at ? date(borrower.created_at) : '—'}</strong>
          </div>
        </div>

        {borrower && (
          <div className="borrower-contact-edit">
            <div className="borrower-contact-edit-head">
              <h4>Update contact phone numbers</h4>
              <p className="fine">
                Keep a primary mobile number and an optional backup number on file for account reminders.
              </p>
            </div>
            <ClientContactForm
              phone={borrower.phone || ''}
              alternatePhone={borrower.alternate_phone || ''}
              onSaved={async () => {
                await onReload();
                broadcastWorkspaceChange();
                notify('Phone numbers saved.');
              }}
            />
          </div>
        )}
      </section>

      <div className="borrower-notice-card">
        <div className="notice-icon">🛡️</div>
        <div className="notice-content">
          <strong>Identity Fields & Document Verification</strong>
          <p>
            Borrower identity fields, KYC document uploads (e.g. Aadhaar, PAN card, address proofs), and photo capture await user specifications. Your existing records are securely maintained in Velmurugan Capital's protected ledger.
          </p>
        </div>
      </div>

      <section className="panel" style={{marginTop: 20}}>
        <div className="panel-head">
          <h2>Financer contact & office</h2>
        </div>
        <div className="financer-contact-grid">
          <div className="contact-item">
            <small>Lender / Firm</small>
            <strong>Velmurugan Capital</strong>
          </div>
          <div className="contact-item">
            <small>Primary Contact</small>
            <strong>Vetri (Karur)</strong>
          </div>
          <div className="contact-item">
            <small>Support Email</small>
            <div style={{display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap'}}>
              <strong style={{overflowWrap: 'anywhere'}}>velmurugancapital2026@gmail.com</strong>
              <CopyButton text="velmurugancapital2026@gmail.com" label="Email" />
            </div>
          </div>
          <div className="contact-item">
            <small>Office Location</small>
            <strong>Coimbatore, Tamil Nadu</strong>
          </div>
        </div>
      </section>

      <section className="panel" style={{marginTop: 20}}>
        <div className="panel-head">
          <h2>Inquiries & direct messages</h2>
          <button
            type="button"
            className="button secondary small"
            onClick={onAskQuestion}
          >
            <PlusIcon size={13} /> Ask question
          </button>
        </div>
        <QuestionThreads
          queries={queries}
          messages={messages}
          clients={clients}
          activeThreadId={activeThreadId}
          onSelectThread={onSelectThread}
          owner={false}
          onReload={onReload}
          notify={notify}
          onAskQuestion={onAskQuestion}
        />
      </section>
    </>
  );
}
