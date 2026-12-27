import type {
  Client,
  InstallmentAllocation,
  InterestCharge,
  Loan,
  LoanInstallment,
  Payment
} from './types.ts';
import {percentOfPaise} from './installments.ts';

export type ChargeAllocationStatus =
  | 'paid'
  | 'due_today'
  | 'partial_due_today'
  | 'overdue'
  | 'partial_overdue'
  | 'unpaid'
  | 'partial_upcoming';

export type AllocatedInstallmentRow = {
  installment: LoanInstallment;
  principalDuePaise: number;
  interestDuePaise: number;
  totalDuePaise: number;
  principalPaidPaise: number;
  interestPaidPaise: number;
  totalPaidPaise: number;
  unpaidPrincipalPaise: number;
  unpaidInterestPaise: number;
  unpaidTotalPaise: number;
  status: ChargeAllocationStatus;
  statusLabel: string;
  isPaid: boolean;
  isDueToday: boolean;
  isOverdue: boolean;
  isUpcoming: boolean;
};

export type LoanInstallmentLedger = {
  rows: AllocatedInstallmentRow[];
  paidCount: number;
  remainingCount: number;
  overdueCount: number;
  overduePaise: number;
  overdueInterestPaise: number;
  dueTodayCount: number;
  dueTodayPaise: number;
  dueNowPaise: number;
  dueNowInterestPaise: number;
  totalRemainingPrincipalPaise: number;
  totalRemainingInterestPaise: number;
  maxPaymentPaise: number;
  upcomingInterestEstimatePaise: number;
  nextInstallment: AllocatedInstallmentRow | null;
  nextFutureInstallment: AllocatedInstallmentRow | null;
  currentMonthStatus: CurrentMonthInterestStatus;
};

export type InstallmentAllocationPreviewItem = {
  installmentNumber: number;
  dueOn: string;
  interestPaise: number;
  principalPaise: number;
  totalPaise: number;
};

export type InstallmentPaymentPreview = {
  interestPaise: number;
  principalPaise: number;
  totalPaise: number;
  maxPaymentPaise: number;
  allocations: InstallmentAllocationPreviewItem[];
};

export type AllocatedChargeRow = {
  charge: InterestCharge;
  amountPaise: number;
  paidPaise: number;
  unpaidPaise: number;
  status: ChargeAllocationStatus;
  statusLabel: string;
  isPaid: boolean;
  isDueToday: boolean;
  isOverdue: boolean;
};

export type CurrentMonthInterestStatus = {
  monthKey: string;
  hasPostedCharge: boolean;
  state: 'paid' | 'due_today' | 'overdue' | 'partial' | 'unpaid' | 'not_posted' | 'settled';
  label: string;
  postedPaise: number;
  paidPaise: number;
  unpaidPaise: number;
  dueOn: string | null;
  priorUnpaidPaise: number;
};

export type LoanInterestLedger = {
  rowsChronological: AllocatedChargeRow[];
  rowsNewestFirst: AllocatedChargeRow[];
  totalChargedPaise: number;
  totalInterestPaidPaise: number;
  totalUnpaidPaise: number;
  unallocatedInterestPaidPaise: number;
  upcomingInterestEstimatePaise: number;
  currentMonthStatus: CurrentMonthInterestStatus;
};

export type PaymentScheduleBreakdownRow = {
  key: string;
  numberLabel: string;
  dueOn: string;
  principalPaise: number;
  interestPaise: number;
  totalDuePaise: number;
  paidPaise: number;
  remainingPaise: number;
  cumulativeRemainingPaise: number;
  status: string;
  statusLabel: string;
  isPaid: boolean;
  isCurrentTarget: boolean;
  isUpcomingForecast?: boolean;
  draftAppliedPaise: number;
};

export type PaymentLoanDueScheduleSummary = {
  kind: 'installment' | 'monthly';
  scheduledCount: number;
  paidCount: number;
  remainingCount: number;
  currentTargetLabel: string;
  currentTargetDueOn: string | null;
  currentTargetRemainingPaise: number;
  advanceDraftPaise: number;
  rows: PaymentScheduleBreakdownRow[];
};

export type HomeMonthlyStatusKind =
  | 'overdue'
  | 'due_today'
  | 'unpaid'
  | 'cleared_paid'
  | 'cleared_upcoming'
  | 'cleared_mixed'
  | 'settled';

export type BorrowerHomeSummary = {
  remainingPrincipal: number;
  unpaidInterest: number;
  totalBalance: number;
  upcomingInterestEstimate: number;
  advanceInterestCredit: number;
  prePostingUpcomingEstimate: number;
  currentMonthPaidAmount: number;
  activeLoansCount: number;
  closedLoansCount: number;
  totalLoansCount: number;
  unpaidChargeCount: number;
  overdueChargeCount: number;
  dueTodayChargeCount: number;
  overdueInstallmentCount: number;
  dueTodayInstallmentCount: number;
  overdueCount: number;
  dueTodayCount: number;
  overdueAmount: number;
  paidCurrentMonthLoansCount: number;
  prePostingLoansCount: number;
  currentMonthKey: string;
  earliestNextDueOn: string | null;
  statusKind: HomeMonthlyStatusKind;
};

export type PersistedInstallmentSupport = {
  supported: boolean;
  termsCode: string;
};

export function toPaise(value: number | string | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0;
  const raw = typeof value === 'string' ? value.trim() : String(value);
  const match = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(raw);
  if (match && (match[2] || match[3])) {
    const sign = match[1] === '-' ? -1 : 1;
    const whole = Number(match[2] || '0');
    const frac = (match[3] || '').padEnd(3, '0');
    const paise = whole * 100 + Number(frac.slice(0, 2)) + (frac[2] >= '5' ? 1 : 0);
    return paise === 0 ? 0 : sign * paise;
  }
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  const rounded = Math.round(num * 100);
  return rounded === 0 ? 0 : rounded;
}

export function fromPaise(paise: number): number {
  return paise / 100;
}

export function sumMoney(values: ReadonlyArray<number | string | null | undefined>): number {
  return fromPaise(values.reduce<number>((sum, value) => sum + toPaise(value), 0));
}

export function isLegacyFlatTotalLoan(loan: Pick<Loan, 'terms_code'>): boolean {
  return loan.terms_code === 'installment_flat_v1';
}

export function isMonthlyRateFlatInstallmentLoan(loan: Pick<Loan, 'terms_code'>): boolean {
  return loan.terms_code === 'installment_flat_v2';
}

export function isFlatInstallmentLoan(loan: Pick<Loan, 'terms_code'>): boolean {
  return (
    loan.terms_code === 'installment_flat_v1' ||
    loan.terms_code === 'installment_flat_v2'
  );
}

export function isInstallmentLoan(loan: Pick<Loan, 'terms_code'>): boolean {
  return (
    loan.terms_code === 'installment_reducing_v1' ||
    loan.terms_code === 'installment_flat_v1' ||
    loan.terms_code === 'installment_flat_v2'
  );
}

export function isSemimonthlyInstallmentLoan(
  loan: Pick<Loan, 'terms_code' | 'installment_frequency'>
): boolean {
  return (
    loan.terms_code === 'installment_flat_v2' &&
    loan.installment_frequency === 'semimonthly'
  );
}

export function getInstallmentTotalRatePercent(
  loan: Pick<Loan, 'terms_code' | 'monthly_rate' | 'installment_months'>
): number {
  const rate = Number(loan.monthly_rate || 0);
  if (loan.terms_code === 'installment_flat_v2') {
    return Number((rate * Number(loan.installment_months || 0)).toFixed(4));
  }
  return rate;
}

export function getExpectedInstallmentCount(
  loan: Pick<Loan, 'terms_code' | 'installment_months' | 'installment_frequency'>
): number {
  const months = Number(loan.installment_months || 0);
  if (loan.terms_code === 'installment_flat_v2' && loan.installment_frequency === 'semimonthly') {
    return months * 2;
  }
  return months;
}

