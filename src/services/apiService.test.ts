import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { apiService, invalidateApiCache } from './apiService';

describe('services/apiService cache e segurança de sessão', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    invalidateApiCache();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('usa cache em memória, deduplica requisições concorrentes e envia cookie same-origin sem Bearer', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => ({
      ok: true,
      status: 200,
      json: async () => [{ id: 'tx-1', description: 'Oferta', amount: 100 }],
    }));
    globalThis.fetch = fetchMock as any;

    // Duas chamadas concorrentes devem disparar apenas 1 fetch
    const [r1, r2] = await Promise.all([apiService.getTransactions(), apiService.getTransactions()]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(r1).toHaveLength(1);
    expect(r2).toHaveLength(1);

    // Chamada subsequente dentro do TTL usa cache
    const r3 = await apiService.getTransactions();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(r3[0].id).toBe('tx-1');

    // Verifica opções de segurança (cookie same-origin + cabeçalho CSRF, sem Authorization)
    const [, init] = fetchMock.mock.calls[0];
    expect(init.credentials).toBe('same-origin');
    expect(init.headers['X-Requested-With']).toBe('XMLHttpRequest');
    expect(init.headers['Authorization']).toBeUndefined();
  });

  it('invalida o cache de transações automaticamente após mutação (create/delete)', async () => {
    let call = 0;
    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      call += 1;
      if (init?.method === 'POST') {
        return { ok: true, status: 200, json: async () => ({ success: true, id: 'tx-2' }) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => [{ id: `tx-${call}`, description: 'Item', amount: 50 }],
      };
    });
    globalThis.fetch = fetchMock as any;

    const first = await apiService.getTransactions();
    expect(first[0].id).toBe('tx-1');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await apiService.createTransaction({ description: 'Novo', amount: 50, type: 'income' });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Após mutação, deve buscar novamente do servidor
    const refreshed = await apiService.getTransactions();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(refreshed[0].id).toBe('tx-3');
  });
});
