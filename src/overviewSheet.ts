import type {
  Client,
  InterestCharge,
  Loan,
  LoanInstallment,
  Payment,
  Workspace
} from './types.ts';
import {
  allocateLoanInstallments,
  allocateLoanInterestCharges,
  fromPaise,
  getExpectedInstallmentCount,
  getInstallmentTotalRatePercent,
  isFlatInstallmentLoan,
  isInstallmentLoan,
  isLegacyFlatTotalLoan,
  isLoanClosed,
  isMonthlyRateFlatInstallmentLoan,
  isSemimonthlyInstallmentLoan,
  toPaise
} from './borrowerLedger.ts';
import {createZip, downloadBytes, escapeXmlText} from './zip.ts';

export type OverviewSheetFilter =
  | 'all'
  | 'unpaid_interest'
  | 'paid_interest'
  | 'active'
  | 'closed';

export type OverviewSheetSort =
  | 'unpaid_first'
  | 'client_name'
  | 'capital_desc'
  | 'due_date';

export type OverviewSheetStatusKind =
  | 'overdue'
  | 'due_today'
  | 'unpaid'
  | 'paid'
  | 'upcoming'
  | 'closed'
  | 'no_loans';

export type OverviewSheetLoanRow = {
  kind: 'loan';
  sNo: number;
  client: Client;
  loanIndexInClient: number;
  clientLoanCount: number;
  isFirstForClient: boolean;
  isLastForClient: boolean;
  loan: Loan | null;
  loanRef: string;
  loanTypeLabel: string;
  disbursedOn: string;
  dueDate: string;
  rateLabel: string;
  rateNumeric: number;
  originalPrincipalPaise: number;
  estNextInterestPaise: number;
  interestPaidPaise: number;
  interestUnpaidPaise: number;
  capitalPaidPaise: number;
  capitalRemainingPaise: number;
  totalBalancePaise: number;
  lastPaidOn: string;
  statusKind: OverviewSheetStatusKind;
  statusLabel: string;
  closed: boolean;
};

export type OverviewSheetClientSubtotalRow = {
  kind: 'subtotal';
  client: Client;
  loanCount: number;
  originalPrincipalPaise: number;
  estNextInterestPaise: number;
  interestPaidPaise: number;
  interestUnpaidPaise: number;
  capitalPaidPaise: number;
  capitalRemainingPaise: number;
  totalBalancePaise: number;
  hasUnpaidInterest: boolean;
};

export type OverviewSheetRow = OverviewSheetLoanRow | OverviewSheetClientSubtotalRow;

export type OverviewSheetTotals = {
  rowCount: number;
  loanCount: number;
  clientCount: number;
  originalPrincipalPaise: number;
  estNextInterestPaise: number;
  interestPaidPaise: number;
  interestUnpaidPaise: number;
  capitalPaidPaise: number;
  capitalRemainingPaise: number;
  totalBalancePaise: number;
};

export type OverviewSheetPortfolioSummary = {
  totalClientsCount: number;
  borrowersWithLoansCount: number;
  unpaidInterestMembersCount: number;
  overdueMembersCount: number;
  paidInterestMembersCount: number;
  closedMembersCount: number;
  noLoanMembersCount: number;
  totalLoansCount: number;
  activeLoansCount: number;
  unpaidLoansCount: number;
  paidLoansCount: number;
  closedLoansCount: number;
  totalOriginalPrincipalPaise: number;
  totalEstNextInterestPaise: number;
  totalInterestPaidPaise: number;
  totalInterestUnpaidPaise: number;
  totalCapitalPaidPaise: number;
  totalCapitalRemainingPaise: number;
  totalBalancePaise: number;
};

export type OverviewExcelSheetModel = {
  filter: OverviewSheetFilter;
  sort: OverviewSheetSort;
  search: string;
  businessDate: string;
  rows: OverviewSheetRow[];
  visibleTotals: OverviewSheetTotals;
  portfolioSummary: OverviewSheetPortfolioSummary;
};

type ClientBucket = {
  client: Client;
  allLoanEntries: OverviewSheetLoanRow[];
  filteredLoanEntries: OverviewSheetLoanRow[];
  clientUnpaidInterestPaise: number;
  clientCapitalRemainingPaise: number;
  clientTotalBalancePaise: number;
  hasOverdue: boolean;
  hasDueToday: boolean;
  earliestDueDate: string;
};

function formatShortDate(ymd: string): string {
  if (!ymd) return '—';
  const d = new Date(ymd.length === 10 ? ymd + 'T12:00:00Z' : ymd);
  if (Number.isNaN(d.getTime())) return ymd;
  return d.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });
}

function getFilterLabel(filter: OverviewSheetFilter): string {
  switch (filter) {
    case 'unpaid_interest':
      return 'Unpaid interest';
    case 'paid_interest':
      return 'Interest paid / cleared';
    case 'active':
      return 'Active loans';
    case 'closed':
      return 'Closed / Settled';
    default:
      return 'All clients & loans';
  }
}

/**
 * Prevents spreadsheet formula evaluation when plain text fields begin with
 * Excel trigger characters in CSV cells.
 */
export function sanitizeCsvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? "'" + value : value;
  return '"' + safe.replace(/"/g, '""') + '"';
}

