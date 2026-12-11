import { describe, it, expect } from 'vitest';
import { calculateGrowthPercentage, buildComparativeReport } from './reportsCalculator';
import { Transaction } from '../types';

function makeTx(partial: Partial<Transaction>): Transaction {
  return {
    id: partial.id || 'tx-1',
    date: partial.date || '2026-01-10',
    time: '10:00',
    description: partial.description || 'Oferta',
    amount: partial.amount ?? 100,
    type: partial.type || 'income',
    status: 'completed',
    category_id: partial.category_id || 'cat-1',
    organization_id: 'org-1',
    created_at: '2026-01-10T10:00:00Z',
    account: partial.account || 'Corrente',
  };
}

describe('domain/reportsCalculator', () => {
  it('protege variação percentual contra divisão por zero e base assimétrica', () => {
    expect(calculateGrowthPercentage(100, 0)).toBeNull();
    expect(calculateGrowthPercentage(0, 0)).toBe(0);
    expect(calculateGrowthPercentage(150, 100)).toBeCloseTo(50, 5);
    expect(calculateGrowthPercentage(80, 100)).toBeCloseTo(-20, 5);
    expect(calculateGrowthPercentage(150, 100, true)).toBeNull();
  });

  it('monta comparativo fiscal (Dez-Nov), ignora Saldo Anterior e abate recursos de terceiros', () => {
    const transactions: Transaction[] = [
      // Saldo anterior em Nov/2025 deve ser ignorado no operacional
      makeTx({ id: 'open-1', date: '2025-11-30', description: 'Saldo Anterior (2025)', amount: 5844.44, type: 'income' }),
      // Dezembro/2025 entra como primeiro mês do Exercício Fiscal 2026
      makeTx({ id: 'dec-in', date: '2025-12-15', description: 'Dízimos Dez', amount: 10000, type: 'income' }),
      makeTx({ id: 'dec-out', date: '2025-12-20', description: 'Energia Dez', amount: 4000, type: 'expense' }),
      // Janeiro/2026
      makeTx({ id: 'jan-in', date: '2026-01-10', description: 'Dízimos Jan', amount: 20000, type: 'income' }),
      makeTx({ id: 'jan-out', date: '2026-01-15', description: 'Despesas Jan', amount: 6000, type: 'expense' }),
    ];

    const historicalTotals = {
      '2025': {
        '12': { income: 10000, expense: 5000 },
        '1': { income: 15000, expense: 5000 },
      },
    };

    const deductions = {
      '2026': [{ id: 'd1', description: 'Oferta Missionário A', income: 5000, expense: 5000 }],
      '2025': [{ id: 'd2', description: 'Oferta Missionário B', income: 2000, expense: 2000 }],
    };

    const result = buildComparativeReport({
      selectedYear: '2026',
      compareYear: '2025',
      allTransactions: transactions,
      historicalTotals,
      deductions,
      accountFilter: 'all',
      isFiscalDec: true,
    });

    // Ordem fiscal inicia em Dezembro
    expect(result.rows[0].shortName).toBe('Dez');
    expect(result.rows[0].y1Income).toBe(10000);
    expect(result.rows[0].y2Income).toBe(10000);
    expect(result.rows[1].shortName).toBe('Jan');
    expect(result.rows[1].y1Income).toBe(20000);
    expect(result.rows[1].y2Income).toBe(15000);

    // Totais brutos
    expect(result.totalY1Income).toBe(30000);
    expect(result.totalY1Expense).toBe(10000);
    expect(result.totalY2Income).toBe(25000);
    expect(result.totalY2Expense).toBe(10000);

    // Totais líquidos consolidados (Recursos Próprios da Igreja)
    expect(result.hasAnyDeductions).toBe(true);
    expect(result.consolidatedY1Income).toBe(25000);
    expect(result.consolidatedY1Expense).toBe(5000);
    expect(result.consolidatedY1Balance).toBe(20000);
    expect(result.consolidatedY2Income).toBe(23000);
    expect(result.consolidatedY2Expense).toBe(8000);
    expect(result.consolidatedY2Balance).toBe(15000);
  });

  it('não mistura dezembro do exercício seguinte no modo fiscal e ignora transferências internas em dezembro', () => {
    const transactions: Transaction[] = [
      // Dezembro/2026 pertence ao exercício fiscal 2027, NÃO deve entrar no exercício fiscal 2026
      makeTx({ id: 'dec-2026-in', date: '2026-12-10', description: 'Oferta Dez 2026', amount: 9999, type: 'income' }),
      // Transferência interna em Dez/2025 deve ser ignorada quando accountFilter === 'all'
      makeTx({ id: 'dec-2025-tr-out', date: '2025-12-05', description: 'Baixa Automática Poupança', amount: 3000, type: 'expense', account: 'Poupança' }),
      {
        ...makeTx({ id: 'dec-2025-tr-in', date: '2025-12-05', description: 'Crédito transferência', amount: 3000, type: 'income', account: 'Corrente' }),
        category: { id: 'cat-tr', name: 'Transferência entre Contas', type: 'income', organization_id: 'org-1' },
      },
      // Janeiro/2026 real
      makeTx({ id: 'jan-2026-in', date: '2026-01-12', description: 'Dízimos Jan 2026', amount: 5000, type: 'income' }),
    ];

    const resultFiscal = buildComparativeReport({
      selectedYear: '2026',
      compareYear: '2025',
      allTransactions: transactions,
      historicalTotals: {},
      deductions: {},
      accountFilter: 'all',
      isFiscalDec: true,
    });

    // Em 2026 (modo fiscal Dez-Nov), Dez deve ser 0 (pois Dez/2025 só teve transferência interna e Dez/2026 é do ano fiscal 2027)
    expect(resultFiscal.rows[0].shortName).toBe('Dez');
    expect(resultFiscal.rows[0].y1Income).toBe(0);
    expect(resultFiscal.rows[0].y1Expense).toBe(0);
    expect(resultFiscal.totalY1Income).toBe(5000);
    expect(resultFiscal.totalY1Expense).toBe(0);

    // Em modo calendário (Jan-Dez), Dez/2026 deve entrar em 2026
    const resultCalendar = buildComparativeReport({
      selectedYear: '2026',
      compareYear: '2025',
      allTransactions: transactions,
      historicalTotals: {},
      deductions: {},
      accountFilter: 'all',
      isFiscalDec: false,
    });

    expect(resultCalendar.rows[11].shortName).toBe('Dez');
    expect(resultCalendar.rows[11].y1Income).toBe(9999);
    expect(resultCalendar.totalY1Income).toBe(14999);
  });
});
