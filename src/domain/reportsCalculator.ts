import { Transaction } from '../types';
import { parseAmount } from '../lib/utils';
import { isInternalTransfer, isOpeningBalance, sumAmounts } from './finance';

export interface DeductionItem {
  id: string;
  description: string;
  income: number;
  expense: number;
}

export interface ComparativeMonthRow {
  monthIdx: number;
  name: string;
  shortName: string;
  y1Income: number;
  y1Expense: number;
  y1Balance: number;
  y1IsHistorical: boolean;
  y2Income: number;
  y2Expense: number;
  y2Balance: number;
  y2IsHistorical: boolean;
  incomeDiff: number;
  incomeGrowth: number | null;
  expenseDiff: number;
  expenseGrowth: number | null;
  balanceDiff: number;
}

export interface ComparativeReportResult {
  y1: string;
  y2: string;
  rows: ComparativeMonthRow[];
  chartData: Array<Record<string, string | number>>;
  totalY1Income: number;
  totalY1Expense: number;
  totalY1Balance: number;
  totalY2Income: number;
  totalY2Expense: number;
  totalY2Balance: number;
  totalIncomeGrowth: number | null;
  totalExpenseGrowth: number | null;
  totalIncomeDiff: number;
  totalExpenseDiff: number;
  totalBalanceDiff: number;
  y1DeductionList: DeductionItem[];
  y2DeductionList: DeductionItem[];
  y1DeductionIncome: number;
  y1DeductionExpense: number;
  y1DeductionBalance: number;
  y2DeductionIncome: number;
  y2DeductionExpense: number;
  y2DeductionBalance: number;
  deductionIncomeDiff: number;
  deductionExpenseDiff: number;
  deductionBalanceDiff: number;
  consolidatedY1Income: number;
  consolidatedY1Expense: number;
  consolidatedY1Balance: number;
  consolidatedY2Income: number;
  consolidatedY2Expense: number;
  consolidatedY2Balance: number;
  consolidatedIncomeDiff: number;
  consolidatedExpenseDiff: number;
  consolidatedBalanceDiff: number;
  consolidatedIncomeGrowth: number | null;
  consolidatedExpenseGrowth: number | null;
  hasAnyDeductions: boolean;
}

/**
 * Calcula variação percentual segura entre ano atual (base) e ano anterior (comparado).
 * Retorna `null` quando a base anterior é 0 (divisão por zero) ou quando há base assimétrica incompleta.
 */
export function calculateGrowthPercentage(
  currentValue: number,
  previousValue: number,
  hasIncompleteBase = false
): number | null {
  if (hasIncompleteBase) {
    return currentValue === 0 ? 0 : null;
  }
  if (previousValue > 0) {
    return ((currentValue - previousValue) / previousValue) * 100;
  }
  return currentValue === 0 ? 0 : null;
}

export interface ComparativeParams {
  selectedYear: string;
  compareYear: string;
  allTransactions: Transaction[];
  historicalTotals: Record<string, any>;
  deductions: Record<string, DeductionItem[]>;
  accountFilter: string;
  isFiscalDec: boolean;
}

/**
 * Calcula o relatório comparativo anual (Year-over-Year) respeitando o exercício fiscal
 * (Dezembro–Novembro ou Janeiro–Dezembro), ignorando lançamentos de saldo anterior/inicial
 * e consolidando deduções de recursos de terceiros.
 */