function formatUtcDateYmd(d: Date): string {
  const yy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function followingMonthEndYmd(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((ymd || '').slice(0, 10));
  if (!m) return '';
  const year = Number(m[1]);
  const month = Number(m[2]); // 1-based month; Date.UTC(year, month + 1, 0) = last day of following month
  return formatUtcDateYmd(new Date(Date.UTC(year, month + 1, 0)));
}

/**
 * Advances to the next 15-day half-month due date:
 * days 1..15 -> end of the same month; days 16..31 -> 15th of the next month.
 * Matches PostgreSQL `finance_private.following_half_month_end`.
 */
export function followingHalfMonthEndYmd(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((ymd || '').slice(0, 10));
  if (!m) return '';
  const year = Number(m[1]);
  const month = Number(m[2]); // 1-based month
  const day = Number(m[3]);
  const d =
    day <= 15
      ? new Date(Date.UTC(year, month, 0))
      : new Date(Date.UTC(year, month, 15));
  return formatUtcDateYmd(d);
}

/**
 * Adds whole calendar months to `ymd` keeping the same day-of-month
 * (clamped to the target month's last day for days 29..31).
 * Matches PostgreSQL `(p_disbursed_on + make_interval(months => k))::date`.
 */
export function addMonthsExactDayYmd(ymd: string, monthsToAdd: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((ymd || '').slice(0, 10));
  if (!m || !Number.isInteger(monthsToAdd)) return '';
  const startYear = Number(m[1]);
  const startMonth0 = Number(m[2]) - 1;
  const startDay = Number(m[3]);
  const targetTotalMonths = startYear * 12 + startMonth0 + monthsToAdd;
  const targetYear = Math.floor(targetTotalMonths / 12);
  const targetMonth0 = ((targetTotalMonths % 12) + 12) % 12;
  const lastDayOfTargetMonth = new Date(
    Date.UTC(targetYear, targetMonth0 + 1, 0)
  ).getUTCDate();
  const clampedDay = Math.min(startDay, lastDayOfTargetMonth);
  return formatUtcDateYmd(new Date(Date.UTC(targetYear, targetMonth0, clampedDay)));
}

/**
 * Adds exact calendar days to `ymd` in UTC.
 * Matches PostgreSQL `(p_disbursed_on + days_to_add)::date`.
 */
export function addDaysYmd(ymd: string, daysToAdd: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((ymd || '').slice(0, 10));
  if (!m || !Number.isInteger(daysToAdd)) return '';
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + daysToAdd));
  return formatUtcDateYmd(d);
}

/**
 * Computes the scheduled due date for `installment_flat_v2` installment `installmentNumber1Based`
 * (`1..totalCount`) directly from the loan's `disbursedOn` date:
 * - `'monthly'`: same day each month (`disbursedOn + installmentNumber1Based months`)
 * - `'semimonthly'`: exact +15 days steps (`disbursedOn + installmentNumber1Based * 15 days`)
 */
export function getInstallmentScheduledDueOnYmd(
  disbursedOn: string,
  installmentNumber1Based: number,
  frequency: 'monthly' | 'semimonthly' = 'monthly'
): string {
  if (!Number.isInteger(installmentNumber1Based) || installmentNumber1Based < 1) return '';
  return frequency === 'semimonthly'
    ? addDaysYmd(disbursedOn, installmentNumber1Based * 15)
    : addMonthsExactDayYmd(disbursedOn, installmentNumber1Based);
}

/**
 * Returns the 1-based due date for monthly simple interest (`monthly_remaining_v1`)
 * anchored to the exact disbursement calendar date (with month-end clamping for days 29..31).
 */
export function getMonthlyInterestScheduledDueOnYmd(
  disbursedOn: string,
  periodNumber1Based: number
): string {
  if (!Number.isInteger(periodNumber1Based) || periodNumber1Based < 1) return '';
  return addMonthsExactDayYmd(disbursedOn, periodNumber1Based);
}

export function estimateMonthlyInterestPaise(
  loan: Pick<Loan, 'balance'> & {monthly_rate?: number}
): number {
  const principalPaise = Math.max(0, toPaise(loan.balance.principal));
  const ratePercent = Number(loan.monthly_rate || 0);
  if (principalPaise === 0 || !Number.isFinite(ratePercent) || ratePercent <= 0) return 0;
  return percentOfPaise(principalPaise, ratePercent);
}

export function isLoanClosed(loan: Pick<Loan, 'balance'>): boolean {
  const maxRem = loan.balance.max_payment ?? loan.balance.total;
  return toPaise(loan.balance.total) === 0 && toPaise(maxRem) === 0;
}

/**
 * Checks whether a loan uses a persisted installment schedule
 * (`installment_flat_v1` or `installment_reducing_v1` with persisted rows in
 * finance_loan_installments) vs legacy `monthly_remaining_v1`.
 */
export function getPersistedInstallmentSupport(
  loan: Pick<Loan, 'terms_code'> & {id?: string},
  installments: LoanInstallment[] = []
): PersistedInstallmentSupport {
  const termsCode = loan.terms_code || 'monthly_remaining_v1';
  const hasRows = loan.id ? installments.some(i => i.loan_id === loan.id) : false;
  return {
    supported:
      termsCode === 'installment_reducing_v1' ||
      termsCode === 'installment_flat_v1' ||
      termsCode === 'installment_flat_v2' ||
      hasRows,
    termsCode
  };
}

/**
 * Allocates actual loan interest_paid payments oldest-first (FIFO) across actual
 * persisted finance_interest_charges ordered by `due_on`, then derives the
 * current-month posted interest status against workspace `businessDate` (YYYY-MM-DD).
 */