function evaluateLoanEntry(
  client: Client,
  loan: Loan,
  charges: InterestCharge[],
  payments: Payment[],
  installments: LoanInstallment[],
  businessDate: string
): Omit<OverviewSheetLoanRow, 'sNo' | 'loanIndexInClient' | 'clientLoanCount' | 'isFirstForClient' | 'isLastForClient'> {
  const loanPayments = payments.filter(p => p.loan_id === loan.id);
  const installmentMode = isInstallmentLoan(loan);
  const monthlyRateFlatMode = isMonthlyRateFlatInstallmentLoan(loan);
  const legacyFlatMode = isLegacyFlatTotalLoan(loan);
  const semimonthlyMode = isSemimonthlyInstallmentLoan(loan);
  const flatMode = isFlatInstallmentLoan(loan);
  const expectedCount = getExpectedInstallmentCount(loan);

  const closed = isLoanClosed(loan);
  const originalPrincipalPaise = Math.max(0, toPaise(loan.original_principal));
  const capitalRemainingPaise = Math.max(0, toPaise(loan.balance.principal));
  const interestUnpaidPaise = Math.max(0, toPaise(loan.balance.interest));
  const totalBalancePaise = Math.max(0, capitalRemainingPaise + interestUnpaidPaise);

  let interestPaidPaise = 0;
  let capitalPaidPaise = 0;
  let lastPaidOn = '';
  for (const p of loanPayments) {
    interestPaidPaise += Math.max(0, toPaise(p.interest_paid));
    capitalPaidPaise += Math.max(0, toPaise(p.principal_paid));
    if (p.paid_on && (!lastPaidOn || p.paid_on > lastPaidOn)) {
      lastPaidOn = p.paid_on;
    }
  }

  let estNextInterestPaise = 0;
  let dueDate = loan.next_due_on || '';
  let statusKind: OverviewSheetStatusKind = 'upcoming';
  let statusLabel = 'UPCOMING';

  if (installmentMode) {
    const instLedger = allocateLoanInstallments(loan, installments, businessDate);
    estNextInterestPaise = instLedger.upcomingInterestEstimatePaise;
    dueDate = closed
      ? ''
      : instLedger.nextInstallment?.installment.due_on || loan.next_due_on || '';

    if (closed) {
      statusKind = 'closed';
      statusLabel = 'CLOSED';
    } else if (instLedger.overdueCount > 0) {
      statusKind = 'overdue';
      statusLabel = `OVERDUE (${instLedger.overdueCount})`;
    } else if (instLedger.dueTodayCount > 0) {
      statusKind = 'due_today';
      statusLabel = 'DUE TODAY';
    } else if (interestUnpaidPaise > 0) {
      statusKind = 'unpaid';
      statusLabel = 'UNPAID INTEREST';
    } else if (instLedger.currentMonthStatus.hasPostedCharge && instLedger.currentMonthStatus.state === 'paid') {
      statusKind = 'paid';
      statusLabel = 'PAID';
    } else if (interestPaidPaise > 0) {
      statusKind = 'paid';
      statusLabel = 'UP TO DATE';
    } else {
      statusKind = 'upcoming';
      statusLabel = 'UPCOMING';
    }
  } else {
    const ledger = allocateLoanInterestCharges(loan, charges, loanPayments, businessDate);
    estNextInterestPaise = closed ? 0 : ledger.upcomingInterestEstimatePaise;
    const earliestUnpaid = ledger.rowsChronological.find(r => !r.isPaid);
    const hasOverdue = ledger.rowsChronological.some(r => r.isOverdue);
    const hasDueToday = ledger.rowsChronological.some(r => r.isDueToday);
    dueDate = closed ? '' : earliestUnpaid?.charge.due_on || loan.next_due_on || '';

    if (closed) {
      statusKind = 'closed';
      statusLabel = 'CLOSED';
    } else if (hasOverdue && interestUnpaidPaise > 0) {
      statusKind = 'overdue';
      statusLabel = 'OVERDUE';
    } else if (hasDueToday && interestUnpaidPaise > 0) {
      statusKind = 'due_today';
      statusLabel = 'DUE TODAY';
    } else if (interestUnpaidPaise > 0) {
      statusKind = 'unpaid';
      statusLabel = 'UNPAID INTEREST';
    } else if (ledger.currentMonthStatus.hasPostedCharge && ledger.currentMonthStatus.state === 'paid') {
      statusKind = 'paid';
      statusLabel = 'PAID';
    } else if (interestPaidPaise > 0) {
      statusKind = 'paid';
      statusLabel = 'PAID / CLEAR';
    } else {
      statusKind = 'upcoming';
      statusLabel = 'UPCOMING';
    }
  }

  const loanTypeLabel = installmentMode
    ? monthlyRateFlatMode
      ? `${expectedCount}x ${semimonthlyMode ? '15-day EMI' : 'Monthly EMI'}`
      : flatMode
      ? `${expectedCount}x Flat EMI`
      : `${expectedCount}x Reducing EMI`
    : 'Monthly interest';

  const rateLabel = monthlyRateFlatMode
    ? `${loan.monthly_rate}%/mo (${getInstallmentTotalRatePercent(loan)}% total)`
    : legacyFlatMode
    ? `${loan.monthly_rate}% total`
    : `${loan.monthly_rate}%/mo`;

  return {
    kind: 'loan',
    client,
    loan,
    loanRef: '#' + loan.id.slice(0, 6).toUpperCase(),
    loanTypeLabel,
    disbursedOn: loan.disbursed_on || '',
    dueDate,
    rateLabel,
    rateNumeric: Number(loan.monthly_rate) || 0,
    originalPrincipalPaise,
    estNextInterestPaise,
    interestPaidPaise,
    interestUnpaidPaise,
    capitalPaidPaise,
    capitalRemainingPaise,
    totalBalancePaise,
    lastPaidOn,
    statusKind,
    statusLabel,
    closed
  };
}

