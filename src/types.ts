import type {CipherEnvelope, VaultMetadata} from './vault';

export type Page =
  | 'overview'
  | 'clients'
  | 'loans'
  | 'collections'
  | 'questions'
  | 'promotions'
  | 'wallet'
  | 'reports'
  | 'settings'
  | 'profile';

export type Profile = {
  role: 'owner' | 'client';
  active: boolean;
  email: string;
  verified: boolean;
  session_live: boolean;
  client_id: string | null;
  client_active: boolean | null;
  is_primary?: boolean;
};

export type Client = {
  id: string;
  customer_code: string;
  name: string;
  phone: string;
  alternate_phone?: string;
  address: string;
  work: string;
  auth_user_id: string | null;
  active: boolean;
  created_at: string;
};

export type LoanTermsCode =
  | 'monthly_remaining_v1'
  | 'installment_reducing_v1'
  | 'installment_flat_v1'
  | 'installment_flat_v2';

export type InstallmentFrequency = 'monthly' | 'semimonthly';

export type Loan = {
  id: string;
  client_id: string;
  original_principal: number;
  monthly_rate: number;
  disbursed_on: string;
  first_due_on: string;
  next_due_on: string;
  terms_code?: LoanTermsCode | string;
  installment_months?: number | null;
  installment_frequency?: InstallmentFrequency | null;
  balance: {
    principal: number;
    interest: number;
    total: number;
    scheduled_interest?: number;
    max_payment?: number;
    advance_interest?: number;
    due_principal?: number;
    due_total?: number;
    overdue_count?: number;
    due_today_count?: number;
  };
};

export type LoanInstallment = {
  id: string;
  loan_id: string;
  installment_number: number;
  due_on: string;
  principal_due: number;
  interest_due: number;
  total_due: number;
  remaining_principal: number;
  principal_paid: number;
  interest_paid: number;
  paid_on: string | null;
  created_at?: string;
};

export type InstallmentAllocation = {
  id: string;
  payment_id: string;
  loan_id: string;
  installment_id: string;
  installment_number: number;
  interest_paid: number;
  principal_paid: number;
  created_at: string;
};

export type InterestCharge = {
  id: string;
  loan_id: string;
  due_on: string;
  principal_basis: number;
  rate: number;
  amount: number;
};

export type ClearedLoanHistoryItem = {
  id: string;
  client_id: string;
  customer_code: string;
  client_name: string;
  client_phone: string;
  original_principal: number;
  monthly_rate: number;
  terms_code?: LoanTermsCode | string;
  installment_months?: number | null;
  installment_frequency?: InstallmentFrequency | null;
  disbursed_on: string;
  first_due_on: string;
  next_due_on: string;
  cleared_archived_at: string;
  interest_paid: number;
  principal_paid: number;
  total_repaid: number;
  payments_count: number;
  last_paid_on: string | null;
};

export type Payment = {
  id: string;
  loan_id: string;
  amount: number;
  interest_paid: number;
  principal_paid: number;
  paid_on: string;
  method: string;
  reference: string;
  created_at: string;
};

export type Question = {
  id: string;
  client_id: string;
  subject: string;
  status: 'open' | 'resolved';
  created_at: string;
};

export type Message = {
  id: string;
  query_id: string;
  author: string;
  body: string;
  created_at: string;
};

export type Workspace = {
  clients: Client[];
  loans: Loan[];
  payments: Payment[];
  queries: Question[];
  messages: Message[];
  charges: InterestCharge[];
  installments?: LoanInstallment[];
  installment_allocations?: InstallmentAllocation[];
  archived_loans?: ClearedLoanHistoryItem[];
  refreshed_at: string;
  business_date: string;
};

export type Promotion = {
  id: string;
  title: string;
  image_data_url: string;
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
};

export type VaultRow = {
  owner_id: string;
  envelope: VaultMetadata;
  updated_at: string;
};

export type VaultItem = {
  client_id: string;
  envelope: CipherEnvelope;
};
