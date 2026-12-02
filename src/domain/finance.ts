import { Transaction } from '../types';
import { parseAmount } from '../lib/utils';

/**
 * Converte um valor monetário (number ou string BR/US) para centavos inteiros,
 * eliminando erros de arredondamento de ponto flutuante IEEE 754.
 */
export function toCents(value: number | string | null | undefined): number {
  const num = typeof value === 'number' ? value : parseAmount(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

/**
 * Converte centavos inteiros de volta para valor decimal em reais.
 */
export function fromCents(cents: number): number {
  return cents / 100;
}

/**
 * Soma precisa de valores monetários usando aritmética em centavos inteiros.
 */
export function sumAmounts(values: Array<number | string | null | undefined>): number {
  const totalCents = values.reduce<number>((acc, val) => acc + toCents(val), 0);
  return fromCents(totalCents);
}

/**
 * Calcula saldo líquido (entradas - saídas) de uma lista de transações com precisão de centavos.
 */
export function sumSignedTransactions(transactions: Array<Pick<Transaction, 'type' | 'amount'>>): number {
  const totalCents = transactions.reduce<number>((acc, t) => {
    const cents = toCents(t.amount);
    return acc + (t.type === 'income' ? cents : -cents);
  }, 0);
  return fromCents(totalCents);
}

/**
 * Compara se um valor monetário é efetivamente zero (evita falso negativo por -0.0000000001).
 */
export function isZeroAmount(value: number, tolerance = 0.005): boolean {
  return Math.abs(value) < tolerance;
}

/**
 * Formata ano, mês (0-11) e dia como YYYY-MM-DD sem passar por UTC/toISOString().
 */
export function formatIsoDateParts(year: number, monthIndex0: number, day: number): string {
  const d = new Date(year, monthIndex0, day);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

/**
 * Formata ano e mês (0-11) como YYYY-MM sem passar por UTC/toISOString().
 */
export function formatYearMonth(year: number, monthIndex0: number): string {
  const d = new Date(year, monthIndex0, 1);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

/**
 * Retorna os limites de data de um mês (YYYY-MM-DD) sem risco de deslocamento de fuso horário.
 */
export function getMonthDateRange(year: number, monthIndex0: number): {
  startDate: string;
  endDate: string;
  nextMonthStart: string;
  yearMonth: string;
} {
  const lastDay = new Date(year, monthIndex0 + 1, 0).getDate();
  return {
    startDate: formatIsoDateParts(year, monthIndex0, 1),
    endDate: formatIsoDateParts(year, monthIndex0, lastDay),
    nextMonthStart: formatIsoDateParts(year, monthIndex0 + 1, 1),
    yearMonth: formatYearMonth(year, monthIndex0),
  };
}

/**
 * Retorna o intervalo do exercício fiscal (Dezembro a Novembro ou Janeiro a Dezembro).
 */
export function getFiscalYearRange(year: number, fiscalYearStart: string = '12'): {
  startDate: string;
  endDate: string;
} {
  if (fiscalYearStart === '12') {
    return {
      startDate: `${year - 1}-12-01`,
      endDate: `${year}-11-30`,
    };
  }
  return {
    startDate: `${year}-01-01`,
    endDate: `${year}-12-31`,
  };
}

/**
 * Identifica lançamentos de abertura de caixa ("Saldo Anterior" / "Saldo Inicial"),
 * que compõem o saldo acumulado mas não representam receita/despesa operacional do mês.
 */
export function isOpeningBalance(t: Pick<Transaction, 'description'>): boolean {
  const desc = (t.description || '').toLowerCase();
  return desc.includes('saldo anterior') || desc.includes('saldo inicial');
}

/**
 * Identifica transferências internas entre contas (Corrente <-> Poupança),
 * suportando tanto IDs legados (inc_3_2 / exp_7) quanto categorias modernas com UUID
 * (incluindo "Baixa Automática Poup" / "CONTA POUPANÇA", sem nunca incluir "Rendimento").
 */
export function isInternalTransfer(t: Pick<Transaction, 'category_id' | 'category'> & { description?: string }): boolean {
  if (t.category_id?.startsWith('inc_3_2') || t.category_id?.startsWith('exp_7')) {
    return true;
  }
  const normalize = (s?: string) =>
    (s || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');

  const catName = normalize(t.category?.name);
  const desc = normalize(t.description);

  // Rendimentos da poupança são receita financeira real, nunca transferência interna
  if (catName.includes('rendimento') || desc.includes('rendimento')) {
    return false;
  }

  return (
    catName.includes('transferencia interna') ||
    catName.includes('transferencias internas') ||
    catName.includes('transferencia p/ poupanca') ||
    catName.includes('transferencia para poupanca') ||
    catName.includes('transferencia entre contas') ||
    catName.includes('baixa automatica poup') ||
    catName === 'conta poupanca' ||
    desc.includes('baixa automatica poup')
  );
}