function emptyLoanRowForClient(client: Client): Omit<
  OverviewSheetLoanRow,
  'sNo' | 'loanIndexInClient' | 'clientLoanCount' | 'isFirstForClient' | 'isLastForClient'
> {
  return {
    kind: 'loan',
    client,
    loan: null,
    loanRef: '—',
    loanTypeLabel: 'No loan yet',
    disbursedOn: '',
    dueDate: '',
    rateLabel: '—',
    rateNumeric: 0,
    originalPrincipalPaise: 0,
    estNextInterestPaise: 0,
    interestPaidPaise: 0,
    interestUnpaidPaise: 0,
    capitalPaidPaise: 0,
    capitalRemainingPaise: 0,
    totalBalancePaise: 0,
    lastPaidOn: '',
    statusKind: 'no_loans',
    statusLabel: 'NO LOANS',
    closed: true
  };
}

function loanMatchesFilter(entry: Omit<OverviewSheetLoanRow, 'sNo' | 'loanIndexInClient' | 'clientLoanCount' | 'isFirstForClient' | 'isLastForClient'>, filter: OverviewSheetFilter): boolean {
  if (!entry.loan) {
    return filter === 'all';
  }
  switch (filter) {
    case 'unpaid_interest':
      return (
        entry.interestUnpaidPaise > 0 ||
        entry.statusKind === 'overdue' ||
        entry.statusKind === 'due_today'
      );
    case 'paid_interest':
      return (
        !entry.closed &&
        entry.interestUnpaidPaise === 0 &&
        entry.statusKind !== 'overdue' &&
        entry.statusKind !== 'due_today'
      );
    case 'active':
      return !entry.closed;
    case 'closed':
      return entry.closed;
    default:
      return true;
  }
}

function priorityRank(statusKind: OverviewSheetStatusKind): number {
  switch (statusKind) {
    case 'overdue':
      return 0;
    case 'due_today':
      return 1;
    case 'unpaid':
      return 2;
    case 'upcoming':
      return 3;
    case 'paid':
      return 4;
    case 'closed':
      return 5;
    case 'no_loans':
      return 6;
  }
}

/**
 * Builds the Overview client-grouped Excel ledger sheet model.
 * Every loan belonging to the same client stays grouped consecutively directly under
 * that client, regardless of when new loans were added.
 */