export function allocateLoanInterestCharges(
  loan: Pick<Loan, 'id' | 'next_due_on' | 'balance'> & {monthly_rate?: number},
  charges: InterestCharge[],
  payments: Payment[],
  businessDate: string
): LoanInterestLedger {
  const loanCharges = charges
    .filter(c => c.loan_id === loan.id)
    .slice()
    .sort((a, b) => a.due_on.localeCompare(b.due_on) || a.id.localeCompare(b.id));

  const loanPayments = payments.filter(p => p.loan_id === loan.id);
  const totalInterestPaidPaise = loanPayments.reduce(
    (sum, p) => sum + toPaise(p.interest_paid),
    0
  );

  let remainingPaidPaise = totalInterestPaidPaise;
  let totalChargedPaise = 0;

  const rowsChronological: AllocatedChargeRow[] = loanCharges.map(charge => {
    const amountPaise = Math.max(0, toPaise(charge.amount));
    const paidPaise = Math.min(remainingPaidPaise, amountPaise);
    const unpaidPaise = amountPaise - paidPaise;
    remainingPaidPaise -= paidPaise;
    totalChargedPaise += amountPaise;

    let status: ChargeAllocationStatus;
    let statusLabel: string;
    const isPaid = unpaidPaise === 0;
    const isDueToday = !isPaid && charge.due_on === businessDate;
    const isOverdue = !isPaid && charge.due_on < businessDate;

    if (isPaid) {
      status = 'paid';
      statusLabel = 'Paid';
    } else if (isDueToday) {
      status = paidPaise > 0 ? 'partial_due_today' : 'due_today';
      statusLabel = paidPaise > 0 ? 'Partially paid · Due today' : 'Due today';
    } else if (isOverdue) {
      status = paidPaise > 0 ? 'partial_overdue' : 'overdue';
      statusLabel = paidPaise > 0 ? 'Partially paid · Overdue' : 'Overdue';
    } else {
      status = paidPaise > 0 ? 'partial_upcoming' : 'unpaid';
      statusLabel = paidPaise > 0 ? 'Partially paid' : 'Unpaid';
    }

    return {
      charge,
      amountPaise,
      paidPaise,
      unpaidPaise,
      status,
      statusLabel,
      isPaid,
      isDueToday,
      isOverdue
    };
  });

  const rowsNewestFirst = rowsChronological.slice().reverse();
  const totalUnpaidPaise = rowsChronological.reduce((sum, r) => sum + r.unpaidPaise, 0);

  const monthKey = businessDate.slice(0, 7);
  const currentMonthRows = rowsChronological.filter(
    r => r.charge.due_on.slice(0, 7) === monthKey
  );
  const priorUnpaidPaise = rowsChronological
    .filter(r => r.charge.due_on.slice(0, 7) < monthKey)
    .reduce((sum, r) => sum + r.unpaidPaise, 0);

  const isSettled = toPaise(loan.balance.principal) === 0 && toPaise(loan.balance.interest) === 0;
  let currentMonthStatus: CurrentMonthInterestStatus;

  if (isSettled) {
    currentMonthStatus = {
      monthKey,
      hasPostedCharge: false,
      state: 'settled',
      label: 'Settled',
      postedPaise: 0,
      paidPaise: 0,
      unpaidPaise: 0,
      dueOn: null,
      priorUnpaidPaise
    };
  } else if (currentMonthRows.length > 0) {
    const postedPaise = currentMonthRows.reduce((s, r) => s + r.amountPaise, 0);
    const paidPaise = currentMonthRows.reduce((s, r) => s + r.paidPaise, 0);
    const unpaidPaise = currentMonthRows.reduce((s, r) => s + r.unpaidPaise, 0);
    const dueOn = currentMonthRows[currentMonthRows.length - 1].charge.due_on;

    let state: CurrentMonthInterestStatus['state'];
    let label: string;
    if (unpaidPaise === 0) {
      state = 'paid';
      label = 'Paid';
    } else if (currentMonthRows.some(r => r.isDueToday)) {
      state = paidPaise > 0 ? 'partial' : 'due_today';
      label = paidPaise > 0 ? 'Partially paid · Due today' : 'Due today';
    } else if (currentMonthRows.some(r => r.isOverdue)) {
      state = paidPaise > 0 ? 'partial' : 'overdue';
      label = paidPaise > 0 ? 'Partially paid · Overdue' : 'Overdue';
    } else {
      state = paidPaise > 0 ? 'partial' : 'unpaid';
      label = paidPaise > 0 ? 'Partially paid' : 'Unpaid';
    }

    currentMonthStatus = {
      monthKey,
      hasPostedCharge: true,
      state,
      label,
      postedPaise,
      paidPaise,
      unpaidPaise,
      dueOn,
      priorUnpaidPaise
    };
  } else {
    currentMonthStatus = {
      monthKey,
      hasPostedCharge: false,
      state: 'not_posted',
      label: 'Not yet posted',
      postedPaise: 0,
      paidPaise: 0,
      unpaidPaise: 0,
      dueOn: loan.next_due_on || null,
      priorUnpaidPaise
    };
  }

  const advancePaidPaise = Math.max(
    remainingPaidPaise,
    toPaise(loan.balance.advance_interest ?? 0)
  );
  const rawMonthlyEstimate = isSettled ? 0 : estimateMonthlyInterestPaise(loan);
  const upcomingInterestEstimatePaise = Math.max(0, rawMonthlyEstimate - advancePaidPaise);

  return {
    rowsChronological,
    rowsNewestFirst,
    totalChargedPaise,
    totalInterestPaidPaise,
    totalUnpaidPaise,
    unallocatedInterestPaidPaise: advancePaidPaise,
    upcomingInterestEstimatePaise,
    currentMonthStatus
  };
}

export function allocateLoanInstallments(
  loan: Pick<Loan, 'id' | 'next_due_on' | 'balance'>,
  installments: LoanInstallment[],
  businessDate: string
): LoanInstallmentLedger {
  const loanRows = installments
    .filter(i => i.loan_id === loan.id)
    .slice()
    .sort((a, b) => a.installment_number - b.installment_number || a.due_on.localeCompare(b.due_on));

  let paidCount = 0;
  let remainingCount = 0;
  let overdueCount = 0;
  let overduePaise = 0;
  let overdueInterestPaise = 0;
  let dueTodayCount = 0;
  let dueTodayPaise = 0;
  let dueNowPaise = 0;
  let dueNowInterestPaise = 0;
  let totalRemainingPrincipalPaise = 0;
  let totalRemainingInterestPaise = 0;
  let maxPaymentPaise = 0;

  const rows: AllocatedInstallmentRow[] = loanRows.map(inst => {
    const principalDuePaise = Math.max(0, toPaise(inst.principal_due));
    const interestDuePaise = Math.max(0, toPaise(inst.interest_due));
    const totalDuePaise = principalDuePaise + interestDuePaise;
    const principalPaidPaise = Math.min(principalDuePaise, Math.max(0, toPaise(inst.principal_paid)));
    const interestPaidPaise = Math.min(interestDuePaise, Math.max(0, toPaise(inst.interest_paid)));
    const totalPaidPaise = principalPaidPaise + interestPaidPaise;
    const unpaidPrincipalPaise = principalDuePaise - principalPaidPaise;
    const unpaidInterestPaise = interestDuePaise - interestPaidPaise;
    const unpaidTotalPaise = unpaidPrincipalPaise + unpaidInterestPaise;

    const isPaid = unpaidTotalPaise === 0;
    const isDueToday = !isPaid && inst.due_on === businessDate;
    const isOverdue = !isPaid && inst.due_on < businessDate;
    const isUpcoming = !isPaid && inst.due_on > businessDate;

    let status: ChargeAllocationStatus;
    let statusLabel: string;
    if (isPaid) {
      status = 'paid';
      statusLabel = 'Paid';
      paidCount++;
    } else if (isDueToday) {
      status = totalPaidPaise > 0 ? 'partial_due_today' : 'due_today';
      statusLabel = totalPaidPaise > 0 ? 'Partially paid · Due today' : 'Due today';
      remainingCount++;
      dueTodayCount++;
      dueTodayPaise += unpaidTotalPaise;
      dueNowPaise += unpaidTotalPaise;
      dueNowInterestPaise += unpaidInterestPaise;
    } else if (isOverdue) {
      status = totalPaidPaise > 0 ? 'partial_overdue' : 'overdue';
      statusLabel = totalPaidPaise > 0 ? 'Partially paid · Overdue' : 'Overdue';
      remainingCount++;
      overdueCount++;
      overduePaise += unpaidTotalPaise;
      overdueInterestPaise += unpaidInterestPaise;
      dueNowPaise += unpaidTotalPaise;
      dueNowInterestPaise += unpaidInterestPaise;
    } else {
      status = totalPaidPaise > 0 ? 'partial_upcoming' : 'unpaid';
      statusLabel = totalPaidPaise > 0 ? 'Partially paid' : 'Scheduled';
      remainingCount++;
    }

    totalRemainingPrincipalPaise += unpaidPrincipalPaise;
    totalRemainingInterestPaise += unpaidInterestPaise;
    maxPaymentPaise += unpaidTotalPaise;

    return {
      installment: inst,
      principalDuePaise,
      interestDuePaise,
      totalDuePaise,
      principalPaidPaise,
      interestPaidPaise,
      totalPaidPaise,
      unpaidPrincipalPaise,
      unpaidInterestPaise,
      unpaidTotalPaise,
      status,
      statusLabel,
      isPaid,
      isDueToday,
      isOverdue,
      isUpcoming
    };
  });

  const nextInstallment = rows.find(r => !r.isPaid) || null;
  const nextFutureInstallment = rows.find(r => r.isUpcoming && r.unpaidTotalPaise > 0) || null;
  const upcomingInterestEstimatePaise = nextFutureInstallment ? nextFutureInstallment.unpaidInterestPaise : 0;

  const monthKey = businessDate.slice(0, 7);
  const currentMonthRows = rows.filter(r => r.installment.due_on.slice(0, 7) === monthKey);
  const priorUnpaidPaise = rows
    .filter(r => r.installment.due_on.slice(0, 7) < monthKey)
    .reduce((sum, r) => sum + r.unpaidTotalPaise, 0);

  let currentMonthStatus: CurrentMonthInterestStatus;
  if (maxPaymentPaise === 0 && toPaise(loan.balance.total) === 0) {
    currentMonthStatus = {
      monthKey,
      hasPostedCharge: false,
      state: 'settled',
      label: 'Settled',
      postedPaise: 0,
      paidPaise: 0,
      unpaidPaise: 0,
      dueOn: null,
      priorUnpaidPaise
    };
  } else if (currentMonthRows.length > 0) {
    const activeMonthRow =
      currentMonthRows.find(r => r.isOverdue) ||
      currentMonthRows.find(r => r.isDueToday) ||
      currentMonthRows.find(r => !r.isPaid) ||
      currentMonthRows[currentMonthRows.length - 1];
    const scheduledTotalPaise = currentMonthRows.reduce((s, r) => s + r.totalDuePaise, 0);
    const paidTotalPaise = currentMonthRows.reduce((s, r) => s + r.totalPaidPaise, 0);
    const unpaidTotalPaise = currentMonthRows.reduce((s, r) => s + r.unpaidTotalPaise, 0);
    const dueOn = activeMonthRow.installment.due_on;

    if (unpaidTotalPaise === 0) {
      currentMonthStatus = {
        monthKey,
        hasPostedCharge: true,
        state: 'paid',
        label: 'Paid',
        postedPaise: scheduledTotalPaise,
        paidPaise: paidTotalPaise,
        unpaidPaise: 0,
        dueOn,
        priorUnpaidPaise
      };
    } else if (activeMonthRow.isDueToday) {
      currentMonthStatus = {
        monthKey,
        hasPostedCharge: true,
        state: activeMonthRow.totalPaidPaise > 0 ? 'partial' : 'due_today',
        label: activeMonthRow.totalPaidPaise > 0 ? 'Partially paid · Due today' : 'Due today',
        postedPaise: scheduledTotalPaise,
        paidPaise: paidTotalPaise,
        unpaidPaise: unpaidTotalPaise,
        dueOn,
        priorUnpaidPaise
      };
    } else if (activeMonthRow.isOverdue) {
      currentMonthStatus = {
        monthKey,
        hasPostedCharge: true,
        state: activeMonthRow.totalPaidPaise > 0 ? 'partial' : 'overdue',
        label: activeMonthRow.totalPaidPaise > 0 ? 'Partially paid · Overdue' : 'Overdue',
        postedPaise: scheduledTotalPaise,
        paidPaise: paidTotalPaise,
        unpaidPaise: unpaidTotalPaise,
        dueOn,
        priorUnpaidPaise
      };
    } else {
      currentMonthStatus = {
        monthKey,
        hasPostedCharge: false,
        state: 'not_posted',
        label: paidTotalPaise > 0 ? 'Partially paid · Scheduled' : 'Scheduled',
        postedPaise: scheduledTotalPaise,
        paidPaise: paidTotalPaise,
        unpaidPaise: unpaidTotalPaise,
        dueOn,
        priorUnpaidPaise
      };
    }
  } else {
    currentMonthStatus = {
      monthKey,
      hasPostedCharge: false,
      state: 'not_posted',
      label: 'Scheduled',
      postedPaise: 0,
      paidPaise: 0,
      unpaidPaise: 0,
      dueOn: nextInstallment ? nextInstallment.installment.due_on : loan.next_due_on || null,
      priorUnpaidPaise
    };
  }

  return {
    rows,
    paidCount,
    remainingCount,
    overdueCount,
    overduePaise,
    overdueInterestPaise,
    dueTodayCount,
    dueTodayPaise,
    dueNowPaise,
    dueNowInterestPaise,
    totalRemainingPrincipalPaise,
    totalRemainingInterestPaise,
    maxPaymentPaise,
    upcomingInterestEstimatePaise,
    nextInstallment,
    nextFutureInstallment,
    currentMonthStatus
  };
}

