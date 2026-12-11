export type TransactionStatus = 'pending' | 'completed' | 'draft' | 'approved' | 'rejected' | 'pending_approval';
export type TransactionType = 'income' | 'expense';

export interface Organization {
  id: string;
  name: string;
  slug: string;
  logo_url?: string;
}

export interface Profile {
  id: string;
  organization_id: string;
  role: 'admin' | 'treasurer' | 'viewer';
  full_name: string;
  email?: string;
  is_active: boolean;
}

export interface Category {
  id: string;
  name: string;
  type: TransactionType;
  organization_id: string;
  parent_id?: string | null;
  is_default?: boolean;
}

export interface Transaction {
  id: string;
  date: string;
  time: string;
  description: string;
  amount: number;
  type: TransactionType;
  status: TransactionStatus;
  category_id: string;
  organization_id: string;
  observation?: string;
  attachment_url?: string;
  created_at: string;
  account: 'Corrente' | 'Poupança';
  // Joined data
  category?: Category;
}

export type BillStatus = 'pending' | 'paid' | 'skipped';

export interface RecurringBill {
  id: string;
  title: string;
  category_id: string | null;
  due_day: number;
  default_amount: number | null;
  account: 'Corrente' | 'Poupança';
  notes: string | null;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface MonthlyBillItem {
  id: string;
  year_month: string; // YYYY-MM
  recurring_bill_id: string | null;
  title: string;
  category_id: string | null;
  due_day: number;
  expected_amount: number | null;
  status: BillStatus;
  paid_amount: number | null;
  paid_date: string | null;
  transaction_id: string | null;
  account: 'Corrente' | 'Poupança';
  notes: string | null;
  created_at?: string;
  updated_at?: string;
}

export type WorshipOfferingStatus = 'pending_deposit' | 'deposited';

export interface WorshipOffering {
  id: string;
  service_date: string; // YYYY-MM-DD
  service_name: string;
  envelope_amount: number;
  deposited_amount: number | null;
  deposit_date: string | null; // YYYY-MM-DD
  status: WorshipOfferingStatus;
  account: 'Corrente' | 'Poupança';
  counted_by: string | null;
  notes: string | null;
  envelope_urls: string[];
  receipt_urls: string[];
  transaction_id: string | null;
  created_at?: string;
  updated_at?: string;
}