export function buildOverviewExcelSheet(
  workspace: Workspace,
  options: {
    filter?: OverviewSheetFilter;
    sort?: OverviewSheetSort;
    search?: string;
    businessDate?: string;
  } = {}
): OverviewExcelSheetModel {
  const filter = options.filter ?? 'all';
  const sort = options.sort ?? 'unpaid_first';
  const search = (options.search ?? '').trim();
  const searchLower = search.toLowerCase();
  const businessDateValue = options.businessDate || workspace.business_date || '';

  const clients = workspace.clients || [];
  const loans = workspace.loans || [];
  const payments = workspace.payments || [];
  const charges = workspace.charges || [];
  const installments = workspace.installments || [];

  const loansByClient = new Map<string, Loan[]>();
  for (const l of loans) {
    const arr = loansByClient.get(l.client_id);
    if (arr) arr.push(l);
    else loansByClient.set(l.client_id, [l]);
  }

  let borrowersWithLoansCount = 0;
  let unpaidInterestMembersCount = 0;
  let overdueMembersCount = 0;
  let paidInterestMembersCount = 0;
  let closedMembersCount = 0;
  let noLoanMembersCount = 0;

  let activeLoansCount = 0;
  let unpaidLoansCount = 0;
  let paidLoansCount = 0;
  let closedLoansCount = 0;

  let totalOriginalPrincipalPaise = 0;
  let totalEstNextInterestPaise = 0;
  let totalInterestPaidPaise = 0;
  let totalInterestUnpaidPaise = 0;
  let totalCapitalPaidPaise = 0;
  let totalCapitalRemainingPaise = 0;
  let totalBalancePaise = 0;

  const buckets: ClientBucket[] = [];

  for (const client of clients) {
    const clientLoans = loansByClient.get(client.id) || [];
    const evaluated = clientLoans.map(l =>
      evaluateLoanEntry(client, l, charges, payments, installments, businessDateValue)
    );

    // Deterministic inside-client loan order: unpaid/overdue active first, then chronological
    evaluated.sort((a, b) => {
      if (a.closed !== b.closed) return a.closed ? 1 : -1;
      const rankDiff = priorityRank(a.statusKind) - priorityRank(b.statusKind);
      if (rankDiff !== 0) return rankDiff;
      const dueCmp = (a.dueDate || '9999-12-31').localeCompare(b.dueDate || '9999-12-31');
      if (dueCmp !== 0) return dueCmp;
      const disbCmp = (a.disbursedOn || '').localeCompare(b.disbursedOn || '');
      if (disbCmp !== 0) return disbCmp;
      return (a.loan?.id || '').localeCompare(b.loan?.id || '');
    });

    let clientUnpaid = 0;
    let clientCapitalRem = 0;
    let clientTotalBal = 0;
    let clientActiveCount = 0;
    let clientOverdue = false;
    let clientDueToday = false;

    for (const entry of evaluated) {
      totalOriginalPrincipalPaise += entry.originalPrincipalPaise;
      totalEstNextInterestPaise += entry.estNextInterestPaise;
      totalInterestPaidPaise += entry.interestPaidPaise;
      totalInterestUnpaidPaise += entry.interestUnpaidPaise;
      totalCapitalPaidPaise += entry.capitalPaidPaise;
      totalCapitalRemainingPaise += entry.capitalRemainingPaise;
      totalBalancePaise += entry.totalBalancePaise;

      clientUnpaid += entry.interestUnpaidPaise;
      clientCapitalRem += entry.capitalRemainingPaise;
      clientTotalBal += entry.totalBalancePaise;

      if (entry.closed) {
        closedLoansCount++;
      } else {
        activeLoansCount++;
        clientActiveCount++;
        if (entry.interestUnpaidPaise > 0 || entry.statusKind === 'overdue' || entry.statusKind === 'due_today') {
          unpaidLoansCount++;
        } else {
          paidLoansCount++;
        }
        if (entry.statusKind === 'overdue') clientOverdue = true;
        if (entry.statusKind === 'due_today') clientDueToday = true;
      }
    }

    if (clientLoans.length === 0) {
      noLoanMembersCount++;
    } else {
      borrowersWithLoansCount++;
      if (clientOverdue) overdueMembersCount++;
      if (clientUnpaid > 0 || clientOverdue || clientDueToday) {
        unpaidInterestMembersCount++;
      } else if (clientActiveCount > 0) {
        paidInterestMembersCount++;
      } else {
        closedMembersCount++;
      }
    }

    const matchesSearch =
      !searchLower ||
      client.name.toLowerCase().includes(searchLower) ||
      client.customer_code.toLowerCase().includes(searchLower) ||
      (client.phone || '').toLowerCase().includes(searchLower) ||
      (client.alternate_phone || '').toLowerCase().includes(searchLower);

    if (!matchesSearch) continue;

    const candidateEntries = evaluated.length > 0 ? evaluated : [emptyLoanRowForClient(client)];
    const filtered = candidateEntries.filter(entry => loanMatchesFilter(entry, filter));
    if (filtered.length === 0) continue;

    const finalizedEntries: OverviewSheetLoanRow[] = filtered.map((entry, idx) => ({
      ...entry,
      sNo: 0,
      loanIndexInClient: idx + 1,
      clientLoanCount: filtered.length,
      isFirstForClient: idx === 0,
      isLastForClient: idx === filtered.length - 1
    }));

    const filteredEarliestDueDate = filtered.reduce((best, r) => {
      if (r.closed || !r.dueDate) return best;
      return !best || r.dueDate < best ? r.dueDate : best;
    }, '');

    buckets.push({
      client,
      allLoanEntries: finalizedEntries,
      filteredLoanEntries: finalizedEntries,
      clientUnpaidInterestPaise: filtered.reduce((n, r) => n + r.interestUnpaidPaise, 0),
      clientCapitalRemainingPaise: filtered.reduce((n, r) => n + r.capitalRemainingPaise, 0),
      clientTotalBalancePaise: filtered.reduce((n, r) => n + r.totalBalancePaise, 0),
      hasOverdue: filtered.some(r => r.statusKind === 'overdue'),
      hasDueToday: filtered.some(r => r.statusKind === 'due_today'),
      earliestDueDate: filteredEarliestDueDate
    });
  }

  buckets.sort((a, b) => {
    if (sort === 'client_name') {
      return a.client.name.localeCompare(b.client.name) || a.client.customer_code.localeCompare(b.client.customer_code);
    }
    if (sort === 'capital_desc') {
      if (b.clientCapitalRemainingPaise !== a.clientCapitalRemainingPaise) {
        return b.clientCapitalRemainingPaise - a.clientCapitalRemainingPaise;
      }
      if (b.clientUnpaidInterestPaise !== a.clientUnpaidInterestPaise) {
        return b.clientUnpaidInterestPaise - a.clientUnpaidInterestPaise;
      }
      return a.client.name.localeCompare(b.client.name);
    }
    if (sort === 'due_date') {
      const dueCmp = (a.earliestDueDate || '9999-12-31').localeCompare(b.earliestDueDate || '9999-12-31');
      if (dueCmp !== 0) return dueCmp;
      if (b.clientUnpaidInterestPaise !== a.clientUnpaidInterestPaise) {
        return b.clientUnpaidInterestPaise - a.clientUnpaidInterestPaise;
      }
      return a.client.name.localeCompare(b.client.name);
    }

    // Default: unpaid_first (overdue/due-today/unpaid interest first, active next, closed/no loans last)
    if (a.hasOverdue !== b.hasOverdue) return a.hasOverdue ? -1 : 1;
    if (a.hasDueToday !== b.hasDueToday) return a.hasDueToday ? -1 : 1;
    if ((a.clientUnpaidInterestPaise > 0) !== (b.clientUnpaidInterestPaise > 0)) {
      return a.clientUnpaidInterestPaise > 0 ? -1 : 1;
    }
    if (b.clientUnpaidInterestPaise !== a.clientUnpaidInterestPaise) {
      return b.clientUnpaidInterestPaise - a.clientUnpaidInterestPaise;
    }
    if ((a.clientCapitalRemainingPaise > 0) !== (b.clientCapitalRemainingPaise > 0)) {
      return a.clientCapitalRemainingPaise > 0 ? -1 : 1;
    }
    if (b.clientTotalBalancePaise !== a.clientTotalBalancePaise) {
      return b.clientTotalBalancePaise - a.clientTotalBalancePaise;
    }
    return a.client.name.localeCompare(b.client.name);
  });

  const rows: OverviewSheetRow[] = [];
  const visibleTotals: OverviewSheetTotals = {
    rowCount: 0,
    loanCount: 0,
    clientCount: buckets.length,
    originalPrincipalPaise: 0,
    estNextInterestPaise: 0,
    interestPaidPaise: 0,
    interestUnpaidPaise: 0,
    capitalPaidPaise: 0,
    capitalRemainingPaise: 0,
    totalBalancePaise: 0
  };

  let sNo = 0;
  for (const bucket of buckets) {
    let subOrig = 0;
    let subEst = 0;
    let subIntPaid = 0;
    let subIntUnpaid = 0;
    let subCapPaid = 0;
    let subCapRem = 0;
    let subTotalBal = 0;

    for (const entry of bucket.filteredLoanEntries) {
      sNo++;
      const row: OverviewSheetLoanRow = {
        ...entry,
        sNo
      };
      rows.push(row);

      visibleTotals.rowCount++;
      if (row.loan) visibleTotals.loanCount++;
      visibleTotals.originalPrincipalPaise += row.originalPrincipalPaise;
      visibleTotals.estNextInterestPaise += row.estNextInterestPaise;
      visibleTotals.interestPaidPaise += row.interestPaidPaise;
      visibleTotals.interestUnpaidPaise += row.interestUnpaidPaise;
      visibleTotals.capitalPaidPaise += row.capitalPaidPaise;
      visibleTotals.capitalRemainingPaise += row.capitalRemainingPaise;
      visibleTotals.totalBalancePaise += row.totalBalancePaise;

      subOrig += row.originalPrincipalPaise;
      subEst += row.estNextInterestPaise;
      subIntPaid += row.interestPaidPaise;
      subIntUnpaid += row.interestUnpaidPaise;
      subCapPaid += row.capitalPaidPaise;
      subCapRem += row.capitalRemainingPaise;
      subTotalBal += row.totalBalancePaise;
    }

    if (bucket.filteredLoanEntries.length > 1) {
      rows.push({
        kind: 'subtotal',
        client: bucket.client,
        loanCount: bucket.filteredLoanEntries.length,
        originalPrincipalPaise: subOrig,
        estNextInterestPaise: subEst,
        interestPaidPaise: subIntPaid,
        interestUnpaidPaise: subIntUnpaid,
        capitalPaidPaise: subCapPaid,
        capitalRemainingPaise: subCapRem,
        totalBalancePaise: subTotalBal,
        hasUnpaidInterest: subIntUnpaid > 0
      });
    }
  }

  return {
    filter,
    sort,
    search,
    businessDate: businessDateValue,
    rows,
    visibleTotals,
    portfolioSummary: {
      totalClientsCount: clients.length,
      borrowersWithLoansCount,
      unpaidInterestMembersCount,
      overdueMembersCount,
      paidInterestMembersCount,
      closedMembersCount,
      noLoanMembersCount,
      totalLoansCount: loans.length,
      activeLoansCount,
      unpaidLoansCount,
      paidLoansCount,
      closedLoansCount,
      totalOriginalPrincipalPaise,
      totalEstNextInterestPaise,
      totalInterestPaidPaise,
      totalInterestUnpaidPaise,
      totalCapitalPaidPaise,
      totalCapitalRemainingPaise,
      totalBalancePaise
    }
  };
}

