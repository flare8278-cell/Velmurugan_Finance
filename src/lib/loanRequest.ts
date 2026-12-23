import type {Message, Question} from '../types';

export const LOAN_REQUEST_TYPES = [
  'Property Loan',
  'Gold Loan',
  'Personal Loan'
] as const;

export const LOAN_OFFER_PRESET_AMOUNTS = [30000, 50000, 100000] as const;

export type LoanRequestType = (typeof LOAN_REQUEST_TYPES)[number];

const SUBJECT_PREFIX = 'Loan Request:';

export function buildLoanRequestSubject(loanType: LoanRequestType): string {
  return `${SUBJECT_PREFIX} ${loanType}`;
}

export function buildLoanRequestBody({
  loanType,
  amount,
  notes
}: {
  loanType: LoanRequestType;
  amount: string;
  notes?: string;
}): string {
  const lines = [`Loan Type: ${loanType}`];
  const cleanAmount = amount.trim();
  if (cleanAmount) {
    lines.push(`Requested Amount: ₹${cleanAmount}`);
  }
  const cleanNotes = (notes || '').trim();
  if (cleanNotes) {
    lines.push(`Notes: ${cleanNotes}`);
  }
  return lines.join('\n');
}

export type ParsedLoanRequest = {
  question: Question;
  loanType: LoanRequestType | string;
  amount: string;
  notes: string;
};

export function parseLoanRequest(
  question: Question,
  messages: Message[]
): ParsedLoanRequest | null {
  const subject = (question.subject || '').trim();
  if (!subject.startsWith(SUBJECT_PREFIX)) {
    return null;
  }

  const loanTypeFromSubject = subject.slice(SUBJECT_PREFIX.length).trim();
  const firstMessage =
    messages
      .filter(m => m.query_id === question.id)
      .sort((a, b) => a.created_at.localeCompare(b.created_at))[0] || null;

  let loanType = loanTypeFromSubject || 'Loan Request';
  let amount = '';
  let notes = '';

  if (firstMessage?.body) {
    const lines = firstMessage.body.split(/\r?\n/);
    const extraLines: string[] = [];
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (trimmed.startsWith('Loan Type:')) {
        loanType = trimmed.slice('Loan Type:'.length).trim() || loanType;
      } else if (trimmed.startsWith('Requested Amount:')) {
        amount = trimmed.slice('Requested Amount:'.length).trim();
      } else if (trimmed.startsWith('Notes:')) {
        notes = trimmed.slice('Notes:'.length).trim();
      } else {
        extraLines.push(trimmed);
      }
    }
    if (!notes && extraLines.length) {
      notes = extraLines.join(' ');
    }
  }

  return {
    question,
    loanType,
    amount,
    notes
  };
}
