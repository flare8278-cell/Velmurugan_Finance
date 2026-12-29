import {
  allocateLoanInstallments,
  allocateLoanInterestCharges,
  estimateMonthlyInterestPaise,
  fromPaise,
  isInstallmentLoan,
  isLoanClosed,
  toPaise
} from './borrowerLedger.ts';
import type {InterestCharge, Loan, LoanInstallment, Payment} from './types.ts';

export type ClientHomeBreakdown = {
  total: number;
  monthlyInterest: number;
  installment: number;
};

export type ClientHomeDueState = 'due' | 'paid_up' | 'none_scheduled' | 'unavailable';

export type ClientHomeSummary = {
  /** total and installment are null when a missing schedule makes the balance unknown. */
  outstanding: {total: number | null; monthlyInterest: number; installment: number | null};
  dueThisMonth: ClientHomeBreakdown & {
    state: ClientHomeDueState;
    /** Earliest due date in the current month that still has an unpaid amount. */
    nextDueOn: string | null;
    /** Unpaid amount due before this month; null when a missing schedule makes it unknown. */
    pastUnpaid: number | null;
  };
  activeLoansCount: number;
  closedLoansCount: number;
};

/**
 * Groups the existing ledger results by loan type for the three Client Home cards.
 * Balances match the per-loan totals on the Loans page. "Due this month" covers only
 * due dates inside the business date's calendar month; unpaid amounts from earlier
 * months are reported separately as pastUnpaid and stay in the outstanding total.
 */
export function summarizeClientHome(
  loans: Loan[],
  charges: InterestCharge[],
  payments: Payment[],
  businessDate: string,
  installments: LoanInstallment[] = []
): ClientHomeSummary {
  const monthKey = businessDate.slice(0, 7);
  const isThisMonth = (dueOn: string | null | undefined) => dueOn?.slice(0, 7) === monthKey;

  const outstandingPaise = {monthly: 0, installment: 0};
  const duePaise = {monthly: 0, installment: 0};
  let activeLoansCount = 0;
  let hasScheduledDue = false;
  let isScheduleMissing = false;
  let isBalanceUnknown = false;
  let nextDueOn: string | null = null;
  let pastUnpaidPaise = 0;

  const addDue = (type: 'monthly' | 'installment', dueOn: string, unpaidPaise: number) => {
    hasScheduledDue = true;
    if (unpaidPaise <= 0) return;
    duePaise[type] += unpaidPaise;
    if (!nextDueOn || dueOn < nextDueOn) nextDueOn = dueOn;
  };

  for (const loan of loans) {
    const closed = isLoanClosed(loan);
    if (!closed) activeLoansCount++;

    if (isInstallmentLoan(loan)) {
      const ledger = allocateLoanInstallments(loan, installments, businessDate);
      if (!closed) {
        outstandingPaise.installment += ledger.maxPaymentPaise || toPaise(loan.balance.total);
      }
      if (ledger.rows.length === 0) {
        isScheduleMissing = true;
        // The server sums installment balances from the schedule rows, so with no rows it
        // reports zero. That zero means "unknown", not "settled".
        if (closed) isBalanceUnknown = true;
      }
      pastUnpaidPaise += ledger.currentMonthStatus.priorUnpaidPaise;
      for (const row of ledger.rows) {
        if (isThisMonth(row.installment.due_on)) {
          addDue('installment', row.installment.due_on, row.unpaidTotalPaise);
        }
      }
      continue;
    }

    const ledger = allocateLoanInterestCharges(loan, charges, payments, businessDate);
    if (!closed) outstandingPaise.monthly += toPaise(loan.balance.total);
    pastUnpaidPaise += ledger.currentMonthStatus.priorUnpaidPaise;
    for (const row of ledger.rowsChronological) {
      if (isThisMonth(row.charge.due_on)) {
        addDue('monthly', row.charge.due_on, row.unpaidPaise);
      }
    }
    // A charge is only posted on its due date, so later this month use the ledger's own
    // estimate (remaining principal x rate, less any interest already paid in advance).
    const isPosted = ledger.rowsChronological.some(r => r.charge.due_on === loan.next_due_on);
    if (
      !closed &&
      !isPosted &&
      isThisMonth(loan.next_due_on) &&
      estimateMonthlyInterestPaise(loan) > 0
    ) {
      addDue('monthly', loan.next_due_on, ledger.upcomingInterestEstimatePaise);
    }
  }

  const totalDuePaise = duePaise.monthly + duePaise.installment;
  let state: ClientHomeDueState;
  if (isScheduleMissing) state = 'unavailable';
  else if (totalDuePaise > 0) state = 'due';
  else if (hasScheduledDue) state = 'paid_up';
  else state = 'none_scheduled';

  return {
    outstanding: {
      total: isBalanceUnknown
        ? null
        : fromPaise(outstandingPaise.monthly + outstandingPaise.installment),
      monthlyInterest: fromPaise(outstandingPaise.monthly),
      installment: isBalanceUnknown ? null : fromPaise(outstandingPaise.installment)
    },
    dueThisMonth: {
      total: fromPaise(totalDuePaise),
      monthlyInterest: fromPaise(duePaise.monthly),
      installment: fromPaise(duePaise.installment),
      state,
      nextDueOn,
      pastUnpaid: isScheduleMissing ? null : fromPaise(pastUnpaidPaise)
    },
    activeLoansCount,
    closedLoansCount: loans.length - activeLoansCount
  };
}