export function previewInstallmentPaymentAllocation(
  installments: LoanInstallment[],
  amountRupees: number | string
): InstallmentPaymentPreview {
  const maxPaymentPaise = installments.reduce(
    (s, inst) =>
      s +
      Math.max(0, toPaise(inst.interest_due) - toPaise(inst.interest_paid)) +
      Math.max(0, toPaise(inst.principal_due) - toPaise(inst.principal_paid)),
    0
  );
  let remainingPaise = Math.min(maxPaymentPaise, Math.max(0, toPaise(amountRupees)));
  let interestPaise = 0;
  let principalPaise = 0;
  const allocations: InstallmentAllocationPreviewItem[] = [];

  const sorted = installments
    .slice()
    .sort((a, b) => a.installment_number - b.installment_number);

  for (const inst of sorted) {
    if (remainingPaise <= 0) break;
    const remI = Math.max(0, toPaise(inst.interest_due) - toPaise(inst.interest_paid));
    const remP = Math.max(0, toPaise(inst.principal_due) - toPaise(inst.principal_paid));
    if (remI === 0 && remP === 0) continue;

    const payI = Math.min(remainingPaise, remI);
    remainingPaise -= payI;
    const payP = Math.min(remainingPaise, remP);
    remainingPaise -= payP;

    if (payI > 0 || payP > 0) {
      interestPaise += payI;
      principalPaise += payP;
      allocations.push({
        installmentNumber: inst.installment_number,
        dueOn: inst.due_on,
        interestPaise: payI,
        principalPaise: payP,
        totalPaise: payI + payP
      });
    }
  }

  return {
    interestPaise,
    principalPaise,
    totalPaise: interestPaise + principalPaise,
    maxPaymentPaise,
    allocations
  };
}

