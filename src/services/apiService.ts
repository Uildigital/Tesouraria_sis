import { Transaction, Category, RecurringBill, MonthlyBillItem, BillStatus, WorshipOffering, WorshipOfferingStatus } from '../types';
import { supabase } from '../lib/supabase';

const API_BASE = '/api';
export const TOKEN_STORAGE_KEY = 'church_token';
export const USER_STORAGE_KEY = 'church_user';

function getStoredToken(): string | null {
  try {
    return typeof window !== 'undefined' ? localStorage.getItem(TOKEN_STORAGE_KEY) : null;
  } catch {
    return null;
  }
}

function notifyUnauthorized() {
  try {
    if (typeof window !== 'undefined') {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
      localStorage.removeItem(USER_STORAGE_KEY);
      window.dispatchEvent(new Event('auth:unauthorized'));
    }
  } catch {
    // ignore storage errors
  }
}

async function apiFetch<T>(
  endpoint: string,
  options: RequestInit = {},
  { fallbackError = 'Erro na requisição', skipAuthRedirect = false }: { fallbackError?: string; skipAuthRedirect?: boolean } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers as Record<string, string> | undefined),
  };

  const token = getStoredToken();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE}${endpoint}`, {
    ...options,
    headers,
  });

  if (res.status === 401 && !skipAuthRedirect) {
    notifyUnauthorized();
  }

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({ error: fallbackError }));
    throw new Error(errorData.details || errorData.error || fallbackError);
  }

  return res.json();
}

export const apiService = {
  // Transactions
  async getTransactions(): Promise<Transaction[]> {
    return apiFetch<Transaction[]>('/transactions', {}, { fallbackError: 'Falha ao buscar transações' });
  },

  async createTransaction(data: Partial<Transaction>): Promise<{ success: boolean; id: string }> {
    return apiFetch<{ success: boolean; id: string }>(
      '/transactions',
      { method: 'POST', body: JSON.stringify(data) },
      { fallbackError: 'Falha ao criar transação' }
    );
  },

  async createTransactionsBatch(
    items: Array<Partial<Transaction>>,
    sourceLabel?: string
  ): Promise<{ success: boolean; count: number; transactions: Transaction[] }> {
    return apiFetch<{ success: boolean; count: number; transactions: Transaction[] }>(
      '/transactions/batch',
      { method: 'POST', body: JSON.stringify({ items, sourceLabel }) },
      { fallbackError: 'Falha ao importar lançamentos do extrato' }
    );
  },

  async updateTransaction(id: string, data: Partial<Transaction>): Promise<{ success: boolean }> {
    return apiFetch<{ success: boolean }>(
      `/transactions/${id}`,
      { method: 'PUT', body: JSON.stringify(data) },
      { fallbackError: 'Falha ao atualizar transação' }
    );
  },

  async deleteTransaction(id: string): Promise<{ success: boolean }> {
    return apiFetch<{ success: boolean }>(
      `/transactions/${id}`,
      { method: 'DELETE' },
      { fallbackError: 'Falha ao excluir transação' }
    );
  },

  // Categories
  async getCategories(): Promise<Category[]> {
    return apiFetch<Category[]>('/categories', {}, { fallbackError: 'Falha ao buscar categorias' });
  },

  async createCategory(data: Partial<Category>): Promise<{ success: boolean; id: string }> {
    return apiFetch<{ success: boolean; id: string }>(
      '/categories',
      { method: 'POST', body: JSON.stringify(data) },
      { fallbackError: 'Falha ao criar categoria' }
    );
  },

  async updateCategory(id: string, data: Partial<Category>): Promise<{ success: boolean }> {
    return apiFetch<{ success: boolean }>(
      `/categories/${id}`,
      { method: 'PUT', body: JSON.stringify(data) },
      { fallbackError: 'Falha ao atualizar categoria' }
    );
  },

  async deleteCategory(id: string): Promise<{ success: boolean }> {
    return apiFetch<{ success: boolean }>(
      `/categories/${id}`,
      { method: 'DELETE' },
      { fallbackError: 'Falha ao excluir categoria' }
    );
  },

  async resetCategories(): Promise<{ success: boolean }> {
    return apiFetch<{ success: boolean }>(
      '/reset-categories',
      { method: 'POST' },
      { fallbackError: 'Falha ao resetar categorias' }
    );
  },

  // Auth
  async login(credentials: { email: string; password: string }): Promise<{ success: boolean; token: string; user: any }> {
    return apiFetch<{ success: boolean; token: string; user: any }>(
      '/auth/login',
      { method: 'POST', body: JSON.stringify(credentials) },
      { fallbackError: 'Credenciais inválidas', skipAuthRedirect: true }
    );
  },

  async getMe(): Promise<{ success: boolean; user: any }> {
    return apiFetch<{ success: boolean; user: any }>(
      '/auth/me',
      {},
      { fallbackError: 'Sessão inválida' }
    );
  },

  async changePassword(currentPassword: string, newPassword: string): Promise<{ success: boolean }> {
    return apiFetch<{ success: boolean }>(
      '/auth/change-password',
      { method: 'POST', body: JSON.stringify({ currentPassword, newPassword }) },
      { fallbackError: 'Erro ao atualizar senha' }
    );
  },

  async logout(): Promise<{ success: boolean }> {
    try {
      return await apiFetch<{ success: boolean }>(
        '/auth/logout',
        { method: 'POST' },
        { fallbackError: 'Erro ao encerrar sessão', skipAuthRedirect: true }
      );
    } catch {
      return { success: false };
    }
  },

  // Users (Admin)
  async getUsers(): Promise<any[]> {
    return apiFetch<any[]>('/users', {}, { fallbackError: 'Falha ao buscar usuários' });
  },

  async createUser(data: any): Promise<{ success: boolean; id: string }> {
    return apiFetch<{ success: boolean; id: string }>(
      '/users',
      { method: 'POST', body: JSON.stringify(data) },
      { fallbackError: 'Erro ao criar usuário' }
    );
  },

  async deleteUser(id: string): Promise<{ success: boolean }> {
    return apiFetch<{ success: boolean }>(
      `/users/${id}`,
      { method: 'DELETE' },
      { fallbackError: 'Erro ao excluir usuário' }
    );
  },

  async updateUser(id: string, data: any): Promise<{ success: boolean }> {
    return apiFetch<{ success: boolean }>(
      `/users/${id}`,
      { method: 'PUT', body: JSON.stringify(data) },
      { fallbackError: 'Erro ao atualizar usuário' }
    );
  },

  // Settings
  async getSettings(): Promise<any> {
    try {
      return await apiFetch<any>(
        `/settings?t=${Date.now()}`,
        { cache: 'no-store', headers: { 'Cache-Control': 'no-cache' } },
        { fallbackError: 'Falha ao buscar configurações', skipAuthRedirect: true }
      );
    } catch {
      return {};
    }
  },

  async updateSettings(data: any): Promise<{ success: boolean }> {
    return apiFetch<{ success: boolean }>(
      '/settings',
      { method: 'POST', body: JSON.stringify(data) },
      { fallbackError: 'Falha ao atualizar configurações' }
    );
  },

  // Audit Logs (Admin)
  async getAuditLogs(): Promise<any[]> {
    return apiFetch<any[]>('/audit-logs', {}, { fallbackError: 'Falha ao buscar logs de auditoria' });
  },

  // Granular Operational Endpoints (Anti Lost-Update)
  async saveReconciliation(
    year: number,
    month: number,
    data: { correnteValue: string; poupancaValue: string; correnteUrl: string; poupancaUrl: string }
  ): Promise<{ success: boolean }> {
    return apiFetch<{ success: boolean }>(
      `/reconciliations/${year}/${month}`,
      { method: 'PUT', body: JSON.stringify(data) },
      { fallbackError: 'Falha ao salvar conferência mensal' }
    );
  },

  async saveHistoricalTotals(
    year: string,
    months: Record<string, { income: number; expense: number }>,
    syncPrevDec: boolean
  ): Promise<{ success: boolean; historical_totals: Record<string, any> }> {
    return apiFetch<{ success: boolean; historical_totals: Record<string, any> }>(
      `/historical-totals/${year}`,
      { method: 'PUT', body: JSON.stringify({ months, syncPrevDec }) },
      { fallbackError: 'Falha ao salvar totais históricos' }
    );
  },

  async addDeduction(
    year: string,
    item: { id?: string; description: string; income: number; expense: number }
  ): Promise<{ success: boolean; item: any; deductions: Record<string, any[]> }> {
    return apiFetch<{ success: boolean; item: any; deductions: Record<string, any[]> }>(
      `/deductions/${year}`,
      { method: 'POST', body: JSON.stringify(item) },
      { fallbackError: 'Falha ao salvar dedução' }
    );
  },

  async deleteDeduction(
    year: string,
    id: string
  ): Promise<{ success: boolean; deductions: Record<string, any[]> }> {
    return apiFetch<{ success: boolean; deductions: Record<string, any[]> }>(
      `/deductions/${year}/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      { fallbackError: 'Falha ao excluir dedução' }
    );
  },

  async syncDeductions(
    year: string,
    items: Array<{ id?: string; description: string; income: number; expense: number }>
  ): Promise<{ success: boolean; deductions: Record<string, any[]> }> {
    return apiFetch<{ success: boolean; deductions: Record<string, any[]> }>(
      `/deductions/${year}/sync`,
      { method: 'PUT', body: JSON.stringify({ items }) },
      { fallbackError: 'Falha ao sincronizar deduções' }
    );
  },

  // Storage / Upload Seguro (com Signed Upload URL validada no servidor)
  async uploadFile(file: File, path: string): Promise<string> {
    const allowedMimes = ['application/pdf', 'image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
    const maxBytes = 10 * 1024 * 1024; // 10 MB

    if (!allowedMimes.includes(file.type.toLowerCase())) {
      throw new Error('Tipo de arquivo não permitido. Envie apenas PDF, JPG, PNG ou WEBP.');
    }
    if (file.size > maxBytes) {
      throw new Error('Arquivo muito grande. O limite máximo é de 10 MB.');
    }

    const signed = await apiFetch<{
      success: boolean;
      path: string;
      token: string;
      signedUrl: string;
      publicUrl: string;
    }>(
      '/uploads/sign',
      {
        method: 'POST',
        body: JSON.stringify({
          fileName: file.name,
          mimeType: file.type,
          fileSize: file.size,
          folder: path
        })
      },
      { fallbackError: 'Falha ao autorizar upload do arquivo' }
    );

    const { error } = await supabase.storage
      .from('attachments')
      .uploadToSignedUrl(signed.path, signed.token, file, {
        contentType: file.type
      });

    if (error) throw error;

    return signed.publicUrl;
  },

  // Bills Payable (Contas a Pagar)
  async getBills(yearMonth?: string): Promise<{
    recurringBills: RecurringBill[];
    monthlyItems: MonthlyBillItem[];
    storageMode: 'structured' | 'fallback';
  }> {
    const query = yearMonth ? `?yearMonth=${encodeURIComponent(yearMonth)}` : '';
    return apiFetch(`/bills${query}`, {}, { fallbackError: 'Falha ao carregar contas a pagar' });
  },

  async createRecurringBill(
    data: Omit<RecurringBill, 'id' | 'created_at' | 'updated_at'>
  ): Promise<{ success: boolean; item: RecurringBill }> {
    return apiFetch(
      '/bills/recurring',
      { method: 'POST', body: JSON.stringify(data) },
      { fallbackError: 'Falha ao cadastrar conta fixa' }
    );
  },

  async bulkCreateRecurringBills(
    items: Array<Omit<RecurringBill, 'id' | 'created_at' | 'updated_at'>>
  ): Promise<{ success: boolean; items: RecurringBill[] }> {
    return apiFetch(
      '/bills/recurring',
      { method: 'POST', body: JSON.stringify({ items }) },
      { fallbackError: 'Falha ao importar contas fixas' }
    );
  },

  async updateRecurringBill(
    id: string,
    data: Partial<Omit<RecurringBill, 'id' | 'created_at' | 'updated_at'>>
  ): Promise<{ success: boolean; item: RecurringBill }> {
    return apiFetch(
      `/bills/recurring/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(data) },
      { fallbackError: 'Falha ao atualizar conta fixa' }
    );
  },

  async bulkUpdateRecurringSchedule(
    items: Array<{ id: string; due_day: number; default_amount?: number | null }>
  ): Promise<{ success: boolean; updatedCount: number }> {
    return apiFetch(
      '/bills/recurring/bulk-schedule',
      { method: 'PUT', body: JSON.stringify({ items }) },
      { fallbackError: 'Falha ao atualizar vencimentos' }
    );
  },

  async deleteRecurringBill(id: string): Promise<{ success: boolean }> {
    return apiFetch(
      `/bills/recurring/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      { fallbackError: 'Falha ao excluir conta fixa' }
    );
  },

  async createMonthlyBill(data: {
    year_month: string;
    title: string;
    category_id?: string | null;
    due_day: number;
    expected_amount?: number | null;
    account: 'Corrente' | 'Poupança';
    notes?: string | null;
  }): Promise<{ success: boolean; item: MonthlyBillItem }> {
    return apiFetch(
      '/bills/monthly',
      { method: 'POST', body: JSON.stringify(data) },
      { fallbackError: 'Falha ao adicionar conta avulsa' }
    );
  },

  async updateMonthlyBill(
    id: string,
    data: Partial<{
      year_month: string;
      title: string;
      category_id: string | null;
      due_day: number;
      expected_amount: number | null;
      account: 'Corrente' | 'Poupança';
      notes: string | null;
    }>
  ): Promise<{ success: boolean; item: MonthlyBillItem }> {
    return apiFetch(
      `/bills/monthly/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(data) },
      { fallbackError: 'Falha ao atualizar conta do mês' }
    );
  },

  async payMonthlyBill(data: {
    id?: string | null;
    year_month: string;
    recurring_bill_id?: string | null;
    title: string;
    category_id?: string | null;
    due_day: number;
    expected_amount?: number | null;
    status: BillStatus;
    paid_amount?: number | null;
    paid_date?: string | null;
    transaction_id?: string | null;
    account: 'Corrente' | 'Poupança';
    notes?: string | null;
    createTransaction?: boolean;
  }): Promise<{ success: boolean; item: MonthlyBillItem; createdTransaction?: Transaction | null }> {
    return apiFetch(
      '/bills/monthly/pay',
      { method: 'PUT', body: JSON.stringify(data) },
      { fallbackError: 'Falha ao registrar baixa do pagamento' }
    );
  },

  async deleteMonthlyBill(id: string): Promise<{ success: boolean }> {
    return apiFetch(
      `/bills/monthly/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      { fallbackError: 'Falha ao remover conta do mês' }
    );
  },

  // Worship Offerings (Ofertas de Culto — Envelopes & Depósitos)
  async getWorshipOfferings(yearMonth?: string): Promise<{
    items: WorshipOffering[];
    storageMode: 'structured' | 'fallback';
  }> {
    const query = yearMonth ? `?yearMonth=${encodeURIComponent(yearMonth)}` : '';
    return apiFetch(`/worship-offerings${query}`, {}, { fallbackError: 'Falha ao carregar ofertas de culto' });
  },

  async createWorshipOffering(data: {
    service_date: string;
    service_name: string;
    envelope_amount: number;
    deposited_amount?: number | null;
    deposit_date?: string | null;
    status: WorshipOfferingStatus;
    account: 'Corrente' | 'Poupança';
    counted_by?: string | null;
    notes?: string | null;
    envelope_urls: string[];
    receipt_urls: string[];
    transaction_id?: string | null;
    createTransaction?: boolean;
    category_id?: string | null;
  }): Promise<{ success: boolean; item: WorshipOffering; createdTransaction?: Transaction | null }> {
    return apiFetch(
      '/worship-offerings',
      { method: 'POST', body: JSON.stringify(data) },
      { fallbackError: 'Falha ao registrar oferta de culto' }
    );
  },

  async updateWorshipOffering(
    id: string,
    data: Partial<{
      service_date: string;
      service_name: string;
      envelope_amount: number;
      deposited_amount: number | null;
      deposit_date: string | null;
      status: WorshipOfferingStatus;
      account: 'Corrente' | 'Poupança';
      counted_by: string | null;
      notes: string | null;
      envelope_urls: string[];
      receipt_urls: string[];
      transaction_id: string | null;
      createTransaction: boolean;
      category_id: string | null;
    }>
  ): Promise<{ success: boolean; item: WorshipOffering; createdTransaction?: Transaction | null }> {
    return apiFetch(
      `/worship-offerings/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(data) },
      { fallbackError: 'Falha ao atualizar oferta de culto' }
    );
  },

  async deleteWorshipOffering(id: string): Promise<{ success: boolean }> {
    return apiFetch(
      `/worship-offerings/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      { fallbackError: 'Falha ao excluir oferta de culto' }
    );
  }
};
