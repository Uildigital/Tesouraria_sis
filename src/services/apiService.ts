import { Transaction, Category, RecurringBill, MonthlyBillItem, BillStatus, WorshipOffering, WorshipOfferingStatus } from '../types';
import { supabase } from '../lib/supabase';

const API_BASE = '/api';
export const LEGACY_TOKEN_STORAGE_KEY = 'church_token';
export const USER_STORAGE_KEY = 'church_user';

// --- IN-MEMORY RESPONSE CACHE + IN-FLIGHT DEDUPLICATION ---
interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

const DEFAULT_CACHE_TTL_MS = 60_000;
const responseCache = new Map<string, CacheEntry<unknown>>();
const inFlightRequests = new Map<string, Promise<unknown>>();

function getCachedValue<T>(key: string): T | null {
  const entry = responseCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    responseCache.delete(key);
    return null;
  }
  return entry.data as T;
}

function setCachedValue<T>(key: string, data: T, ttlMs = DEFAULT_CACHE_TTL_MS) {
  responseCache.set(key, { data, expiresAt: Date.now() + ttlMs });
}

export function invalidateApiCache(prefixes?: string[]) {
  if (!prefixes || prefixes.length === 0) {
    responseCache.clear();
    inFlightRequests.clear();
    return;
  }
  for (const key of Array.from(responseCache.keys())) {
    if (prefixes.some((prefix) => key.startsWith(prefix))) {
      responseCache.delete(key);
    }
  }
  for (const key of Array.from(inFlightRequests.keys())) {
    if (prefixes.some((prefix) => key.startsWith(prefix))) {
      inFlightRequests.delete(key);
    }
  }
}

async function cachedGet<T>(
  cacheKey: string,
  fetcher: () => Promise<T>,
  { ttlMs = DEFAULT_CACHE_TTL_MS, forceRefresh = false }: { ttlMs?: number; forceRefresh?: boolean } = {}
): Promise<T> {
  if (!forceRefresh) {
    const cached = getCachedValue<T>(cacheKey);
    if (cached !== null) return cached;

    const existingPromise = inFlightRequests.get(cacheKey);
    if (existingPromise) return existingPromise as Promise<T>;
  }

  const promise = fetcher()
    .then((data) => {
      setCachedValue(cacheKey, data, ttlMs);
      return data;
    })
    .finally(() => {
      inFlightRequests.delete(cacheKey);
    });

  inFlightRequests.set(cacheKey, promise);
  return promise;
}