export function summarizeBorrowerHome(
  loans: Loan[],
  charges: InterestCharge[],
  payments: Payment[],
  businessDate: string,
  installments: LoanInstallment[] = []
): BorrowerHomeSummary {
  let remainingPrincipalPaise = 0;
  let unpaidInterestPaise = 0;
  let totalBalancePaise = 0;
  let upcomingInterestEstimatePaise = 0;
  let advanceInterestCreditPaise = 0;
  let prePostingUpcomingEstimatePaise = 0;
  let currentMonthPaidPaise = 0;
  let activeLoansCount = 0;
  let closedLoansCount = 0;
  let unpaidChargeCount = 0;
  let overdueChargeCount = 0;
  let dueTodayChargeCount = 0;
  let overdueInstallmentCount = 0;
  let dueTodayInstallmentCount = 0;
  let overdueAmountPaise = 0;
  let paidCurrentMonthLoansCount = 0;
  let prePostingLoansCount = 0;
  let earliestNextDueOn: string | null = null;
  const currentMonthKey = businessDate.slice(0, 7);

  for (const loan of loans) {
    const p = toPaise(loan.balance.principal);
    const i = toPaise(loan.balance.interest);
    const t = toPaise(loan.balance.total);
    remainingPrincipalPaise += p;
    unpaidInterestPaise += i;
    totalBalancePaise += t;

    const closed = isLoanClosed(loan);
    if (!closed) {
      activeLoansCount++;
    } else {
      closedLoansCount++;
    }

    if (isInstallmentLoan(loan)) {
      const instLedger = allocateLoanInstallments(loan, installments, businessDate);
      const loanUpcomingPaise = instLedger.upcomingInterestEstimatePaise;
      upcomingInterestEstimatePaise += loanUpcomingPaise;

      overdueInstallmentCount += instLedger.overdueCount;
      dueTodayInstallmentCount += instLedger.dueTodayCount;
      overdueAmountPaise += instLedger.overduePaise;

      if (!closed) {
        const nextDue =
          instLedger.nextFutureInstallment?.installment.due_on ||
          instLedger.nextInstallment?.installment.due_on ||
          loan.next_due_on;
        if (nextDue && (!earliestNextDueOn || nextDue < earliestNextDueOn)) {
          earliestNextDueOn = nextDue;
        }
        if (instLedger.currentMonthStatus.hasPostedCharge && instLedger.currentMonthStatus.state === 'paid') {
          paidCurrentMonthLoansCount++;
          currentMonthPaidPaise += instLedger.currentMonthStatus.paidPaise;
        } else if (instLedger.overdueCount === 0 && instLedger.dueTodayCount === 0) {
          prePostingLoansCount++;
          prePostingUpcomingEstimatePaise += loanUpcomingPaise;
        }
      }
    } else {
      const ledger = allocateLoanInterestCharges(loan, charges, payments, businessDate);
      const loanUpcomingPaise = ledger.upcomingInterestEstimatePaise;
      upcomingInterestEstimatePaise += loanUpcomingPaise;
      if (!closed) {
        advanceInterestCreditPaise += ledger.unallocatedInterestPaidPaise;
      }

      if (p > 0 && loan.next_due_on) {
        if (!earliestNextDueOn || loan.next_due_on < earliestNextDueOn) {
          earliestNextDueOn = loan.next_due_on;
        }
      }

      for (const row of ledger.rowsChronological) {
        if (!row.isPaid) unpaidChargeCount++;
        if (row.isOverdue) {
          overdueChargeCount++;
          overdueAmountPaise += row.unpaidPaise;
        }
        if (row.isDueToday) dueTodayChargeCount++;
      }

      if (!closed) {
        if (ledger.currentMonthStatus.hasPostedCharge && ledger.currentMonthStatus.state === 'paid') {
          paidCurrentMonthLoansCount++;
          currentMonthPaidPaise += ledger.currentMonthStatus.paidPaise;
        } else if (ledger.currentMonthStatus.state === 'not_posted') {
          prePostingLoansCount++;
          prePostingUpcomingEstimatePaise += loanUpcomingPaise;
        }
      }
    }
  }

  const overdueCount = overdueChargeCount + overdueInstallmentCount;
  const dueTodayCount = dueTodayChargeCount + dueTodayInstallmentCount;

  let statusKind: HomeMonthlyStatusKind;
  if (overdueCount > 0) {
    statusKind = 'overdue';
  } else if (dueTodayCount > 0) {
    statusKind = 'due_today';
  } else if (unpaidInterestPaise > 0) {
    statusKind = 'unpaid';
  } else if (activeLoansCount === 0) {
    statusKind = 'settled';
  } else if (paidCurrentMonthLoansCount > 0 && prePostingLoansCount > 0) {
    statusKind = 'cleared_mixed';
  } else if (paidCurrentMonthLoansCount > 0) {
    statusKind = 'cleared_paid';
  } else {
    statusKind = 'cleared_upcoming';
  }

  return {
    remainingPrincipal: fromPaise(remainingPrincipalPaise),
    unpaidInterest: fromPaise(unpaidInterestPaise),
    totalBalance: fromPaise(totalBalancePaise),
    upcomingInterestEstimate: fromPaise(upcomingInterestEstimatePaise),
    advanceInterestCredit: fromPaise(advanceInterestCreditPaise),
    prePostingUpcomingEstimate: fromPaise(prePostingUpcomingEstimatePaise),
    currentMonthPaidAmount: fromPaise(currentMonthPaidPaise),
    activeLoansCount,
    closedLoansCount,
    totalLoansCount: loans.length,
    unpaidChargeCount,
    overdueChargeCount,
    dueTodayChargeCount,
    overdueInstallmentCount,
    dueTodayInstallmentCount,
    overdueCount,
    dueTodayCount,
    overdueAmount: fromPaise(overdueAmountPaise),
    paidCurrentMonthLoansCount,
    prePostingLoansCount,
    currentMonthKey,
    earliestNextDueOn,
    statusKind
  };
}

export function partitionAndSortBorrowerLoans(
  loans: Loan[],
  charges: InterestCharge[],
  payments: Payment[],
  businessDate: string,
  installments: LoanInstallment[] = []
): {
  activeLoans: Loan[];
  closedLoans: Loan[];
  sortedAllLoans: Loan[];
} {
  const priorityScore = (loan: Loan): number => {
    if (isInstallmentLoan(loan)) {
      const ledger = allocateLoanInstallments(loan, installments, businessDate);
      if (ledger.overdueCount > 0) return 0;
      if (ledger.dueTodayCount > 0) return 1;
      if (toPaise(loan.balance.interest) > 0) return 2;
      return 3;
    }
    const ledger = allocateLoanInterestCharges(loan, charges, payments, businessDate);
    if (ledger.rowsChronological.some(r => r.isOverdue)) return 0;
    if (ledger.rowsChronological.some(r => r.isDueToday)) return 1;
    if (ledger.totalUnpaidPaise > 0 || toPaise(loan.balance.interest) > 0) return 2;
    return 3;
  };

  const activeLoans = loans
    .filter(l => !isLoanClosed(l))
    .slice()
    .sort((a, b) => {
      const pa = priorityScore(a);
      const pb = priorityScore(b);
      if (pa !== pb) return pa - pb;
      if (a.next_due_on !== b.next_due_on) {
        return a.next_due_on.localeCompare(b.next_due_on);
      }
      if (a.disbursed_on !== b.disbursed_on) {
        return b.disbursed_on.localeCompare(a.disbursed_on);
      }
      return a.id.localeCompare(b.id);
    });

  const closedLoans = loans
    .filter(l => isLoanClosed(l))
    .slice()
    .sort(
      (a, b) =>
        b.disbursed_on.localeCompare(a.disbursed_on) || a.id.localeCompare(b.id)
    );

  return {
    activeLoans,
    closedLoans,
    sortedAllLoans: [...activeLoans, ...closedLoans]
  };
}

export function getLoanPayments(loanId: string, payments: Payment[]): Payment[] {
  return payments
    .filter(p => p.loan_id === loanId)
    .slice()
    .sort((a, b) => b.paid_on.localeCompare(a.paid_on) || b.created_at.localeCompare(a.created_at));
}

/**
 * Matches an installment row against persisted installment allocations and returns
 * every distinct same-loan payment receipt that contributed to it in chronological
 * payment order.
 */
export function getInstallmentReceipts(
  loanId: string,
  installmentId: string,
  allocations: InstallmentAllocation[],
  loanPayments: Payment[]
): Payment[] {
  const paymentById = new Map<string, Payment>();
  for (const p of loanPayments) {
    if (p.loan_id === loanId && !paymentById.has(p.id)) {
      paymentById.set(p.id, p);
    }
  }
  const matched = new Map<string, Payment>();
  for (const alloc of allocations) {
    if (alloc.loan_id !== loanId || alloc.installment_id !== installmentId) continue;
    if (toPaise(alloc.interest_paid) + toPaise(alloc.principal_paid) <= 0) continue;
    const payment = paymentById.get(alloc.payment_id);
    if (payment && !matched.has(payment.id)) {
      matched.set(payment.id, payment);
    }
  }
  return Array.from(matched.values()).sort(
    (a, b) =>
      a.paid_on.localeCompare(b.paid_on) ||
      a.created_at.localeCompare(b.created_at) ||
      a.id.localeCompare(b.id)
  );
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatInr(value: number | string): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2
  }).format(Number(value || 0));
}

function formatDisplayDate(value: string): string {
  if (!value) return '—';
  const d = new Date(value.length === 10 ? value + 'T12:00:00' : value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  });
}

export function formatReceiptFilename(payment: Pick<Payment, 'id' | 'paid_on'>): string {
  const shortId = (payment.id || 'receipt').slice(0, 8).toLowerCase().replace(/[^a-z0-9-]/g, '');
  const cleanDate = (payment.paid_on || 'date').replace(/[^0-9-]/g, '');
  return `velmurugan-receipt-${shortId}-${cleanDate}.html`;
}

