import type {Client, Loan} from './types.ts';
import {toPaise} from './borrowerLedger.ts';

/**
 * Returns whether a loan still has a positive collectible balance.
 */
export function isLoanPayable(loan: Loan): boolean {
  return Number(loan.balance.max_payment ?? loan.balance.total) > 0;
}

/**
 * Filters payable loans, restricting to a single client when `clientId` is set.
 */
export function getPaymentSelectableLoans(loans: Loan[], clientId = ''): Loan[] {
  return loans.filter(l => isLoanPayable(l) && (!clientId || l.client_id === clientId));
}

/**
 * Returns clients who have at least one payable loan, plus `selectedClientId`
 * if explicitly preselected so an open client context remains visible.
 */
export function getPaymentClientOptions(
  clients: Client[],
  loans: Loan[],
  selectedClientId = ''
): Client[] {
  const payableClientIds = new Set(
    loans.filter(isLoanPayable).map(l => l.client_id)
  );
  return clients.filter(c => payableClientIds.has(c.id) || c.id === selectedClientId);
}

/**
 * Resolves the initial client scope and selected loan when opening the
 * Get money modal. Never falls back to another client's loan when scoped
 * to a specific client.
 */
export function resolveInitialPaymentSelection(
  loans: Loan[],
  clientId = '',
  loanId = ''
): {clientId: string; loanId: string} {
  const requestedLoan = loanId ? loans.find(l => l.id === loanId) : undefined;
  const resolvedClientId =
    clientId || (requestedLoan ? requestedLoan.client_id : '');
  const selectableLoans = getPaymentSelectableLoans(loans, resolvedClientId);
  const resolvedLoanId =
    loanId && selectableLoans.some(l => l.id === loanId)
      ? loanId
      : selectableLoans[0]?.id || '';

  return {
    clientId: resolvedClientId,
    loanId: resolvedLoanId
  };
}

export type MonthlySplitPaymentPreview = {
  interestPaise: number;
  principalPaise: number;
  totalPaise: number;
  availableInterestPaise: number;
  availablePrincipalPaise: number;
  newRemainingPrincipalPaise: number;
  remainingPostedInterestPaise: number;
  advanceInterestPaise: number;
  capitalExceedsRemaining: boolean;
  hasPositiveAmount: boolean;
  validationError: string;
};

const VALID_NON_NEG_RUPEES = /^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/;

/**
 * Computes exact integer-paise breakdown and validation for a manual two-box
 * (Interest + Capital) payment on a `monthly_remaining_v1` loan.
 */
export function previewMonthlySplitPayment(
  loan: Pick<Loan, 'balance'> | undefined,
  interestAmount: number | string,
  capitalAmount: number | string
): MonthlySplitPaymentPreview {
  const rawInterest = String(interestAmount ?? '').trim();
  const rawCapital = String(capitalAmount ?? '').trim();

  const interestFormatOk = rawInterest === '' || VALID_NON_NEG_RUPEES.test(rawInterest);
  const capitalFormatOk = rawCapital === '' || VALID_NON_NEG_RUPEES.test(rawCapital);

  const interestPaise =
    interestFormatOk && rawInterest !== '' ? Math.max(0, toPaise(rawInterest)) : 0;
  const principalPaise =
    capitalFormatOk && rawCapital !== '' ? Math.max(0, toPaise(rawCapital)) : 0;
  const totalPaise = interestPaise + principalPaise;

  const availableInterestPaise = Math.max(0, toPaise(loan?.balance.interest || 0));
  const availablePrincipalPaise = Math.max(0, toPaise(loan?.balance.principal || 0));

  const newRemainingPrincipalPaise = Math.max(0, availablePrincipalPaise - principalPaise);
  const remainingPostedInterestPaise = Math.max(0, availableInterestPaise - interestPaise);
  const advanceInterestPaise = Math.max(0, interestPaise - availableInterestPaise);
  const capitalExceedsRemaining = principalPaise > availablePrincipalPaise;
  const hasPositiveAmount = totalPaise > 0;

  let validationError = '';
  if (!interestFormatOk || !capitalFormatOk) {
    validationError = 'Enter 0 or a positive amount with at most two decimals.';
  } else if (capitalExceedsRemaining) {
    validationError = 'Capital amount exceeds remaining principal.';
  } else if (!hasPositiveAmount) {
    validationError = 'Enter at least ₹0.01 in Interest, Capital, or both.';
  } else if (totalPaise > 10_000_000_000) {
    validationError = 'Maximum total receipt amount is ₹10,00,00,000.';
  }

  return {
    interestPaise,
    principalPaise,
    totalPaise,
    availableInterestPaise,
    availablePrincipalPaise,
    newRemainingPrincipalPaise,
    remainingPostedInterestPaise,
    advanceInterestPaise,
    capitalExceedsRemaining,
    hasPositiveAmount,
    validationError
  };
}