const SHEET_HEADERS = [
  'S.No',
  'Client ID',
  'Client Name',
  'Phone',
  'Loan Ref',
  'Type',
  'Disbursed Date',
  'Due Date',
  'Rate',
  'Loan Amount (INR)',
  'Est. Next Interest (INR)',
  'Interest Paid (INR)',
  'Interest Unpaid (INR)',
  'Capital Remaining (INR)',
  'Total Balance (INR)',
  'Last Paid Date',
  'Status'
] as const;

export function buildOverviewCsv(model: OverviewExcelSheetModel): string {
  const lines: string[] = [];
  const summary = model.portfolioSummary;
  const totals = model.visibleTotals;

  lines.push(
    [
      sanitizeCsvCell('VELMURUGAN CAPITAL — CLIENT INTEREST & CAPITAL EXCEL SHEET'),
      sanitizeCsvCell(`As of ${formatShortDate(model.businessDate)}`),
      sanitizeCsvCell(`View: ${getFilterLabel(model.filter)}`)
    ].join(',')
  );
  lines.push(
    [
      sanitizeCsvCell(`Total Clients: ${summary.totalClientsCount}`),
      sanitizeCsvCell(`Unpaid Interest Members: ${summary.unpaidInterestMembersCount}`),
      sanitizeCsvCell(`Interest Cleared Members (Active): ${summary.paidInterestMembersCount}`),
      sanitizeCsvCell(`Closed Members: ${summary.closedMembersCount}`),
      sanitizeCsvCell(`Total Interest Paid (INR): ${fromPaise(summary.totalInterestPaidPaise).toFixed(2)}`),
      sanitizeCsvCell(`Total Interest Unpaid (INR): ${fromPaise(summary.totalInterestUnpaidPaise).toFixed(2)}`),
      sanitizeCsvCell(`Total Capital Remaining (INR): ${fromPaise(summary.totalCapitalRemainingPaise).toFixed(2)}`)
    ].join(',')
  );
  lines.push('');
  lines.push(SHEET_HEADERS.map(h => sanitizeCsvCell(h)).join(','));

  for (const row of model.rows) {
    if (row.kind === 'loan') {
      const cells = [
        String(row.sNo),
        sanitizeCsvCell(row.client.customer_code),
        sanitizeCsvCell(row.client.name),
        sanitizeCsvCell(row.client.phone || row.client.alternate_phone || '—'),
        sanitizeCsvCell(row.loanRef),
        sanitizeCsvCell(row.loanTypeLabel),
        sanitizeCsvCell(row.disbursedOn ? formatShortDate(row.disbursedOn) : '—'),
        sanitizeCsvCell(row.dueDate ? formatShortDate(row.dueDate) : row.closed ? 'Settled' : '—'),
        sanitizeCsvCell(row.rateLabel),
        fromPaise(row.originalPrincipalPaise).toFixed(2),
        fromPaise(row.estNextInterestPaise).toFixed(2),
        fromPaise(row.interestPaidPaise).toFixed(2),
        fromPaise(row.interestUnpaidPaise).toFixed(2),
        fromPaise(row.capitalRemainingPaise).toFixed(2),
        fromPaise(row.totalBalancePaise).toFixed(2),
        sanitizeCsvCell(row.lastPaidOn ? formatShortDate(row.lastPaidOn) : '—'),
        sanitizeCsvCell(row.statusLabel)
      ];
      lines.push(cells.join(','));
    } else {
      const cells = [
        sanitizeCsvCell(''),
        sanitizeCsvCell(row.client.customer_code),
        sanitizeCsvCell(`Client Total — ${row.client.name} (${row.loanCount} loans)`),
        sanitizeCsvCell(''),
        sanitizeCsvCell(`${row.loanCount} loans`),
        sanitizeCsvCell('Client Subtotal'),
        sanitizeCsvCell(''),
        sanitizeCsvCell(''),
        sanitizeCsvCell(''),
        fromPaise(row.originalPrincipalPaise).toFixed(2),
        fromPaise(row.estNextInterestPaise).toFixed(2),
        fromPaise(row.interestPaidPaise).toFixed(2),
        fromPaise(row.interestUnpaidPaise).toFixed(2),
        fromPaise(row.capitalRemainingPaise).toFixed(2),
        fromPaise(row.totalBalancePaise).toFixed(2),
        sanitizeCsvCell(''),
        sanitizeCsvCell(row.hasUnpaidInterest ? 'UNPAID' : 'CLEAR')
      ];
      lines.push(cells.join(','));
    }
  }

  lines.push(
    [
      sanitizeCsvCell('TOTAL'),
      sanitizeCsvCell(`${totals.clientCount} clients`),
      sanitizeCsvCell(`${totals.loanCount} loans`),
      sanitizeCsvCell(''),
      sanitizeCsvCell(''),
      sanitizeCsvCell('Grand Total'),
      sanitizeCsvCell(''),
      sanitizeCsvCell(''),
      sanitizeCsvCell(''),
      fromPaise(totals.originalPrincipalPaise).toFixed(2),
      fromPaise(totals.estNextInterestPaise).toFixed(2),
      fromPaise(totals.interestPaidPaise).toFixed(2),
      fromPaise(totals.interestUnpaidPaise).toFixed(2),
      fromPaise(totals.capitalRemainingPaise).toFixed(2),
      fromPaise(totals.totalBalancePaise).toFixed(2),
      sanitizeCsvCell(''),
      sanitizeCsvCell('')
    ].join(',')
  );

  return '\uFEFF' + lines.join('\r\n');
}

