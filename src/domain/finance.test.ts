import { describe, it, expect } from 'vitest';
import {
  toCents,
  fromCents,
  sumAmounts,
  sumSignedTransactions,
  isZeroAmount,
  getMonthDateRange,
  getFiscalYearRange,
  isOpeningBalance,
  isInternalTransfer,
} from './finance';

describe('domain/finance', () => {
  it('elimina imprecisão clássica de ponto flutuante (0.1 + 0.2 === 0.3)', () => {
    expect(sumAmounts([0.1, 0.2])).toBe(0.3);
    expect(toCents('1.234,56')).toBe(123456);
    expect(fromCents(123456)).toBe(1234.56);
  });

  it('calcula saldo líquido de entradas e saídas em centavos', () => {
    const saldo = sumSignedTransactions([
      { type: 'income', amount: 100.1 },
      { type: 'income', amount: 200.2 },
      { type: 'expense', amount: 50.3 },
    ]);
    expect(saldo).toBe(250);
  });

  it('reconhece diferenças desprezíveis de ponto flutuante como zero', () => {
    expect(isZeroAmount(0)).toBe(true);
    expect(isZeroAmount(-0.00000001)).toBe(true);
    expect(isZeroAmount(0.01)).toBe(false);
  });

  it('calcula intervalo mensal sem depender de UTC/toISOString', () => {
    expect(getMonthDateRange(2026, 10)).toEqual({
      startDate: '2026-11-01',
      endDate: '2026-11-30',
      nextMonthStart: '2026-12-01',
      yearMonth: '2026-11',
    });
    expect(getMonthDateRange(2025, 11)).toEqual({
      startDate: '2025-12-01',
      endDate: '2025-12-31',
      nextMonthStart: '2026-01-01',
      yearMonth: '2025-12',
    });
  });

  it('calcula intervalo do exercício fiscal da igreja (Dezembro a Novembro) e ano civil', () => {
    expect(getFiscalYearRange(2026, '12')).toEqual({
      startDate: '2025-12-01',
      endDate: '2026-11-30',
    });
    expect(getFiscalYearRange(2026, '1')).toEqual({
      startDate: '2026-01-01',
      endDate: '2026-12-31',
    });
  });

  it('identifica corretamente saldo anterior/inicial', () => {
    expect(isOpeningBalance({ description: 'Saldo Anterior (2025)' })).toBe(true);
    expect(isOpeningBalance({ description: 'Saldo inicial poupança' })).toBe(true);
    expect(isOpeningBalance({ description: 'Oferta Culto de Domingo' })).toBe(false);
  });

  it('identifica transferências internas (IDs legados, UUID e Baixa Automática Poup) sem confundir PIX de ofertas ou Rendimento', () => {
    expect(isInternalTransfer({ category_id: 'inc_3_2_1' })).toBe(true);
    expect(isInternalTransfer({ category_id: 'exp_7_1' })).toBe(true);
    expect(isInternalTransfer({ category_id: 'uuid-1', category: { name: '3.2. Transferências Internas' } as any })).toBe(true);
    expect(isInternalTransfer({ category_id: 'uuid-2', category: { name: 'Entrada de Transferência p/ Poupança' } as any })).toBe(true);
    expect(isInternalTransfer({ category_id: 'uuid-4', category: { name: 'Baixa Automática Poup' } as any, description: 'Baixa Automática Poupança' })).toBe(true);
    expect(isInternalTransfer({ category_id: 'uuid-5', category: { name: 'Rendimento' } as any, description: 'Rendimento Poupança' })).toBe(false);
    expect(isInternalTransfer({ category_id: 'uuid-3', category: { name: '1.1.2. PIX / Transferência' } as any })).toBe(false);
  });
});