function notifyUnauthorized() {
  try {
    if (typeof window !== 'undefined') {
      localStorage.removeItem(LEGACY_TOKEN_STORAGE_KEY);
      localStorage.removeItem(USER_STORAGE_KEY);
      invalidateApiCache();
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
    'X-Requested-With': 'XMLHttpRequest',
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers as Record<string, string> | undefined),
  };

  const res = await fetch(`${API_BASE}${endpoint}`, {
    ...options,
    credentials: 'same-origin',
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
  clearCache(prefixes?: string[]) {
    invalidateApiCache(prefixes);
  },

  // Transactions
  async getTransactions(options?: { forceRefresh?: boolean; signal?: AbortSignal }): Promise<Transaction[]> {
    return cachedGet(
      'transactions:all',
      () => apiFetch<Transaction[]>('/transactions', { signal: options?.signal }, { fallbackError: 'Falha ao buscar transações' }),
      { forceRefresh: options?.forceRefresh }
    );
  },

  async createTransaction(data: Partial<Transaction>): Promise<{ success: boolean; id: string }> {
    const res = await apiFetch<{ success: boolean; id: string }>(
      '/transactions',
      { method: 'POST', body: JSON.stringify(data) },
      { fallbackError: 'Falha ao criar transação' }
    );
    invalidateApiCache(['transactions:']);
    return res;
  },

  async createTransactionsBatch(
    items: Array<Partial<Transaction>>,
    sourceLabel?: string
  ): Promise<{ success: boolean; count: number; transactions: Transaction[] }> {
    const res = await apiFetch<{ success: boolean; count: number; transactions: Transaction[] }>(
      '/transactions/batch',
      { method: 'POST', body: JSON.stringify({ items, sourceLabel }) },
      { fallbackError: 'Falha ao importar lançamentos do extrato' }
    );
    invalidateApiCache(['transactions:']);
    return res;
  },

  async updateTransaction(id: string, data: Partial<Transaction>): Promise<{ success: boolean }> {
    const res = await apiFetch<{ success: boolean }>(
      `/transactions/${id}`,
      { method: 'PUT', body: JSON.stringify(data) },
      { fallbackError: 'Falha ao atualizar transação' }
    );
    invalidateApiCache(['transactions:']);
    return res;
  },

  async deleteTransaction(id: string): Promise<{ success: boolean }> {
    const res = await apiFetch<{ success: boolean }>(
      `/transactions/${id}`,
      { method: 'DELETE' },
      { fallbackError: 'Falha ao excluir transação' }
    );
    invalidateApiCache(['transactions:']);
    return res;
  },

  // Categories
  async getCategories(options?: { forceRefresh?: boolean; signal?: AbortSignal }): Promise<Category[]> {
    return cachedGet(
      'categories:all',
      () => apiFetch<Category[]>('/categories', { signal: options?.signal }, { fallbackError: 'Falha ao buscar categorias' }),
      { forceRefresh: options?.forceRefresh }
    );
  },

  async createCategory(data: Partial<Category>): Promise<{ success: boolean; id: string }> {
    const res = await apiFetch<{ success: boolean; id: string }>(
      '/categories',
      { method: 'POST', body: JSON.stringify(data) },
      { fallbackError: 'Falha ao criar categoria' }
    );
    invalidateApiCache(['categories:', 'transactions:']);
    return res;
  },

  async updateCategory(id: string, data: Partial<Category>): Promise<{ success: boolean }> {
    const res = await apiFetch<{ success: boolean }>(
      `/categories/${id}`,
      { method: 'PUT', body: JSON.stringify(data) },
      { fallbackError: 'Falha ao atualizar categoria' }
    );
    invalidateApiCache(['categories:', 'transactions:']);
    return res;
  },

  async deleteCategory(id: string): Promise<{ success: boolean }> {
    const res = await apiFetch<{ success: boolean }>(
      `/categories/${id}`,
      { method: 'DELETE' },
      { fallbackError: 'Falha ao excluir categoria' }
    );
    invalidateApiCache(['categories:', 'transactions:']);
    return res;
  },

  async resetCategories(): Promise<{ success: boolean }> {
    const res = await apiFetch<{ success: boolean }>(
      '/reset-categories',
      { method: 'POST' },
      { fallbackError: 'Falha ao resetar categorias' }
    );
    invalidateApiCache(['categories:', 'transactions:']);
    return res;
  },

  // Auth
  async login(credentials: { email: string; password: string }): Promise<{ success: boolean; user: any }> {
    const res = await apiFetch<{ success: boolean; user: any }>(
      '/auth/login',
      { method: 'POST', body: JSON.stringify(credentials) },
      { fallbackError: 'Credenciais inválidas', skipAuthRedirect: true }
    );
    invalidateApiCache();
    return res;
  },

  async getMe(): Promise<{ success: boolean; user: any }> {
    return apiFetch<{ success: boolean; user: any }>(
      '/auth/me',
      {},
      { fallbackError: 'Sessão inválida', skipAuthRedirect: true }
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
    invalidateApiCache();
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
  async getSettings(options?: { forceRefresh?: boolean }): Promise<any> {
    try {
      return await cachedGet(
        'settings:all',
        () =>
          apiFetch<any>(
            `/settings?t=${Date.now()}`,
            { cache: 'no-store', headers: { 'Cache-Control': 'no-cache' } },
            { fallbackError: 'Falha ao buscar configurações', skipAuthRedirect: true }
          ),
        { forceRefresh: options?.forceRefresh }
      );
    } catch {
      return {};
    }
  },

  async updateSettings(data: any): Promise<{ success: boolean }> {
    const res = await apiFetch<{ success: boolean }>(
      '/settings',
      { method: 'POST', body: JSON.stringify(data) },
      { fallbackError: 'Falha ao atualizar configurações' }
    );
    invalidateApiCache(['settings:']);
    return res;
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
    const res = await apiFetch<{ success: boolean }>(
      `/reconciliations/${year}/${month}`,
      { method: 'PUT', body: JSON.stringify(data) },
      { fallbackError: 'Falha ao salvar conferência mensal' }
    );
    invalidateApiCache(['settings:']);
    return res;
  },

  async saveHistoricalTotals(
    year: string,
    months: Record<string, { income: number; expense: number }>,
    syncPrevDec: boolean
  ): Promise<{ success: boolean; historical_totals: Record<string, any> }> {
    const res = await apiFetch<{ success: boolean; historical_totals: Record<string, any> }>(
      `/historical-totals/${year}`,
      { method: 'PUT', body: JSON.stringify({ months, syncPrevDec }) },
      { fallbackError: 'Falha ao salvar totais históricos' }
    );
    invalidateApiCache(['settings:']);
    return res;
  },

  async addDeduction(
    year: string,
    item: { id?: string; description: string; income: number; expense: number }
  ): Promise<{ success: boolean; item: any; deductions: Record<string, any[]> }> {
    const res = await apiFetch<{ success: boolean; item: any; deductions: Record<string, any[]> }>(
      `/deductions/${year}`,
      { method: 'POST', body: JSON.stringify(item) },
      { fallbackError: 'Falha ao salvar dedução' }
    );
    invalidateApiCache(['settings:']);
    return res;
  },

  async deleteDeduction(
    year: string,
    id: string
  ): Promise<{ success: boolean; deductions: Record<string, any[]> }> {
    const res = await apiFetch<{ success: boolean; deductions: Record<string, any[]> }>(
      `/deductions/${year}/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      { fallbackError: 'Falha ao excluir dedução' }
    );
    invalidateApiCache(['settings:']);
    return res;
  },

  async syncDeductions(
    year: string,
    items: Array<{ id?: string; description: string; income: number; expense: number }>
  ): Promise<{ success: boolean; deductions: Record<string, any[]> }> {
    const res = await apiFetch<{ success: boolean; deductions: Record<string, any[]> }>(
      `/deductions/${year}/sync`,
      { method: 'PUT', body: JSON.stringify({ items }) },
      { fallbackError: 'Falha ao sincronizar deduções' }
    );
    invalidateApiCache(['settings:']);
    return res;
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
  async getBills(yearMonth?: string, options?: { forceRefresh?: boolean }): Promise<{
    recurringBills: RecurringBill[];
    monthlyItems: MonthlyBillItem[];
    storageMode: 'structured' | 'fallback';
  }> {
    const key = `bills:${yearMonth || 'all'}`;
    const query = yearMonth ? `?yearMonth=${encodeURIComponent(yearMonth)}` : '';
    return cachedGet(
      key,
      () => apiFetch(`/bills${query}`, {}, { fallbackError: 'Falha ao carregar contas a pagar' }),
      { forceRefresh: options?.forceRefresh }
    );
  },

  async createRecurringBill(
    data: Omit<RecurringBill, 'id' | 'created_at' | 'updated_at'>
  ): Promise<{ success: boolean; item: RecurringBill }> {
    const res = await apiFetch<{ success: boolean; item: RecurringBill }>(
      '/bills/recurring',
      { method: 'POST', body: JSON.stringify(data) },
      { fallbackError: 'Falha ao cadastrar conta fixa' }
    );
    invalidateApiCache(['bills:']);
    return res;
  },

  async bulkCreateRecurringBills(
    items: Array<Omit<RecurringBill, 'id' | 'created_at' | 'updated_at'>>
  ): Promise<{ success: boolean; items: RecurringBill[] }> {
    const res = await apiFetch<{ success: boolean; items: RecurringBill[] }>(
      '/bills/recurring',
      { method: 'POST', body: JSON.stringify({ items }) },
      { fallbackError: 'Falha ao importar contas fixas' }
    );
    invalidateApiCache(['bills:']);
    return res;
  },

  async updateRecurringBill(
    id: string,
    data: Partial<Omit<RecurringBill, 'id' | 'created_at' | 'updated_at'>>
  ): Promise<{ success: boolean; item: RecurringBill }> {
    const res = await apiFetch<{ success: boolean; item: RecurringBill }>(
      `/bills/recurring/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(data) },
      { fallbackError: 'Falha ao atualizar conta fixa' }
    );
    invalidateApiCache(['bills:']);
    return res;
  },

  async bulkUpdateRecurringSchedule(
    items: Array<{ id: string; due_day: number; default_amount?: number | null }>
  ): Promise<{ success: boolean; updatedCount: number }> {
    const res = await apiFetch<{ success: boolean; updatedCount: number }>(
      '/bills/recurring/bulk-schedule',
      { method: 'PUT', body: JSON.stringify({ items }) },
      { fallbackError: 'Falha ao atualizar vencimentos' }
    );
    invalidateApiCache(['bills:']);
    return res;
  },

  async deleteRecurringBill(id: string): Promise<{ success: boolean }> {
    const res = await apiFetch<{ success: boolean }>(
      `/bills/recurring/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      { fallbackError: 'Falha ao excluir conta fixa' }
    );
    invalidateApiCache(['bills:']);
    return res;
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
    const res = await apiFetch<{ success: boolean; item: MonthlyBillItem }>(
      '/bills/monthly',
      { method: 'POST', body: JSON.stringify(data) },
      { fallbackError: 'Falha ao adicionar conta avulsa' }
    );
    invalidateApiCache(['bills:']);
    return res;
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
    const res = await apiFetch<{ success: boolean; item: MonthlyBillItem }>(
      `/bills/monthly/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(data) },
      { fallbackError: 'Falha ao atualizar conta do mês' }
    );
    invalidateApiCache(['bills:']);
    return res;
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
    const res = await apiFetch<{ success: boolean; item: MonthlyBillItem; createdTransaction?: Transaction | null }>(
      '/bills/monthly/pay',
      { method: 'PUT', body: JSON.stringify(data) },
      { fallbackError: 'Falha ao registrar baixa do pagamento' }
    );
    invalidateApiCache(['bills:', 'transactions:']);
    return res;
  },

  async deleteMonthlyBill(id: string): Promise<{ success: boolean }> {
    const res = await apiFetch<{ success: boolean }>(
      `/bills/monthly/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      { fallbackError: 'Falha ao remover conta do mês' }
    );
    invalidateApiCache(['bills:']);
    return res;
  },

  // Worship Offerings (Ofertas de Culto — Envelopes & Depósitos)
  async getWorshipOfferings(yearMonth?: string, options?: { forceRefresh?: boolean }): Promise<{
    items: WorshipOffering[];
    storageMode: 'structured' | 'fallback';
  }> {
    const key = `worship-offerings:${yearMonth || 'all'}`;
    const query = yearMonth ? `?yearMonth=${encodeURIComponent(yearMonth)}` : '';
    return cachedGet(
      key,
      () => apiFetch(`/worship-offerings${query}`, {}, { fallbackError: 'Falha ao carregar ofertas de culto' }),
      { forceRefresh: options?.forceRefresh }
    );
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
    const res = await apiFetch<{ success: boolean; item: WorshipOffering; createdTransaction?: Transaction | null }>(
      '/worship-offerings',
      { method: 'POST', body: JSON.stringify(data) },
      { fallbackError: 'Falha ao registrar oferta de culto' }
    );
    invalidateApiCache(['worship-offerings:', 'transactions:']);
    return res;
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
    const res = await apiFetch<{ success: boolean; item: WorshipOffering; createdTransaction?: Transaction | null }>(
      `/worship-offerings/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(data) },
      { fallbackError: 'Falha ao atualizar oferta de culto' }
    );
    invalidateApiCache(['worship-offerings:', 'transactions:']);
    return res;
  },

  async deleteWorshipOffering(id: string): Promise<{ success: boolean }> {
    const res = await apiFetch<{ success: boolean }>(
      `/worship-offerings/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      { fallbackError: 'Falha ao excluir oferta de culto' }
    );
    invalidateApiCache(['worship-offerings:']);
    return res;
  }
};
