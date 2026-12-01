import type {Client, Loan} from './types.ts';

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
