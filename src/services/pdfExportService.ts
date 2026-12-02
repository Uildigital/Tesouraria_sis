import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { formatCurrency, formatDate } from '../lib/utils';
import { Transaction } from '../types';
import { ComparativeReportResult } from '../domain/reportsCalculator';

export interface MonthlySummaryItem {
  name: string;
  count: number;
  income: number;
  expenses: number;
  balance: number;
}

export interface ExportReportPdfParams {
  periodMode: 'month' | 'year' | 'compare';
  selectedYear: string;
  compareYear: string;
  month: string;
  isFiscalDec: boolean;
  accountFilter: string;
  churchName?: string;
  comparativeData: ComparativeReportResult | null;
  filteredTransactions: Transaction[];
  monthlySummary: MonthlySummaryItem[];
  income: number;
  expenses: number;
  balance: number;
}

/**
 * Gera e faz download do PDF financeiro com carregamento dinâmico de jsPDF e autoTable
 * (reduz drasticamente o bundle inicial da aplicação).
 */
export async function exportReportToPDF(params: ExportReportPdfParams): Promise<void> {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);

  const {
    periodMode,
    selectedYear,
    compareYear,
    month,
    isFiscalDec,
    accountFilter,
    churchName,
    comparativeData,
    filteredTransactions,
    monthlySummary,
    income,
    expenses,
    balance,
  } = params;

  const orgTitle = churchName || 'Igreja';

  // MODO COMPARATIVO
  if (periodMode === 'compare' && comparativeData) {
    const doc = new jsPDF({ orientation: 'landscape' });
    doc.setFontSize(22);
    doc.setTextColor(26, 34, 56);
    doc.text(orgTitle, 14, 20);

    doc.setFontSize(12);
    doc.setTextColor(100, 100, 100);
    doc.text(
      isFiscalDec
        ? `Relatório Comparativo de Exercício Fiscal (${selectedYear} vs ${compareYear})`
        : `Relatório Comparativo Anual - ${selectedYear} vs ${compareYear}`,
      14,
      27
    );
    doc.setFontSize(9);
    doc.setTextColor(130, 130, 130);
    doc.text(
      isFiscalDec
        ? 'Período de Apuração: 01 de Dezembro a 30 de Novembro (12 meses)'
        : 'Período de Apuração: 01 de Janeiro a 31 de Dezembro',
      14,
      32
    );
    doc.line(14, 35, 283, 35);

    const fmtGrowth = (val: number | null) =>
      val === null ? '-' : `${val >= 0 ? '+' : ''}${val.toFixed(1)}%`;
    const fmtDiff = (val: number) => `${val > 0 ? '+' : ''}${formatCurrency(val)}`;

    doc.setFontSize(9);
    doc.setTextColor(50, 50, 50);
    doc.text(
      `Total Entradas: ${selectedYear}: ${formatCurrency(comparativeData.totalY1Income)} | ${compareYear}: ${formatCurrency(comparativeData.totalY2Income)} | Dif: ${fmtDiff(comparativeData.totalIncomeDiff)} (${fmtGrowth(comparativeData.totalIncomeGrowth)})`,
      14,
      42
    );
    doc.text(
      `Total Saídas: ${selectedYear}: ${formatCurrency(comparativeData.totalY1Expense)} | ${compareYear}: ${formatCurrency(comparativeData.totalY2Expense)} | Dif: ${fmtDiff(comparativeData.totalExpenseDiff)} (${fmtGrowth(comparativeData.totalExpenseGrowth)})`,
      14,
      47
    );
    doc.setFont('helvetica', 'bold');
    doc.text(
      `Saldo Acumulado: ${selectedYear}: ${formatCurrency(comparativeData.totalY1Balance)} | ${compareYear}: ${formatCurrency(comparativeData.totalY2Balance)} | Dif: ${fmtDiff(comparativeData.totalBalanceDiff)}`,
      14,
      52
    );

    if (comparativeData.hasAnyDeductions) {
      doc.setFontSize(8.5);
      doc.setTextColor(67, 56, 202);
      doc.text(
        `(=) Líquido Consolidado da Igreja: Entradas ${selectedYear}: ${formatCurrency(comparativeData.consolidatedY1Income)} | Saídas ${selectedYear}: ${formatCurrency(comparativeData.consolidatedY1Expense)} | Saldo: ${formatCurrency(comparativeData.consolidatedY1Balance)}`,
        14,
        57
      );
    }
    doc.setFont('helvetica', 'normal');

    const compRows = comparativeData.rows.map(r => [
      r.name,
      formatCurrency(r.y2Income),
      formatCurrency(r.y1Income),
      fmtDiff(r.incomeDiff),
      fmtGrowth(r.incomeGrowth),
      formatCurrency(r.y2Expense),
      formatCurrency(r.y1Expense),
      fmtDiff(r.expenseDiff),
      fmtGrowth(r.expenseGrowth),
      formatCurrency(r.y2Balance),
      formatCurrency(r.y1Balance),
      fmtDiff(r.balanceDiff),
    ]);

    compRows.push([
      comparativeData.hasAnyDeductions ? 'TOTAL GERAL (BRUTO)' : 'TOTAL DO EXERCÍCIO',
      formatCurrency(comparativeData.totalY2Income),
      formatCurrency(comparativeData.totalY1Income),
      fmtDiff(comparativeData.totalIncomeDiff),
      fmtGrowth(comparativeData.totalIncomeGrowth),
      formatCurrency(comparativeData.totalY2Expense),
      formatCurrency(comparativeData.totalY1Expense),
      fmtDiff(comparativeData.totalExpenseDiff),
      fmtGrowth(comparativeData.totalExpenseGrowth),
      formatCurrency(comparativeData.totalY2Balance),
      formatCurrency(comparativeData.totalY1Balance),
      fmtDiff(comparativeData.totalBalanceDiff),
    ]);

    if (comparativeData.hasAnyDeductions) {
      compRows.push([
        '(-) DEDUÇÕES (TERCEIROS)',
        comparativeData.y2DeductionIncome > 0 ? `-${formatCurrency(comparativeData.y2DeductionIncome)}` : 'R$ 0,00',
        comparativeData.y1DeductionIncome > 0 ? `-${formatCurrency(comparativeData.y1DeductionIncome)}` : 'R$ 0,00',
        fmtDiff(comparativeData.deductionIncomeDiff),
        '-',
        comparativeData.y2DeductionExpense > 0 ? `-${formatCurrency(comparativeData.y2DeductionExpense)}` : 'R$ 0,00',
        comparativeData.y1DeductionExpense > 0 ? `-${formatCurrency(comparativeData.y1DeductionExpense)}` : 'R$ 0,00',
        fmtDiff(comparativeData.deductionExpenseDiff),
        '-',
        formatCurrency(comparativeData.y2DeductionBalance),
        formatCurrency(comparativeData.y1DeductionBalance),
        fmtDiff(comparativeData.deductionBalanceDiff),
      ]);

      compRows.push([
        '(=) TOTAL CONSOLIDADO (IGREJA)',
        formatCurrency(comparativeData.consolidatedY2Income),
        formatCurrency(comparativeData.consolidatedY1Income),
        fmtDiff(comparativeData.consolidatedIncomeDiff),
        fmtGrowth(comparativeData.consolidatedIncomeGrowth),
        formatCurrency(comparativeData.consolidatedY2Expense),
        formatCurrency(comparativeData.consolidatedY1Expense),
        fmtDiff(comparativeData.consolidatedExpenseDiff),
        fmtGrowth(comparativeData.consolidatedExpenseGrowth),
        formatCurrency(comparativeData.consolidatedY2Balance),
        formatCurrency(comparativeData.consolidatedY1Balance),
        fmtDiff(comparativeData.consolidatedBalanceDiff),
      ]);
    }

    autoTable(doc, {
      startY: comparativeData.hasAnyDeductions ? 62 : 57,
      head: [[
        'Mês',
        `Entr. ${compareYear}`,
        `Entr. ${selectedYear}`,
        'Dif. Entr.',
        'Var. %',
        `Saíd. ${compareYear}`,
        `Saíd. ${selectedYear}`,
        'Dif. Saíd.',
        'Var. %',
        `Saldo ${compareYear}`,
        `Saldo ${selectedYear}`,
        'Dif. Saldo',
      ]],
      body: compRows,
      headStyles: { fillColor: [26, 34, 56], textColor: [255, 255, 255] },
      alternateRowStyles: { fillColor: [248, 249, 250] },
      styles: { fontSize: 7, halign: 'center' },
      columnStyles: {
        0: { halign: 'left', fontStyle: 'bold' },
        1: { halign: 'right' },
        2: { halign: 'right' },
        3: { halign: 'right' },
        4: { halign: 'center' },
        5: { halign: 'right' },
        6: { halign: 'right' },
        7: { halign: 'right' },
        8: { halign: 'center' },
        9: { halign: 'right' },
        10: { halign: 'right' },
        11: { halign: 'right' },
      },
    });

    if (comparativeData.hasAnyDeductions) {
      const finalY = (doc as any).lastAutoTable?.finalY || 140;
      let breakdownY = finalY + 8;
      if (breakdownY > 155) {
        doc.addPage();
        breakdownY = 20;
      }

      doc.setFontSize(10);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(26, 34, 56);
      doc.text('Detalhamento de Deduções / Repasses (Recursos de Terceiros Não Operacionais)', 14, breakdownY);

      const deductionTableRows: string[][] = [];

      (comparativeData.y1DeductionList || []).forEach(item => {
        const diff = item.income - item.expense;
        deductionTableRows.push([
          `Exercício ${selectedYear}`,
          item.description,
          formatCurrency(item.income),
          formatCurrency(item.expense),
          `${diff >= 0 ? '+' : ''}${formatCurrency(diff)}`,
        ]);
      });

      (comparativeData.y2DeductionList || []).forEach(item => {
        const diff = item.income - item.expense;
        deductionTableRows.push([
          `Exercício ${compareYear}`,
          item.description,
          formatCurrency(item.income),
          formatCurrency(item.expense),
          `${diff >= 0 ? '+' : ''}${formatCurrency(diff)}`,
        ]);
      });

      autoTable(doc, {
        startY: breakdownY + 3,
        head: [['Exercício', 'Descrição / Motivo do Repasse', 'Entrada Abatida (R$)', 'Saída Abatida (R$)', 'Diferença (Entr - Saíd)']],
        body: deductionTableRows,
        headStyles: { fillColor: [67, 56, 202], textColor: [255, 255, 255] },
        alternateRowStyles: { fillColor: [248, 249, 250] },
        styles: { fontSize: 7.5 },
        columnStyles: {
          0: { halign: 'left', fontStyle: 'bold', cellWidth: 40 },
          1: { halign: 'left' },
          2: { halign: 'right', cellWidth: 38 },
          3: { halign: 'right', cellWidth: 38 },
          4: { halign: 'right', fontStyle: 'bold', cellWidth: 42 },
        },
      });
    }

    const pageCount = (doc as any).internal.getNumberOfPages();
    for (let i = 1; i <= pageCount; i++) {
      doc.setPage(i);
      doc.setFontSize(8);
      doc.setTextColor(120, 120, 120);
      doc.text(`Gerado por ChurchFinance em ${new Date().toLocaleString('pt-BR')}`, 14, 200);
      doc.text(`Página ${i} de ${pageCount}`, 260, 200);
    }

    doc.save(`Comparativo_Fiscal_${selectedYear}_vs_${compareYear}.pdf`);
    return;
  }

  // MODO MENSAL OU ANUAL REGULAR
  if (filteredTransactions.length === 0) return;

  const doc = new jsPDF();

  let periodLabel = '';
  if (periodMode === 'year') {
    periodLabel = isFiscalDec
      ? `Exercício Fiscal de ${selectedYear} (01/12/${Number(selectedYear) - 1} a 30/11/${selectedYear})`
      : `Consolidado Anual - ${selectedYear}`;
  } else {
    const [yearNum, monthNum] = month.split('-').map(Number);
    periodLabel = format(new Date(yearNum, monthNum - 1, 1), 'MMMM yyyy', { locale: ptBR });
    periodLabel = periodLabel.charAt(0).toUpperCase() + periodLabel.slice(1);
  }

  doc.setFontSize(22);
  doc.setTextColor(26, 34, 56);
  doc.text(orgTitle, 14, 22);

  doc.setFontSize(12);
  doc.setTextColor(100, 100, 100);
  doc.text(`Balancete Financeiro - ${periodLabel}`, 14, 30);
  if (accountFilter !== 'all') {
    doc.setFontSize(10);
    doc.text(`Conta: ${accountFilter}`, 14, 36);
    doc.line(14, 38, 196, 38);
  } else {
    doc.line(14, 35, 196, 35);
  }

  doc.setFontSize(10);
  doc.text(`Total de Entradas: ${formatCurrency(income)}`, 14, 45);
  doc.text(`Total de Saídas: ${formatCurrency(expenses)}`, 14, 50);
  doc.setFont('helvetica', 'bold');
  doc.text(`Saldo do Período: ${formatCurrency(balance)}`, 14, 55);
  doc.setFont('helvetica', 'normal');

  let currentY = accountFilter !== 'all' ? 68 : 64;

  if (periodMode === 'year') {
    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(26, 34, 56);
    doc.text(isFiscalDec ? 'Resumo Mês a Mês (Dezembro a Novembro)' : 'Resumo Mês a Mês do Ano', 14, currentY);
    doc.setFont('helvetica', 'normal');

    const monthlyRows = monthlySummary.map(m => [
      m.name,
      m.count.toString(),
      formatCurrency(m.income),
      formatCurrency(m.expenses),
      formatCurrency(m.balance),
    ]);

    autoTable(doc, {
      startY: currentY + 3,
      head: [['Mês', 'Lançamentos', 'Entradas', 'Saídas', 'Saldo']],
      body: monthlyRows,
      headStyles: { fillColor: [38, 48, 68], textColor: [255, 255, 255] },
      alternateRowStyles: { fillColor: [248, 249, 250] },
      margin: { top: 20 },
      styles: { fontSize: 8 },
    });

    currentY = (doc as any).lastAutoTable.finalY + 12;

    if (currentY > 230) {
      doc.addPage();
      currentY = 20;
    }

    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(26, 34, 56);
    doc.text(`Lançamentos Detalhados (${filteredTransactions.length})`, 14, currentY);
    doc.setFont('helvetica', 'normal');
    currentY += 4;
  }

  const tableData = filteredTransactions.map(t => [
    formatDate(t.date),
    t.description,
    t.account || 'Corrente',
    t.category?.name || '-',
    t.type === 'income' ? 'Entrada' : 'Saída',
    formatCurrency(t.amount),
  ]);

  autoTable(doc, {
    startY: currentY,
    head: [['Data', 'Descrição', 'Conta', 'Categoria', 'Tipo', 'Valor']],
    body: tableData,
    headStyles: { fillColor: [26, 34, 56], textColor: [255, 255, 255] },
    alternateRowStyles: { fillColor: [248, 249, 250] },
    margin: { top: 20 },
    styles: { fontSize: 8 },
  });

  const pageCount = (doc as any).internal.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(120, 120, 120);
    doc.text(`Gerado por ChurchFinance em ${new Date().toLocaleString('pt-BR')}`, 14, 285);
    doc.text(`Página ${i} de ${pageCount}`, 180, 285);
  }

  const fileName = periodMode === 'year'
    ? isFiscalDec
      ? `Balancete_Exercicio_Fiscal_${selectedYear}.pdf`
      : `Balancete_Anual_${selectedYear}.pdf`
    : `Balancete_${month}.pdf`;
  doc.save(fileName);
}