export function buildComparativeReport({
  selectedYear,
  compareYear,
  allTransactions,
  historicalTotals,
  deductions,
  accountFilter,
  isFiscalDec,
}: ComparativeParams): ComparativeReportResult {
  const y1 = selectedYear;
  const y2 = compareYear;

  const getFiscalTotals = (yearStr: string, histKey: string, monthPrefix: string) => {
    const monthTrans = allTransactions
      .filter(t => !isOpeningBalance(t))
      .filter(t => accountFilter !== 'all' || !isInternalTransfer(t))
      .filter(t => t.date && t.date.startsWith(monthPrefix));

    const filteredByAccount = monthTrans.filter(t => {
      return accountFilter === 'all' || (t.account || 'Corrente') === accountFilter;
    });

    if (filteredByAccount.length > 0) {
      const inc = sumAmounts(filteredByAccount.filter(t => t.type === 'income').map(t => t.amount));
      const exp = sumAmounts(filteredByAccount.filter(t => t.type === 'expense').map(t => t.amount));
      return { income: inc, expense: exp, fromHistorical: false, count: filteredByAccount.length };
    }

    const histYear = historicalTotals[yearStr] || {};
    const histMonth = histYear[histKey] || { income: 0, expense: 0 };
    let histInc = parseAmount(histMonth.income);
    let histExp = parseAmount(histMonth.expense);

    if (histKey === '12' && histInc === 0 && histExp === 0 && isFiscalDec) {
      const prevYearKey = (Number(yearStr) - 1).toString();
      const prevYearTotals = historicalTotals[prevYearKey]?.['12'];
      if (prevYearTotals) {
        const pInc = parseAmount(prevYearTotals.income);
        const pExp = parseAmount(prevYearTotals.expense);
        if (pInc > 0 || pExp > 0) {
          histInc = pInc;
          histExp = pExp;
        }
      }
    }

    if (histKey === '12' && histInc === 0 && histExp === 0 && !isFiscalDec) {
      const directTrans = allTransactions
        .filter(t => !isOpeningBalance(t))
        .filter(t => accountFilter !== 'all' || !isInternalTransfer(t))
        .filter(t => t.date && t.date.startsWith(`${yearStr}-12`));
      const filteredDirect = directTrans.filter(t => {
        return accountFilter === 'all' || (t.account || 'Corrente') === accountFilter;
      });
      if (filteredDirect.length > 0) {
        const inc = sumAmounts(filteredDirect.filter(t => t.type === 'income').map(t => t.amount));
        const exp = sumAmounts(filteredDirect.filter(t => t.type === 'expense').map(t => t.amount));
        return { income: inc, expense: exp, fromHistorical: false, count: filteredDirect.length };
      }
    }

    return {
      income: histInc,
      expense: histExp,
      fromHistorical: histInc > 0 || histExp > 0,
      count: 0,
    };
  };

  let comparativeMonths: Array<{ name: string; shortName: string; histKey: string; getPrefix: (y: string) => string }> = [];

  if (isFiscalDec) {
    comparativeMonths = [
      { name: 'Dezembro (Início do Exercício)', shortName: 'Dez', histKey: '12', getPrefix: (y) => `${Number(y) - 1}-12` },
      { name: 'Janeiro', shortName: 'Jan', histKey: '1', getPrefix: (y) => `${y}-01` },
      { name: 'Fevereiro', shortName: 'Fev', histKey: '2', getPrefix: (y) => `${y}-02` },
      { name: 'Março', shortName: 'Mar', histKey: '3', getPrefix: (y) => `${y}-03` },
      { name: 'Abril', shortName: 'Abr', histKey: '4', getPrefix: (y) => `${y}-04` },
      { name: 'Maio', shortName: 'Mai', histKey: '5', getPrefix: (y) => `${y}-05` },
      { name: 'Junho', shortName: 'Jun', histKey: '6', getPrefix: (y) => `${y}-06` },
      { name: 'Julho', shortName: 'Jul', histKey: '7', getPrefix: (y) => `${y}-07` },
      { name: 'Agosto', shortName: 'Ago', histKey: '8', getPrefix: (y) => `${y}-08` },
      { name: 'Setembro', shortName: 'Set', histKey: '9', getPrefix: (y) => `${y}-09` },
      { name: 'Outubro', shortName: 'Out', histKey: '10', getPrefix: (y) => `${y}-10` },
      { name: 'Novembro', shortName: 'Nov', histKey: '11', getPrefix: (y) => `${y}-11` },
    ];
  } else {
    const calNames = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
    comparativeMonths = calNames.map((name, i) => ({
      name,
      shortName: name.slice(0, 3),
      histKey: (i + 1).toString(),
      getPrefix: (y) => `${y}-${String(i + 1).padStart(2, '0')}`,
    }));
  }

  const rows: ComparativeMonthRow[] = comparativeMonths.map((m, index) => {
    const dataY1 = getFiscalTotals(y1, m.histKey, m.getPrefix(y1));
    const dataY2 = getFiscalTotals(y2, m.histKey, m.getPrefix(y2));

    const balY1 = sumAmounts([dataY1.income, -dataY1.expense]);
    const balY2 = sumAmounts([dataY2.income, -dataY2.expense]);

    return {
      monthIdx: index + 1,
      name: m.name,
      shortName: m.shortName,
      y1Income: dataY1.income,
      y1Expense: dataY1.expense,
      y1Balance: balY1,
      y1IsHistorical: dataY1.fromHistorical,
      y2Income: dataY2.income,
      y2Expense: dataY2.expense,
      y2Balance: balY2,
      y2IsHistorical: dataY2.fromHistorical,
      incomeDiff: sumAmounts([dataY1.income, -dataY2.income]),
      incomeGrowth: calculateGrowthPercentage(dataY1.income, dataY2.income),
      expenseDiff: sumAmounts([dataY1.expense, -dataY2.expense]),
      expenseGrowth: calculateGrowthPercentage(dataY1.expense, dataY2.expense),
      balanceDiff: sumAmounts([balY1, -balY2]),
    };
  });

  const totalY1Income = sumAmounts(rows.map(r => r.y1Income));
  const totalY1Expense = sumAmounts(rows.map(r => r.y1Expense));
  const totalY1Balance = sumAmounts([totalY1Income, -totalY1Expense]);

  const totalY2Income = sumAmounts(rows.map(r => r.y2Income));
  const totalY2Expense = sumAmounts(rows.map(r => r.y2Expense));
  const totalY2Balance = sumAmounts([totalY2Income, -totalY2Expense]);

  const hasIncompleteComparativeIncome = rows.some(r => r.y1Income > 0 && r.y2Income === 0);
  const hasIncompleteComparativeExpense = rows.some(r => r.y1Expense > 0 && r.y2Expense === 0);

  const totalIncomeGrowth = calculateGrowthPercentage(totalY1Income, totalY2Income, hasIncompleteComparativeIncome);
  const totalExpenseGrowth = calculateGrowthPercentage(totalY1Expense, totalY2Expense, hasIncompleteComparativeExpense);

  const totalIncomeDiff = sumAmounts([totalY1Income, -totalY2Income]);
  const totalExpenseDiff = sumAmounts([totalY1Expense, -totalY2Expense]);
  const totalBalanceDiff = sumAmounts([totalY1Balance, -totalY2Balance]);

  const y1DeductionList = deductions[y1] || [];
  const y2DeductionList = deductions[y2] || [];

  const y1DeductionIncome = sumAmounts(y1DeductionList.map(d => d.income || 0));
  const y1DeductionExpense = sumAmounts(y1DeductionList.map(d => d.expense || 0));
  const y1DeductionBalance = sumAmounts([y1DeductionIncome, -y1DeductionExpense]);

  const y2DeductionIncome = sumAmounts(y2DeductionList.map(d => d.income || 0));
  const y2DeductionExpense = sumAmounts(y2DeductionList.map(d => d.expense || 0));
  const y2DeductionBalance = sumAmounts([y2DeductionIncome, -y2DeductionExpense]);

  const deductionIncomeDiff = sumAmounts([y1DeductionIncome, -y2DeductionIncome]);
  const deductionExpenseDiff = sumAmounts([y1DeductionExpense, -y2DeductionExpense]);
  const deductionBalanceDiff = sumAmounts([y1DeductionBalance, -y2DeductionBalance]);

  const consolidatedY1Income = sumAmounts([totalY1Income, -y1DeductionIncome]);
  const consolidatedY1Expense = sumAmounts([totalY1Expense, -y1DeductionExpense]);
  const consolidatedY1Balance = sumAmounts([consolidatedY1Income, -consolidatedY1Expense]);

  const consolidatedY2Income = sumAmounts([totalY2Income, -y2DeductionIncome]);
  const consolidatedY2Expense = sumAmounts([totalY2Expense, -y2DeductionExpense]);
  const consolidatedY2Balance = sumAmounts([consolidatedY2Income, -consolidatedY2Expense]);

  const consolidatedIncomeDiff = sumAmounts([consolidatedY1Income, -consolidatedY2Income]);
  const consolidatedExpenseDiff = sumAmounts([consolidatedY1Expense, -consolidatedY2Expense]);
  const consolidatedBalanceDiff = sumAmounts([consolidatedY1Balance, -consolidatedY2Balance]);

  const consolidatedIncomeGrowth = calculateGrowthPercentage(
    consolidatedY1Income,
    consolidatedY2Income,
    hasIncompleteComparativeIncome
  );
  const consolidatedExpenseGrowth = calculateGrowthPercentage(
    consolidatedY1Expense,
    consolidatedY2Expense,
    hasIncompleteComparativeExpense
  );

  const hasAnyDeductions =
    y1DeductionIncome > 0 || y1DeductionExpense > 0 || y2DeductionIncome > 0 || y2DeductionExpense > 0;

  const chartData = rows.map(r => ({
    name: r.shortName,
    [`Entradas ${y2}`]: r.y2Income,
    [`Entradas ${y1}`]: r.y1Income,
    [`Saídas ${y2}`]: r.y2Expense,
    [`Saídas ${y1}`]: r.y1Expense,
  }));

  return {
    y1,
    y2,
    rows,
    chartData,
    totalY1Income,
    totalY1Expense,
    totalY1Balance,
    totalY2Income,
    totalY2Expense,
    totalY2Balance,
    totalIncomeGrowth,
    totalExpenseGrowth,
    totalIncomeDiff,
    totalExpenseDiff,
    totalBalanceDiff,
    y1DeductionList,
    y2DeductionList,
    y1DeductionIncome,
    y1DeductionExpense,
    y1DeductionBalance,
    y2DeductionIncome,
    y2DeductionExpense,
    y2DeductionBalance,
    deductionIncomeDiff,
    deductionExpenseDiff,
    deductionBalanceDiff,
    consolidatedY1Income,
    consolidatedY1Expense,
    consolidatedY1Balance,
    consolidatedY2Income,
    consolidatedY2Expense,
    consolidatedY2Balance,
    consolidatedIncomeDiff,
    consolidatedExpenseDiff,
    consolidatedBalanceDiff,
    consolidatedIncomeGrowth,
    consolidatedExpenseGrowth,
    hasAnyDeductions,
  };
}