function colLetter(colIdx0: number): string {
  let n = colIdx0;
  let out = '';
  while (n >= 0) {
    out = String.fromCharCode((n % 26) + 65) + out;
    n = Math.floor(n / 26) - 1;
  }
  return out;
}

function strCell(colIdx0: number, rowNum: number, value: string, styleIdx: number): string {
  const ref = `${colLetter(colIdx0)}${rowNum}`;
  return `<c r="${ref}" t="inlineStr" s="${styleIdx}"><is><t xml:space="preserve">${escapeXmlText(value)}</t></is></c>`;
}

function numCell(colIdx0: number, rowNum: number, value: number, styleIdx: number): string {
  const ref = `${colLetter(colIdx0)}${rowNum}`;
  const safeVal = Number.isFinite(value) ? value : 0;
  return `<c r="${ref}" t="n" s="${styleIdx}"><v>${safeVal}</v></c>`;
}

/**
 * Generates a native OOXML Excel workbook (`.xlsx`) containing summary member counts,
 * client-grouped loan rows, per-client subtotals, INR number formatting, frozen header row,
 * autofilter, and landscape print-to-fit setup.
 */
export function buildOverviewXlsx(model: OverviewExcelSheetModel): Uint8Array {
  const summary = model.portfolioSummary;
  const totals = model.visibleTotals;
  const rowXmls: string[] = [];

  // Row 1: Workbook title
  rowXmls.push(
    `<row r="1" ht="26" customHeight="1">${strCell(0, 1, 'VELMURUGAN CAPITAL — CLIENT INTEREST & CAPITAL EXCEL SHEET', 1)}</row>`
  );

  // Row 2: Subtitle / report scope
  rowXmls.push(
    `<row r="2" ht="19" customHeight="1">${strCell(
      0,
      2,
      `Business Date: ${formatShortDate(model.businessDate)} · Filter: ${getFilterLabel(model.filter)}${model.search ? ` · Search: "${model.search}"` : ''} · Multiple loans for the same client are grouped together.`,
      2
    )}</row>`
  );

  // Row 3: Summary Strip Labels
  const kpiPairs: {label: string; value: number; isMoney: boolean}[] = [
    {label: 'Total Clients', value: summary.totalClientsCount, isMoney: false},
    {label: 'Unpaid Interest Members', value: summary.unpaidInterestMembersCount, isMoney: false},
    {label: 'Interest Cleared (Active)', value: summary.paidInterestMembersCount, isMoney: false},
    {label: 'Closed Members', value: summary.closedMembersCount, isMoney: false},
    {label: 'Total Interest Paid (INR)', value: fromPaise(summary.totalInterestPaidPaise), isMoney: true},
    {label: 'Total Interest Unpaid (INR)', value: fromPaise(summary.totalInterestUnpaidPaise), isMoney: true},
    {label: 'Total Capital Remaining (INR)', value: fromPaise(summary.totalCapitalRemainingPaise), isMoney: true}
  ];
  rowXmls.push(
    `<row r="3" ht="20" customHeight="1">${kpiPairs
      .map((k, idx) => strCell(idx * 2, 3, k.label, 3) + strCell(idx * 2 + 1, 3, '', 3))
      .join('')}</row>`
  );
  rowXmls.push(
    `<row r="4" ht="22" customHeight="1">${kpiPairs
      .map(
        (k, idx) =>
          numCell(idx * 2, 4, k.value, k.isMoney ? 5 : 4) +
          strCell(idx * 2 + 1, 4, '', 0)
      )
      .join('')}</row>`
  );

  // Row 5: Spacer
  rowXmls.push(`<row r="5" ht="10" customHeight="1"/>`);

  // Row 6: Table Header
  rowXmls.push(
    `<row r="6" ht="26" customHeight="1">${SHEET_HEADERS.map((h, i) => strCell(i, 6, h, 6)).join('')}</row>`
  );

  let rowNum = 6;
  for (const row of model.rows) {
    rowNum++;
    if (row.kind === 'loan') {
      const cont = !row.isFirstForClient;
      const textStyle = cont ? 8 : 7;
      const numStyle = cont ? 18 : 10;
      const unpaidStyle = row.interestUnpaidPaise > 0 ? 11 : numStyle;
      const statusStyle =
        row.statusKind === 'overdue' || row.statusKind === 'due_today' || row.statusKind === 'unpaid'
          ? 12
          : row.statusKind === 'paid'
          ? 13
          : textStyle;
      const dueStr = row.dueDate ? formatShortDate(row.dueDate) : row.closed ? 'Settled' : '—';
      const paidStr = row.lastPaidOn ? formatShortDate(row.lastPaidOn) : '—';

      const cells = [
        numCell(0, rowNum, row.sNo, 9),
        strCell(1, rowNum, row.client.customer_code, textStyle),
        strCell(2, rowNum, row.client.name, textStyle),
        strCell(3, rowNum, row.client.phone || row.client.alternate_phone || '—', textStyle),
        strCell(4, rowNum, row.loanRef, textStyle),
        strCell(5, rowNum, row.loanTypeLabel, textStyle),
        strCell(6, rowNum, row.disbursedOn ? formatShortDate(row.disbursedOn) : '—', textStyle),
        strCell(7, rowNum, dueStr, textStyle),
        strCell(8, rowNum, row.rateLabel, textStyle),
        numCell(9, rowNum, fromPaise(row.originalPrincipalPaise), numStyle),
        numCell(10, rowNum, fromPaise(row.estNextInterestPaise), numStyle),
        numCell(11, rowNum, fromPaise(row.interestPaidPaise), numStyle),
        numCell(12, rowNum, fromPaise(row.interestUnpaidPaise), unpaidStyle),
        numCell(13, rowNum, fromPaise(row.capitalRemainingPaise), numStyle),
        numCell(14, rowNum, fromPaise(row.totalBalancePaise), numStyle),
        strCell(15, rowNum, paidStr, textStyle),
        strCell(16, rowNum, row.statusLabel, statusStyle)
      ].join('');
      rowXmls.push(`<row r="${rowNum}" ht="20" customHeight="1">${cells}</row>`);
    } else {
      const cells = [
        strCell(0, rowNum, '', 14),
        strCell(1, rowNum, row.client.customer_code, 14),
        strCell(2, rowNum, `Client Total — ${row.client.name} (${row.loanCount} loans)`, 14),
        strCell(3, rowNum, '', 14),
        strCell(4, rowNum, `${row.loanCount} loans`, 14),
        strCell(5, rowNum, 'Client Subtotal', 14),
        strCell(6, rowNum, '', 14),
        strCell(7, rowNum, '', 14),
        strCell(8, rowNum, '', 14),
        numCell(9, rowNum, fromPaise(row.originalPrincipalPaise), 15),
        numCell(10, rowNum, fromPaise(row.estNextInterestPaise), 15),
        numCell(11, rowNum, fromPaise(row.interestPaidPaise), 15),
        numCell(12, rowNum, fromPaise(row.interestUnpaidPaise), 15),
        numCell(13, rowNum, fromPaise(row.capitalRemainingPaise), 15),
        numCell(14, rowNum, fromPaise(row.totalBalancePaise), 15),
        strCell(15, rowNum, '', 14),
        strCell(16, rowNum, row.hasUnpaidInterest ? 'UNPAID' : 'CLEAR', 14)
      ].join('');
      rowXmls.push(`<row r="${rowNum}" ht="21" customHeight="1">${cells}</row>`);
    }
  }

  // Grand Total row
  rowNum++;
  const totalCells = [
    strCell(0, rowNum, 'TOTAL', 16),
    strCell(1, rowNum, `${totals.clientCount} clients`, 16),
    strCell(2, rowNum, `${totals.loanCount} loans`, 16),
    strCell(3, rowNum, '', 16),
    strCell(4, rowNum, '', 16),
    strCell(5, rowNum, 'Grand Total', 16),
    strCell(6, rowNum, '', 16),
    strCell(7, rowNum, '', 16),
    strCell(8, rowNum, '', 16),
    numCell(9, rowNum, fromPaise(totals.originalPrincipalPaise), 17),
    numCell(10, rowNum, fromPaise(totals.estNextInterestPaise), 17),
    numCell(11, rowNum, fromPaise(totals.interestPaidPaise), 17),
    numCell(12, rowNum, fromPaise(totals.interestUnpaidPaise), 17),
    numCell(13, rowNum, fromPaise(totals.capitalRemainingPaise), 17),
    numCell(14, rowNum, fromPaise(totals.totalBalancePaise), 17),
    strCell(15, rowNum, '', 16),
    strCell(16, rowNum, '', 16)
  ].join('');
  rowXmls.push(`<row r="${rowNum}" ht="24" customHeight="1">${totalCells}</row>`);

  const colWidths = [7, 13, 24, 15, 11, 19, 14, 14, 14, 17, 18, 17, 17, 18, 17, 14, 18];
  const colsXml = colWidths
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
    .join('');

  const lastRow = rowNum;
  const lastTableRow = Math.max(6, lastRow - 1);
  const kpiMergeRefs = kpiPairs.flatMap((_, idx) => {
    const startCol = colLetter(idx * 2);
    const endCol = colLetter(idx * 2 + 1);
    return [`${startCol}3:${endCol}3`, `${startCol}4:${endCol}4`];
  });
  const mergeRefs = ['A1:Q1', 'A2:Q2', ...kpiMergeRefs];
  const mergeCellsXml = `<mergeCells count="${mergeRefs.length}">${mergeRefs
    .map(ref => `<mergeCell ref="${ref}"/>`)
    .join('')}</mergeCells>`;

  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
  <dimension ref="A1:Q${lastRow}"/>
  <sheetViews>
    <sheetView workbookViewId="0">
      <pane ySplit="6" topLeftCell="A7" activePane="bottomLeft" state="frozen"/>
    </sheetView>
  </sheetViews>
  <sheetFormatPr defaultRowHeight="20"/>
  <cols>${colsXml}</cols>
  <sheetData>${rowXmls.join('')}</sheetData>
  ${mergeCellsXml}
  <autoFilter ref="A6:Q${lastTableRow}"/>
  <pageMargins left="0.35" right="0.35" top="0.45" bottom="0.45" header="0.2" footer="0.2"/>
  <pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>
</worksheet>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="2">
    <numFmt numFmtId="164" formatCode="#,##0.00"/>
    <numFmt numFmtId="165" formatCode="#,##0"/>
  </numFmts>
  <fonts count="7">
    <font><sz val="10"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="14"/><color rgb="FF0F1D2E"/><name val="Calibri"/></font>
    <font><sz val="9.5"/><color rgb="FF475569"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF0F1D2E"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FFB91C1C"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF047857"/><name val="Calibri"/></font>
  </fonts>
  <fills count="9">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF102434"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF8FAFC"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEF2F2"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFECFDF5"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFFFFF"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="19">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="165" fontId="3" fillId="8" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="164" fontId="3" fillId="8" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="8" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="165" fontId="0" fillId="8" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="8" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="5" fillId="5" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="5" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="6" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="7" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="164" fontId="3" fillId="7" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="164" fontId="4" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
  </cellXfs>
</styleSheet>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Client Ledger Sheet" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const encoder = new TextEncoder();
  return createZip([
    {name: '[Content_Types].xml', data: encoder.encode(contentTypesXml)},
    {name: '_rels/.rels', data: encoder.encode(rootRelsXml)},
    {name: 'xl/workbook.xml', data: encoder.encode(workbookXml)},
    {name: 'xl/_rels/workbook.xml.rels', data: encoder.encode(workbookRelsXml)},
    {name: 'xl/styles.xml', data: encoder.encode(stylesXml)},
    {name: 'xl/worksheets/sheet1.xml', data: encoder.encode(sheetXml)}
  ]);
}

export function downloadOverviewXlsx(filename: string, bytes: Uint8Array): void {
  downloadBytes(
    filename,
    bytes as BlobPart,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
}

export function downloadOverviewCsv(filename: string, csvText: string): void {
  downloadBytes(filename, csvText, 'text/csv;charset=utf-8');
}