export function buildReceiptHtml(
  payment: Payment,
  loan?: Loan,
  client?: Client,
  allocations: InstallmentAllocation[] = []
): string {
  const receiptCode = payment.id.slice(0, 8).toUpperCase();
  const loanCode = payment.loan_id.slice(0, 8).toUpperCase();
  const termsCode = loan?.terms_code || 'monthly_remaining_v1';
  const paymentAllocs = allocations
    .filter(a => a.payment_id === payment.id)
    .slice()
    .sort((a, b) => a.installment_number - b.installment_number);

  const allocSection = paymentAllocs.length
    ? `<section style="margin:0 0 18px;">
      <p style="font-size:12px;font-weight:700;color:#475569;text-transform:uppercase;letter-spacing:.06em;margin:0 0 8px;">Installment Allocation</p>
      <table style="width:100%;border-collapse:collapse;font-size:13px;">
        <thead>
          <tr style="border-bottom:1px solid #cbd5e1;color:#64748b;text-align:left;">
            <th style="padding:6px 4px;">Installment</th>
            <th style="padding:6px 4px;text-align:right;">Interest</th>
            <th style="padding:6px 4px;text-align:right;">Capital</th>
          </tr>
        </thead>
        <tbody>
          ${paymentAllocs
            .map(
              a => `<tr style="border-bottom:1px solid #f1f5f9;">
            <td style="padding:6px 4px;font-weight:600;">#${escapeHtml(String(a.installment_number))}</td>
            <td style="padding:6px 4px;text-align:right;">${escapeHtml(formatInr(a.interest_paid))}</td>
            <td style="padding:6px 4px;text-align:right;">${escapeHtml(formatInr(a.principal_paid))}</td>
          </tr>`
            )
            .join('')}
        </tbody>
      </table>
    </section>`
    : '';

  const policyFoot =
    termsCode === 'installment_reducing_v1' ||
    termsCode === 'installment_flat_v1' ||
    termsCode === 'installment_flat_v2'
      ? `Recorded under ${termsCode} (installments allocated chronologically, interest cleared prior to principal per installment). Coimbatore · Clear accounts.`
      : `Recorded under ${termsCode} (unpaid posted interest cleared prior to capital, or custom Interest & Capital allocation). Coimbatore · Clear accounts.`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Payment Receipt #${escapeHtml(receiptCode)} — Velmurugan Capital</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f8fafc; color: #0f172a; margin: 0; padding: 32px 16px; }
    .card { max-width: 560px; margin: 0 auto; background: #ffffff; border: 1px solid #cbd5e1; border-radius: 12px; padding: 28px; box-shadow: 0 4px 16px rgba(15, 23, 42, 0.06); }
    .brand-row { display: flex; align-items: center; gap: 10px; margin: 0 0 12px; }
    .brand-badge { display: inline-grid; place-items: center; width: 32px; height: 32px; border-radius: 8px; background: #050a12; border: 1px solid rgba(21, 88, 201, 0.35); flex-shrink: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .eyebrow { font-size: 11px; letter-spacing: 0.12em; text-transform: uppercase; color: #0284c7; font-weight: 700; margin: 0; }
    h1 { margin: 0 0 4px; font-size: 28px; font-variant-numeric: tabular-nums; }
    .sub { margin: 0 0 22px; color: #475569; font-size: 14px; }
    dl { display: grid; grid-template-columns: 160px 1fr; gap: 10px 16px; border-top: 1px solid #e2e8f0; border-bottom: 1px solid #e2e8f0; padding: 18px 0; margin: 0 0 18px; font-size: 14px; }
    dt { color: #64748b; font-weight: 500; }
    dd { margin: 0; font-weight: 600; word-break: break-word; font-variant-numeric: tabular-nums; }
    .foot { font-size: 12px; color: #64748b; line-height: 1.5; margin: 0; }
    @media print { body { background: #ffffff; padding: 0; } .card { border: none; box-shadow: none; } }
  </style>
</head>
<body>
  <main class="card">
    <div class="brand-row">
      <span class="brand-badge" aria-hidden="true">
        <svg width="20" height="14" viewBox="114 40 93 67" fill="none" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <linearGradient id="vcRecL" x1="122" y1="43" x2="158" y2="104" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stop-color="#115ED2" /><stop offset="54%" stop-color="#0B8CD0" /><stop offset="100%" stop-color="#0E928A" />
            </linearGradient>
            <linearGradient id="vcRecF" x1="141" y1="84" x2="158" y2="104" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stop-color="#064E54" /><stop offset="60%" stop-color="#0B7D72" /><stop offset="100%" stop-color="#12A686" />
            </linearGradient>
            <linearGradient id="vcRecR" x1="156" y1="104" x2="198" y2="43" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stop-color="#32D298" /><stop offset="32%" stop-color="#4DD882" /><stop offset="68%" stop-color="#86E35E" /><stop offset="100%" stop-color="#B8ED3E" />
            </linearGradient>
          </defs>
          <path d="M 117 43 H 137 L 160 95 L 167 104 H 152 C 147 104 143.5 101 141.5 96 L 117 43 Z" fill="url(#vcRecL)" />
          <path d="M 152 104 C 156 102.5 158.5 99.5 160.5 95 L 184 43 H 204 L 177.5 96 C 175 101.5 171 104 166 104 H 152 Z" fill="url(#vcRecR)" />
          <path d="M 149 78 L 160 95 L 166 104 H 155 C 151.5 101.5 149.5 97 148 91 L 149 78 Z" fill="url(#vcRecF)" opacity="0.48" />
        </svg>
      </span>
      <p class="eyebrow">VELMURUGAN CAPITAL · PAYMENT RECEIPT</p>
    </div>
    <h1>${escapeHtml(formatInr(payment.amount))}</h1>
    <p class="sub">Received on ${escapeHtml(formatDisplayDate(payment.paid_on))}</p>
    <dl>
      <dt>Receipt ID</dt><dd>${escapeHtml(payment.id)}</dd>
      <dt>Client</dt><dd>${escapeHtml(client?.name || 'Borrower')}</dd>
      <dt>Customer ID</dt><dd>${escapeHtml(client?.customer_code || '—')}</dd>
      <dt>Loan Reference</dt><dd>#${escapeHtml(loanCode)} (${escapeHtml(payment.loan_id)})</dd>
      <dt>Terms</dt><dd>${escapeHtml(termsCode)}</dd>
      <dt>Interest Paid</dt><dd>${escapeHtml(formatInr(payment.interest_paid))}</dd>
      <dt>Capital Paid</dt><dd>${escapeHtml(formatInr(payment.principal_paid))}</dd>
      <dt>Method</dt><dd>${escapeHtml(payment.method.toUpperCase())}</dd>
      <dt>Reference</dt><dd>${escapeHtml(payment.reference || '—')}</dd>
    </dl>
    ${allocSection}
    <p class="foot">${escapeHtml(policyFoot)}</p>
  </main>
</body>
</html>
`;
}

export type ClientLoanBoxItem = {
  loan: Loan;
  kind: 'monthly' | 'installment';
  kindLabel: string;
  rateLabel: string;
  statusLabel: string;
  settled: boolean;
  hasAttention: boolean;
  outstandingPaise: number;
  originalPaise: number;
};

export type ClientLoanBoxSummary = {
  client: Client;
  items: ClientLoanBoxItem[];
  monthlyCount: number;
  installmentCount: number;
  activeCount: number;
  settledCount: number;
  attentionCount: number;
  totalOutstandingPaise: number;
  totalCapitalRemainingPaise: number;
  totalInterestDuePaise: number;
  totalBorrowedPaise: number;
};

/**
 * Groups all loans by client into square-card summaries listing both monthly-interest
 * and installment loans with exact paise totals and priority ordering.
 */
export function summarizeClientLoanBoxes(
  clients: Client[],
  loans: Loan[],
  installments: LoanInstallment[],
  businessDateValue: string
): ClientLoanBoxSummary[] {
  const byClient = new Map<string, Loan[]>();
  for (const loan of loans) {
    const list = byClient.get(loan.client_id);
    if (list) list.push(loan);
    else byClient.set(loan.client_id, [loan]);
  }

  const summaries: ClientLoanBoxSummary[] = clients.map(client => {
    const clientLoans = byClient.get(client.id) || [];
    let monthlyCount = 0;
    let installmentCount = 0;
    let activeCount = 0;
    let settledCount = 0;
    let attentionCount = 0;
    let totalOutstandingPaise = 0;
    let totalCapitalRemainingPaise = 0;
    let totalInterestDuePaise = 0;
    let totalBorrowedPaise = 0;

    const items: ClientLoanBoxItem[] = clientLoans.map(loan => {
      const installmentMode = isInstallmentLoan(loan);
      const monthlyRateFlatMode = isMonthlyRateFlatInstallmentLoan(loan);
      const flatMode = isFlatInstallmentLoan(loan);
      const legacyFlatMode = isLegacyFlatTotalLoan(loan);
      const semimonthlyMode = isSemimonthlyInstallmentLoan(loan);
      const instLedger = installmentMode
        ? allocateLoanInstallments(loan, installments, businessDateValue)
        : null;
      const totalCount =
        instLedger?.rows.length ||
        getExpectedInstallmentCount(loan) ||
        Number(loan.installment_months || 0);

      const settled = isLoanClosed(loan);
      const interestDuePaise = Math.max(0, toPaise(loan.balance.interest));
      const capitalRemPaise = Math.max(0, toPaise(loan.balance.principal));
      const outstandingPaise = Math.max(0, toPaise(loan.balance.total));
      const originalPaise = Math.max(0, toPaise(loan.original_principal));

      const hasAttention =
        !settled &&
        (installmentMode
          ? Boolean(
              instLedger &&
                (instLedger.overdueCount > 0 ||
                  instLedger.dueTodayCount > 0 ||
                  interestDuePaise > 0)
            )
          : interestDuePaise > 0);

      if (installmentMode) installmentCount++;
      else monthlyCount++;
      if (settled) settledCount++;
      else activeCount++;
      if (hasAttention) attentionCount++;

      totalOutstandingPaise += outstandingPaise;
      totalCapitalRemainingPaise += capitalRemPaise;
      totalInterestDuePaise += interestDuePaise;
      totalBorrowedPaise += originalPaise;

      const kindLabel = installmentMode
        ? monthlyRateFlatMode
          ? `Installment · ${totalCount}x ${semimonthlyMode ? '15-day' : 'monthly'}`
          : flatMode
          ? `Installment · ${totalCount}x flat`
          : `Installment · ${totalCount}x EMI`
        : 'Monthly interest';

      const rateLabel = monthlyRateFlatMode
        ? `${loan.monthly_rate}%/mo (${getInstallmentTotalRatePercent(loan)}% total)`
        : legacyFlatMode
        ? `${loan.monthly_rate}% total`
        : `${loan.monthly_rate}%/mo`;

      const statusLabel = settled
        ? 'Settled'
        : instLedger && instLedger.overdueCount > 0
        ? `${instLedger.overdueCount} overdue`
        : instLedger && instLedger.dueTodayCount > 0
        ? `${instLedger.dueTodayCount} due today`
        : interestDuePaise > 0 && !installmentMode
        ? 'Interest unpaid'
        : instLedger
        ? `${instLedger.remainingCount}/${totalCount} left`
        : 'Active';

      return {
        loan,
        kind: installmentMode ? 'installment' : 'monthly',
        kindLabel,
        rateLabel,
        statusLabel,
        settled,
        hasAttention,
        outstandingPaise,
        originalPaise
      };
    });

    items.sort((a, b) => {
      if (a.settled !== b.settled) return a.settled ? 1 : -1;
      if (a.hasAttention !== b.hasAttention) return a.hasAttention ? -1 : 1;
      if (a.kind !== b.kind) return a.kind === 'monthly' ? -1 : 1;
      return b.loan.disbursed_on.localeCompare(a.loan.disbursed_on);
    });

    return {
      client,
      items,
      monthlyCount,
      installmentCount,
      activeCount,
      settledCount,
      attentionCount,
      totalOutstandingPaise,
      totalCapitalRemainingPaise,
      totalInterestDuePaise,
      totalBorrowedPaise
    };
  });

  summaries.sort((a, b) => {
    if ((a.attentionCount > 0) !== (b.attentionCount > 0)) {
      return a.attentionCount > 0 ? -1 : 1;
    }
    if ((a.activeCount > 0) !== (b.activeCount > 0)) {
      return a.activeCount > 0 ? -1 : 1;
    }
    if (a.totalOutstandingPaise !== b.totalOutstandingPaise) {
      return b.totalOutstandingPaise - a.totalOutstandingPaise;
    }
    if ((a.items.length > 0) !== (b.items.length > 0)) {
      return a.items.length > 0 ? -1 : 1;
    }
    return a.client.name.localeCompare(b.client.name);
  });

  return summaries;
}

export type DailyClientCollectionBreakdown = {
  clientId: string;
  clientName: string;
  paymentCount: number;
  totalAmountPaise: number;
  principalPaidPaise: number;
  interestPaidPaise: number;
};

export type DailyCollectionSummary = {
  paidOn: string;
  paymentCount: number;
  totalAmountPaise: number;
  principalPaidPaise: number;
  interestPaidPaise: number;
  clientNames: string[];
  clientBreakdowns: DailyClientCollectionBreakdown[];
  payments: Payment[];
};

/**
 * Groups payment receipts by collection date (`paid_on`, newest first)
 * with exact integer-paise sums for total, principal, and interest collected on each date,
 * plus a per-client breakdown for that date.
 */
export function summarizeDailyCollections(
  payments: Payment[],
  loans: Loan[] = [],
  clients: Client[] = []
): DailyCollectionSummary[] {
  const clientById = new Map(clients.map(c => [c.id, c.name]));
  const loanById = new Map(loans.map(l => [l.id, l]));

  const byDate = new Map<
    string,
    {
      totalAmountPaise: number;
      principalPaidPaise: number;
      interestPaidPaise: number;
      clientSet: Set<string>;
      clientBuckets: Map<string, DailyClientCollectionBreakdown>;
      payments: Payment[];
    }
  >();

  for (const payment of payments) {
    const dayKey = payment.paid_on || '';
    let bucket = byDate.get(dayKey);
    if (!bucket) {
      bucket = {
        totalAmountPaise: 0,
        principalPaidPaise: 0,
        interestPaidPaise: 0,
        clientSet: new Set<string>(),
        clientBuckets: new Map<string, DailyClientCollectionBreakdown>(),
        payments: []
      };
      byDate.set(dayKey, bucket);
    }
    const amountPaise = Math.max(0, toPaise(payment.amount));
    const principalPaise = Math.max(0, toPaise(payment.principal_paid));
    const interestPaise = Math.max(0, toPaise(payment.interest_paid));

    bucket.totalAmountPaise += amountPaise;
    bucket.principalPaidPaise += principalPaise;
    bucket.interestPaidPaise += interestPaise;

    const loanRecord = loanById.get(payment.loan_id);
    const clientId = loanRecord?.client_id || '';
    const knownClientName = clientId ? clientById.get(clientId) || '' : '';
    if (knownClientName) bucket.clientSet.add(knownClientName);

    const clientBucketKey = clientId || '__unknown__';
    let clientBucket = bucket.clientBuckets.get(clientBucketKey);
    if (!clientBucket) {
      clientBucket = {
        clientId,
        clientName: knownClientName || 'Recorded client',
        paymentCount: 0,
        totalAmountPaise: 0,
        principalPaidPaise: 0,
        interestPaidPaise: 0
      };
      bucket.clientBuckets.set(clientBucketKey, clientBucket);
    }
    clientBucket.paymentCount += 1;
    clientBucket.totalAmountPaise += amountPaise;
    clientBucket.principalPaidPaise += principalPaise;
    clientBucket.interestPaidPaise += interestPaise;

    bucket.payments.push(payment);
  }

  return Array.from(byDate.entries())
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([paidOn, bucket]) => ({
      paidOn,
      paymentCount: bucket.payments.length,
      totalAmountPaise: bucket.totalAmountPaise,
      principalPaidPaise: bucket.principalPaidPaise,
      interestPaidPaise: bucket.interestPaidPaise,
      clientNames: Array.from(bucket.clientSet).sort((a, b) => a.localeCompare(b)),
      clientBreakdowns: Array.from(bucket.clientBuckets.values()).sort((a, b) => {
        if (b.totalAmountPaise !== a.totalAmountPaise) {
          return b.totalAmountPaise - a.totalAmountPaise;
        }
        return a.clientName.localeCompare(b.clientName);
      }),
      payments: [...bucket.payments].sort((a, b) => {
        const createdCmp = (b.created_at || '').localeCompare(a.created_at || '');
        return createdCmp !== 0 ? createdCmp : b.id.localeCompare(a.id);
      })
    }));
}

/**
 * Summarizes all scheduled dues, paid counts, remaining counts, current due target,
 * and live draft application across either an installment schedule or monthly simple
 * interest ledger for inspection inside the Get money modal.
 */
export function summarizePaymentLoanDueSchedule(
  loan: Loan,
  charges: InterestCharge[],
  installments: LoanInstallment[],
  payments: Payment[],
  draftAmountRupees: number | string,
  interestDraftPaise: number,
  businessDate: string
): PaymentLoanDueScheduleSummary {
  if (isInstallmentLoan(loan)) {
    const instLedger = allocateLoanInstallments(loan, installments, businessDate);
    const preview = previewInstallmentPaymentAllocation(
      instLedger.rows.map(r => r.installment),
      draftAmountRupees
    );
    const allocMap = new Map<number, number>(
      preview.allocations.map(a => [a.installmentNumber, a.totalPaise])
    );
    const targetNumber = instLedger.nextInstallment?.installment.installment_number ?? null;
    let cumulativeRemainingPaise = 0;

    const rows: PaymentScheduleBreakdownRow[] = instLedger.rows.map(r => {
      if (!r.isPaid) {
        cumulativeRemainingPaise += r.unpaidTotalPaise;
      }
      return {
        key: r.installment.id,
        numberLabel: `#${r.installment.installment_number}`,
        dueOn: r.installment.due_on,
        principalPaise: r.principalDuePaise,
        interestPaise: r.interestDuePaise,
        totalDuePaise: r.totalDuePaise,
        paidPaise: r.totalPaidPaise,
        remainingPaise: r.unpaidTotalPaise,
        cumulativeRemainingPaise: r.isPaid ? 0 : cumulativeRemainingPaise,
        status: r.status,
        statusLabel: r.statusLabel,
        isPaid: r.isPaid,
        isCurrentTarget:
          targetNumber !== null && r.installment.installment_number === targetNumber,
        draftAppliedPaise: allocMap.get(r.installment.installment_number) || 0
      };
    });

    return {
      kind: 'installment',
      scheduledCount: instLedger.rows.length,
      paidCount: instLedger.paidCount,
      remainingCount: instLedger.remainingCount,
      currentTargetLabel: targetNumber !== null ? `#${targetNumber}` : '',
      currentTargetDueOn: instLedger.nextInstallment?.installment.due_on || null,
      currentTargetRemainingPaise: instLedger.nextInstallment?.unpaidTotalPaise || 0,
      advanceDraftPaise: 0,
      rows
    };
  }

  const interestLedger = allocateLoanInterestCharges(loan, charges, payments, businessDate);
  let remainingInterestDraft = Math.max(0, Math.round(interestDraftPaise || 0));
  let cumulativeRemainingPaise = 0;
  let paidCount = 0;
  const firstUnpaidTarget = interestLedger.rowsChronological.find(r => !r.isPaid) || null;

  const rows: PaymentScheduleBreakdownRow[] = interestLedger.rowsChronological.map((r, idx) => {
    if (r.isPaid) {
      paidCount++;
    }
    if (!r.isPaid) {
      cumulativeRemainingPaise += r.unpaidPaise;
    }
    const applied = r.unpaidPaise > 0 ? Math.min(remainingInterestDraft, r.unpaidPaise) : 0;
    remainingInterestDraft -= applied;

    return {
      key: r.charge.id,
      numberLabel: `#${idx + 1}`,
      dueOn: r.charge.due_on,
      principalPaise: Math.max(0, toPaise(r.charge.principal_basis)),
      interestPaise: r.amountPaise,
      totalDuePaise: r.amountPaise,
      paidPaise: r.paidPaise,
      remainingPaise: r.unpaidPaise,
      cumulativeRemainingPaise: r.isPaid ? 0 : cumulativeRemainingPaise,
      status: r.status,
      statusLabel: r.statusLabel,
      isPaid: r.isPaid,
      isCurrentTarget: firstUnpaidTarget?.charge.id === r.charge.id,
      draftAppliedPaise: applied
    };
  });

  const remainingPrincipalPaise = Math.max(0, toPaise(loan.balance.principal));
  const upcomingEstPaise =
    remainingPrincipalPaise > 0 ? estimateMonthlyInterestPaise(loan) : 0;
  const upcomingNextDueOn =
    remainingPrincipalPaise > 0 && loan.next_due_on ? loan.next_due_on : null;

  if (
    upcomingNextDueOn &&
    upcomingEstPaise > 0 &&
    !rows.some(r => r.dueOn === upcomingNextDueOn)
  ) {
    const advanceCreditedPaise = Math.max(0, toPaise(loan.balance.advance_interest || 0));
    const netUpcomingPaise = Math.max(0, upcomingEstPaise - advanceCreditedPaise);
    const appliedToNext = Math.min(remainingInterestDraft, netUpcomingPaise);
    remainingInterestDraft -= appliedToNext;
    rows.push({
      key: `upcoming-${loan.id}-${upcomingNextDueOn}`,
      numberLabel: 'Next',
      dueOn: upcomingNextDueOn,
      principalPaise: remainingPrincipalPaise,
      interestPaise: upcomingEstPaise,
      totalDuePaise: upcomingEstPaise,
      paidPaise: Math.min(upcomingEstPaise, advanceCreditedPaise),
      remainingPaise: netUpcomingPaise,
      cumulativeRemainingPaise: cumulativeRemainingPaise + netUpcomingPaise,
      status: 'unpaid',
      statusLabel: 'Upcoming (est.)',
      isPaid: false,
      isCurrentTarget: !firstUnpaidTarget,
      isUpcomingForecast: true,
      draftAppliedPaise: appliedToNext
    });
  }

  return {
    kind: 'monthly',
    scheduledCount: interestLedger.rowsChronological.length,
    paidCount,
    remainingCount: interestLedger.rowsChronological.length - paidCount,
    currentTargetLabel: firstUnpaidTarget
      ? `#${interestLedger.rowsChronological.indexOf(firstUnpaidTarget) + 1}`
      : upcomingNextDueOn
      ? 'Next'
      : '',
    currentTargetDueOn: firstUnpaidTarget
      ? firstUnpaidTarget.charge.due_on
      : upcomingNextDueOn,
    currentTargetRemainingPaise: firstUnpaidTarget
      ? firstUnpaidTarget.unpaidPaise
      : Math.max(
          0,
          upcomingEstPaise - Math.max(0, toPaise(loan.balance.advance_interest || 0))
        ),
    advanceDraftPaise: remainingInterestDraft,
    rows
  };
}

/**
 * Formats an integer as an English ordinal (1st, 2nd, 3rd, 4th, 11th...).
 */
export function formatOrdinal(n: number): string {
  const num = Math.trunc(Math.abs(n));
  const mod100 = num % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${num}th`;
  switch (num % 10) {
    case 1:
      return `${num}st`;
    case 2:
      return `${num}nd`;
    case 3:
      return `${num}rd`;
    default:
      return `${num}th`;
  }
}

/**
 * Formats YYYY-MM-DD as "3rd Jan, 2027" for borrower schedule cards.
 */
export function formatOrdinalDate(ymd: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd || '—';
  const [y, m, d] = ymd.split('-').map(Number);
  const parsed = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  if (Number.isNaN(parsed.getTime())) return ymd;
  const month = parsed.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    month: 'short'
  });
  return `${formatOrdinal(d)} ${month}, ${y}`;
}

/**
 * Computes a relative day badge ("In 25 days", "Due today", "3 days ago") between two YYYY-MM-DD strings.
 */
export function formatDueDeltaLabel(dueYmd: string, businessDateYmd: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueYmd) || !/^\d{4}-\d{2}-\d{2}$/.test(businessDateYmd)) {
    return '';
  }
  const toUtcDay = (s: string) => {
    const [y, m, d] = s.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  const diffDays = Math.round((toUtcDay(dueYmd) - toUtcDay(businessDateYmd)) / 86_400_000);
  if (diffDays === 0) return 'Due today';
  if (diffDays === 1) return 'In 1 day';
  if (diffDays > 1) return `In ${diffDays} days`;
  const ago = Math.abs(diffDays);
  return ago === 1 ? '1 day ago' : `${ago} days ago`;
}
