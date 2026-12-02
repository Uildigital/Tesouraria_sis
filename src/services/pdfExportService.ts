import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { formatCurrency, formatDate, parseAmount } from '../lib/utils';
import { Category, Transaction } from '../types';
import { ComparativeReportResult, DeductionItem } from '../domain/reportsCalculator';
import { getFiscalYearRange, isInternalTransfer, isOpeningBalance, sumAmounts, sumSignedTransactions } from '../domain/finance';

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

// ============================================================================
// APRESENTAÇÃO ASSEMBLEIA GERAL (SLIDES PAISAGEM NO PADRÃO VERDE IPB)
// ============================================================================

export interface ExportAssemblyPresentationParams {
  selectedYear: string;
  compareYear: string;
  isFiscalDec: boolean;
  churchName?: string;
  logoUrl?: string;
  allTransactions: Transaction[];
  categories: Category[];
  deductionsForYear: DeductionItem[];
  comparativeData?: ComparativeReportResult | null;
}

interface LoadedImageInfo {
  dataUrl: string;
  width: number;
  height: number;
  format: 'PNG' | 'JPEG';
}

async function loadImageAsDataUrl(url?: string): Promise<LoadedImageInfo | null> {
  if (!url) return null;
  try {
    const response = await fetch(url, { mode: 'cors' });
    if (!response.ok) return null;
    const blob = await response.blob();

    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(String(reader.result || ''));
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });

    const dims = await new Promise<{ width: number; height: number }>((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ width: img.naturalWidth || 1, height: img.naturalHeight || 1 });
      img.onerror = () => resolve({ width: 1, height: 1 });
      img.src = dataUrl;
    });

    const format: 'PNG' | 'JPEG' = blob.type.includes('jpeg') || blob.type.includes('jpg') ? 'JPEG' : 'PNG';
    return { dataUrl, width: dims.width, height: dims.height, format };
  } catch {
    return null;
  }
}

function formatNumberBR(value: number): string {
  return new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export async function exportAssemblyPresentationPDF(params: ExportAssemblyPresentationParams): Promise<void> {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);

  const {
    selectedYear,
    compareYear,
    isFiscalDec,
    churchName,
    logoUrl,
    allTransactions,
    categories,
    deductionsForYear,
    comparativeData,
  } = params;

  const yearNum = Number(selectedYear);
  const { startDate, endDate } = getFiscalYearRange(yearNum, isFiscalDec ? '12' : '1');
  const periodBanner = isFiscalDec
    ? `(DEZEMBRO ${yearNum - 1} / NOVEMBRO ${yearNum})`
    : `(JANEIRO ${yearNum} / DEZEMBRO ${yearNum})`;
  const periodBannerDash = isFiscalDec
    ? `(DEZEMBRO/${yearNum - 1} – NOVEMBRO/${yearNum})`
    : `(JANEIRO/${yearNum} – DEZEMBRO/${yearNum})`;

  const rawOrgName = (churchName || '').trim();
  const displayChurchTitle =
    !rawOrgName || /ipcf|churchfinance/i.test(rawOrgName)
      ? 'IGREJA PRESBITERIANA CASTELO FORTE'
      : rawOrgName.toUpperCase();

  // Paleta oficial verde IPB
  const COLOR_IPB_DARK: [number, number, number] = [20, 83, 45];       // #14532D (títulos)
  const COLOR_TABLE_HEAD: [number, number, number] = [59, 91, 43];     // #3B5B2B (cabeçalho escuro)
  const COLOR_TABLE_SUB: [number, number, number] = [83, 129, 53];     // #538135 (subcabeçalho verde médio)
  const COLOR_TABLE_LIGHT: [number, number, number] = [197, 224, 180]; // #C5E0B4 (linhas claras)
  const COLOR_TABLE_ALT: [number, number, number] = [226, 239, 218];   // #E2EFDA (linhas alternadas)
  const COLOR_BORDER: [number, number, number] = [83, 129, 53];
  const COLOR_RED: [number, number, number] = [192, 0, 0];
  const COLOR_TEXT: [number, number, number] = [31, 41, 55];

  // Carrega logo oficial sem distorção
  const logoInfo = await loadImageAsDataUrl(logoUrl);

  // Calcula dados reais do exercício (sem transferências internas e sem saldo anterior nos fluxos operacionais)
  const prevTransactions = allTransactions.filter(t => t.date && t.date < startDate);
  const saldoAnterior = sumSignedTransactions(prevTransactions);

  const fiscalOperationalTx = allTransactions.filter(
    t =>
      t.date &&
      t.date >= startDate &&
      t.date <= endDate &&
      !isOpeningBalance(t) &&
      !isInternalTransfer(t)
  );

  const totalReceitas = sumAmounts(
    fiscalOperationalTx.filter(t => t.type === 'income').map(t => t.amount)
  );
  const totalDespesas = sumAmounts(
    fiscalOperationalTx.filter(t => t.type === 'expense').map(t => t.amount)
  );
  const resultadoPeriodo = sumAmounts([totalReceitas, -totalDespesas]);
  const saldoFinal = sumAmounts([saldoAnterior, resultadoPeriodo]);

  // Agrupamento de despesas por Categoria Pai + Subcategorias reais do exercício
  const catMap = new Map<string, Category>(categories.map(c => [c.id, c]));
  const getRootCategory = (catId?: string): Category | undefined => {
    if (!catId) return undefined;
    let curr = catMap.get(catId);
    let guard = 0;
    while (curr && curr.parent_id && catMap.has(curr.parent_id) && guard++ < 10) {
      curr = catMap.get(curr.parent_id);
    }
    return curr;
  };

  interface ExpenseGroup {
    name: string;
    total: number;
    subs: Map<string, number>;
  }

  const groupMap = new Map<string, ExpenseGroup>();
  for (const t of fiscalOperationalTx.filter(tx => tx.type === 'expense')) {
    const leaf = catMap.get(t.category_id) || t.category;
    const root = getRootCategory(t.category_id) || leaf;
    const rootName = (root?.name || 'Outras Despesas').trim();
    const subName = (leaf?.name || rootName).trim();

    if (!groupMap.has(rootName)) {
      groupMap.set(rootName, { name: rootName, total: 0, subs: new Map() });
    }
    const group = groupMap.get(rootName)!;
    group.total = sumAmounts([group.total, t.amount]);
    group.subs.set(subName, sumAmounts([group.subs.get(subName) || 0, t.amount]));
  }

  const expenseGroups = Array.from(groupMap.values()).sort((a, b) => b.total - a.total);

  // Documento em paisagem A4 (297 x 210 mm — formato de slide widescreen limpo)
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();   // 297
  const pageH = doc.internal.pageSize.getHeight();  // 210

  const drawCornerLogo = (maxW = 46, maxH = 34, xRight = pageW - 14, yTop = 10) => {
    if (!logoInfo) return;
    const ratio = logoInfo.width / logoInfo.height;
    let w = maxW;
    let h = w / ratio;
    if (h > maxH) {
      h = maxH;
      w = h * ratio;
    }
    doc.addImage(logoInfo.dataUrl, logoInfo.format, xRight - w, yTop, w, h);
  };

  const drawSlideFooter = (slideNum: number) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(140, 140, 140);
    doc.text(`${displayChurchTitle} · Exercício ${selectedYear}`, 14, pageH - 7);
    doc.text(`${slideNum}`, pageW - 14, pageH - 7, { align: 'right' });
  };

  // ==========================================
  // SLIDE 1 — CAPA
  // ==========================================
  if (logoInfo) {
    const ratio = logoInfo.width / logoInfo.height;
    let w = 88;
    let h = w / ratio;
    if (h > 78) {
      h = 78;
      w = h * ratio;
    }
    doc.addImage(logoInfo.dataUrl, logoInfo.format, (pageW - w) / 2, 26, w, h);
  } else {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(26);
    doc.setTextColor(...COLOR_IPB_DARK);
    doc.text('IGREJA PRESBITERIANA DO BRASIL', pageW / 2, 72, { align: 'center' });
  }

  // Linha decorativa verde IPB
  doc.setDrawColor(...COLOR_IPB_DARK);
  doc.setLineWidth(1.2);
  doc.line(58, 122, pageW - 58, 122);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(...COLOR_IPB_DARK);
  doc.text(`BALANCETE FINANCEIRO ${displayChurchTitle}`, pageW / 2, 142, { align: 'center' });

  doc.setFontSize(15);
  doc.setTextColor(...COLOR_TABLE_HEAD);
  doc.text(periodBanner, pageW / 2, 155, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(115, 115, 115);
  doc.text('Prestação de Contas Oficial — Assembleia Geral', pageW / 2, 174, { align: 'center' });

  // ==========================================
  // SLIDES 2 e 3 — COMPOSIÇÃO DOS GRUPOS DE DESPESAS (LAYOUT FLUIDO EM 2 COLUNAS)
  // ==========================================
  const colX = [18, 156];
  const colWidth = 124;
  const maxY = pageH - 16;

  // Calcula altura real (em mm) de um bloco de categoria com fonte grande legível para projeção
  const measureGroupBlock = (group: ExpenseGroup) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(17);
    const titleLines = doc.splitTextToSize(`${group.name}:`, colWidth);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(12.5);
    const subEntries = Array.from(group.subs.entries()).sort((a, b) => b[1] - a[1]);
    const bulletBlocks = subEntries.map(([subName]) => doc.splitTextToSize(`•  ${subName}`, colWidth - 4));

    const titleHeight = titleLines.length * 7.2 + 3.5;
    const bulletsHeight = bulletBlocks.reduce((acc, lines) => acc + lines.length * 6.0 + 1.0, 0);
    return {
      titleLines,
      bulletBlocks,
      totalHeight: titleHeight + bulletsHeight + 10,
    };
  };

  interface PlacedGroup {
    group: ExpenseGroup;
    col: number;
    y: number;
    measured: ReturnType<typeof measureGroupBlock>;
  }

  // Distribui os grupos automaticamente em páginas com 2 colunas balanceadas sem cortar subitens
  const compositionPages: PlacedGroup[][] = [];
  let currentPlaced: PlacedGroup[] = [];
  let colY = [34, 46]; // Coluna direita inicia um pouco abaixo para respeitar a logo do canto superior direito

  for (const group of expenseGroups) {
    const measured = measureGroupBlock(group);

    // Escolhe a coluna com menor altura ocupada que comporte o bloco inteiro
    const fitsLeft = colY[0] + measured.totalHeight <= maxY;
    const fitsRight = colY[1] + measured.totalHeight <= maxY;

    let chosenCol: number | null = null;
    if (fitsLeft && fitsRight) {
      chosenCol = colY[0] <= colY[1] ? 0 : 1;
    } else if (fitsLeft) {
      chosenCol = 0;
    } else if (fitsRight) {
      chosenCol = 1;
    }

    if (chosenCol === null) {
      // Fecha página atual e inicia nova página de composição
      if (currentPlaced.length > 0) {
        compositionPages.push(currentPlaced);
      }
      currentPlaced = [];
      colY = [34, 46];
      chosenCol = 0;
    }

    currentPlaced.push({
      group,
      col: chosenCol,
      y: colY[chosenCol],
      measured,
    });
    colY[chosenCol] += measured.totalHeight;
  }
  if (currentPlaced.length > 0) {
    compositionPages.push(currentPlaced);
  }

  // Renderiza cada página de composição com espaçamento equilibrado e 100% dos itens visíveis
  compositionPages.forEach((items, pageIdx) => {
    doc.addPage();
    drawCornerLogo(40, 28, pageW - 14, 9);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(100, 120, 100);
    doc.text(
      `COMPOSIÇÃO DAS DESPESAS — EXERCÍCIO ${selectedYear} (${pageIdx + 1}/${compositionPages.length})`,
      18,
      18
    );

    // Centraliza verticalmente cada coluna se sobrar bastante espaço na página
    for (const c of [0, 1]) {
      const colItems = items.filter(it => it.col === c);
      if (colItems.length === 0) continue;
      const topLimit = c === 0 ? 34 : 46;
      const usedHeight = colItems.reduce((acc, it) => acc + it.measured.totalHeight, 0) - 10;
      const availHeight = maxY - topLimit;
      const extraGap = colItems.length > 1 ? Math.min(18, Math.max(0, (availHeight - usedHeight) / (colItems.length + 1))) : 0;
      const startOffset = colItems.length === 1 ? Math.min(22, Math.max(0, (availHeight - usedHeight) / 3)) : extraGap * 0.4;

      let cursorY = topLimit + startOffset;
      const x = colX[c];

      for (const item of colItems) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(17);
        doc.setTextColor(...COLOR_IPB_DARK);
        doc.text(item.measured.titleLines, x, cursorY);

        cursorY += item.measured.titleLines.length * 7.2 + 3.5;

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(12.5);
        doc.setTextColor(...COLOR_IPB_DARK);

        for (const bulletLines of item.measured.bulletBlocks) {
          doc.text(bulletLines, x + 4, cursorY);
          cursorY += bulletLines.length * 6.0 + 1.0;
        }

        cursorY += 10 + extraGap;
      }
    }
  });

  // ==========================================
  // SLIDE 4 — BALANCETE FINANCEIRO (100% EM UMA ÚNICA PÁGINA)
  // ==========================================
  doc.addPage();
  drawCornerLogo(36, 25, pageW - 14, 7);

  const balanceteBody: any[] = [
    [
      { content: 'RECEITAS', styles: { fontStyle: 'bold', halign: 'center' } },
      { content: formatNumberBR(totalReceitas), styles: { halign: 'center' } },
      { content: formatNumberBR(totalReceitas / 12), styles: { halign: 'center' } },
    ],
    [
      { content: 'DESPESAS', styles: { fontStyle: 'bold', halign: 'center' } },
      { content: formatNumberBR(totalDespesas), styles: { halign: 'center' } },
      { content: formatNumberBR(totalDespesas / 12), styles: { halign: 'center' } },
    ],
    [
      { content: 'RECEITAS - DESPESAS', styles: { fontStyle: 'bold', halign: 'center' } },
      {
        content: formatNumberBR(resultadoPeriodo),
        styles: {
          fontStyle: 'bold',
          halign: 'center',
          textColor: resultadoPeriodo < 0 ? COLOR_RED : COLOR_IPB_DARK,
        },
      },
      {
        content: formatNumberBR(resultadoPeriodo / 12),
        styles: {
          fontStyle: 'bold',
          halign: 'center',
          textColor: resultadoPeriodo < 0 ? COLOR_RED : COLOR_IPB_DARK,
        },
      },
    ],
    [
      {
        content: 'DESPESAS POR GRUPO',
        colSpan: 3,
        styles: {
          fontStyle: 'bold',
          halign: 'center',
          fillColor: COLOR_TABLE_SUB,
          textColor: [255, 255, 255],
        },
      },
    ],
    ...expenseGroups.map((g, i) => [
      {
        content: g.name.toUpperCase(),
        styles: { halign: 'center', fillColor: i % 2 === 0 ? COLOR_TABLE_ALT : COLOR_TABLE_LIGHT },
      },
      {
        content: formatNumberBR(g.total),
        styles: { halign: 'center', fillColor: i % 2 === 0 ? COLOR_TABLE_ALT : COLOR_TABLE_LIGHT },
      },
      {
        content: formatNumberBR(g.total / 12),
        styles: { halign: 'center', fillColor: i % 2 === 0 ? COLOR_TABLE_ALT : COLOR_TABLE_LIGHT },
      },
    ]),
    [
      { content: 'TOTAL', styles: { fontStyle: 'bold', halign: 'center', fillColor: COLOR_TABLE_SUB, textColor: [255, 255, 255] } },
      { content: formatNumberBR(totalDespesas), styles: { fontStyle: 'bold', halign: 'center', fillColor: COLOR_TABLE_SUB, textColor: [255, 255, 255] } },
      { content: formatNumberBR(totalDespesas / 12), styles: { fontStyle: 'bold', halign: 'center', fillColor: COLOR_TABLE_SUB, textColor: [255, 255, 255] } },
    ],
  ];

  // Escala dinâmica de fonte e padding para garantir que TODA a tabela + TOTAL caiba em 1 única página
  const totalRowsCount = balanceteBody.length;
  const balFontSize = totalRowsCount >= 16 ? 9.5 : totalRowsCount >= 13 ? 10 : 11;
  const balCellPad = totalRowsCount >= 16 ? 2.1 : totalRowsCount >= 13 ? 2.5 : 3.2;

  autoTable(doc, {
    startY: 34,
    margin: { left: 20, right: 20, bottom: 12 },
    head: [
      [
        {
          content: `BALANCETE FINANCEIRO ${displayChurchTitle}\n${periodBannerDash}`,
          colSpan: 3,
          styles: {
            fillColor: COLOR_TABLE_HEAD,
            textColor: [255, 255, 255],
            fontSize: 11.5,
            fontStyle: 'bold',
            halign: 'center',
            cellPadding: 3.2,
          },
        },
      ],
      [
        { content: 'DESCRIÇÃO', styles: { fillColor: COLOR_TABLE_LIGHT, textColor: COLOR_TEXT, fontStyle: 'bold', halign: 'center', cellPadding: balCellPad } },
        { content: 'TOTAL (R$)', styles: { fillColor: COLOR_TABLE_LIGHT, textColor: COLOR_TEXT, fontStyle: 'bold', halign: 'center', cellPadding: balCellPad } },
        { content: 'MÉDIA/MENSAL (R$)', styles: { fillColor: COLOR_TABLE_LIGHT, textColor: COLOR_TEXT, fontStyle: 'bold', halign: 'center', cellPadding: balCellPad } },
      ],
    ],
    body: balanceteBody,
    theme: 'grid',
    styles: {
      fontSize: balFontSize,
      cellPadding: balCellPad,
      lineColor: COLOR_BORDER,
      lineWidth: 0.35,
      textColor: COLOR_TEXT,
      fillColor: COLOR_TABLE_ALT,
    },
    columnStyles: {
      0: { cellWidth: 131 },
      1: { cellWidth: 63 },
      2: { cellWidth: 63 },
    },
  });

  // ==========================================
  // SLIDE 5 — QUADRO RESUMO DE CAIXA
  // ==========================================
  doc.addPage();
  drawCornerLogo(44, 32);

  autoTable(doc, {
    startY: 62,
    margin: { left: 28, right: 28 },
    head: [
      [
        {
          content: 'RESUMO',
          colSpan: 3,
          styles: {
            fillColor: COLOR_TABLE_HEAD,
            textColor: [255, 255, 255],
            fontSize: 14,
            fontStyle: 'bold',
            halign: 'center',
            cellPadding: 5,
          },
        },
      ],
      [
        { content: 'DESCRIÇÃO', styles: { fillColor: COLOR_TABLE_SUB, textColor: [255, 255, 255], fontStyle: 'bold', halign: 'center', cellPadding: 4.5 } },
        { content: 'ANUAL (R$)', styles: { fillColor: COLOR_TABLE_SUB, textColor: [255, 255, 255], fontStyle: 'bold', halign: 'center', cellPadding: 4.5 } },
        { content: 'MÉDIA (R$)', styles: { fillColor: COLOR_TABLE_SUB, textColor: [255, 255, 255], fontStyle: 'bold', halign: 'center', cellPadding: 4.5 } },
      ],
    ],
    body: [
      [
        { content: 'SALDO ANTERIOR', styles: { halign: 'center', fillColor: COLOR_TABLE_LIGHT } },
        { content: formatNumberBR(saldoAnterior), styles: { halign: 'center', fillColor: COLOR_TABLE_LIGHT } },
        { content: '-', styles: { halign: 'center', fillColor: COLOR_TABLE_LIGHT } },
      ],
      [
        { content: 'RECEITAS', styles: { halign: 'center', fillColor: COLOR_TABLE_ALT } },
        { content: formatNumberBR(totalReceitas), styles: { halign: 'center', fillColor: COLOR_TABLE_ALT } },
        { content: formatNumberBR(totalReceitas / 12), styles: { halign: 'center', fillColor: COLOR_TABLE_ALT } },
      ],
      [
        { content: 'DESPESAS', styles: { halign: 'center', fillColor: COLOR_TABLE_LIGHT } },
        { content: formatNumberBR(totalDespesas), styles: { halign: 'center', fillColor: COLOR_TABLE_LIGHT } },
        { content: formatNumberBR(totalDespesas / 12), styles: { halign: 'center', fillColor: COLOR_TABLE_LIGHT } },
      ],
      [
        { content: 'RECEITAS - DESPESAS', styles: { halign: 'center', fontStyle: 'bold', fillColor: COLOR_TABLE_ALT } },
        {
          content: formatNumberBR(resultadoPeriodo),
          styles: {
            halign: 'center',
            fontStyle: 'bold',
            fillColor: COLOR_TABLE_ALT,
            textColor: resultadoPeriodo < 0 ? COLOR_RED : COLOR_IPB_DARK,
          },
        },
        {
          content: formatNumberBR(resultadoPeriodo / 12),
          styles: {
            halign: 'center',
            fontStyle: 'bold',
            fillColor: COLOR_TABLE_ALT,
            textColor: resultadoPeriodo < 0 ? COLOR_RED : COLOR_IPB_DARK,
          },
        },
      ],
      [
        { content: 'SALDO ANT + RECEITAS - DESPESAS', styles: { halign: 'center', fontStyle: 'bold', fillColor: COLOR_TABLE_LIGHT } },
        {
          content: formatNumberBR(saldoFinal),
          styles: {
            halign: 'center',
            fontStyle: 'bold',
            fillColor: COLOR_TABLE_LIGHT,
            textColor: saldoFinal < 0 ? COLOR_RED : COLOR_IPB_DARK,
          },
        },
        { content: '-', styles: { halign: 'center', fillColor: COLOR_TABLE_LIGHT } },
      ],
    ],
    theme: 'grid',
    styles: {
      fontSize: 12.5,
      cellPadding: 5,
      lineColor: COLOR_BORDER,
      lineWidth: 0.4,
      textColor: COLOR_TEXT,
    },
    columnStyles: {
      0: { cellWidth: 127 },
      1: { cellWidth: 57 },
      2: { cellWidth: 57 },
    },
  });

  // ==========================================
  // SLIDE 6 — RECURSOS DE TERCEIROS (LÍQUIDO DA IGREJA) & COMPARATIVO ANUAL
  // ==========================================
  const dedInc = sumAmounts((deductionsForYear || []).map(d => parseAmount(d.income)));
  const dedExp = sumAmounts((deductionsForYear || []).map(d => parseAmount(d.expense)));
  const hasDeds = dedInc > 0 || dedExp > 0 || (deductionsForYear && deductionsForYear.length > 0);
  const liqReceitas = sumAmounts([totalReceitas, -dedInc]);
  const liqDespesas = sumAmounts([totalDespesas, -dedExp]);
  const liqResultado = sumAmounts([liqReceitas, -liqDespesas]);

  if (hasDeds || comparativeData) {
    doc.addPage();
    drawCornerLogo(40, 28);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.setTextColor(...COLOR_IPB_DARK);
    doc.text(`RECURSOS PRÓPRIOS DA IGREJA & COMPARATIVO (${selectedYear} vs ${compareYear})`, 18, 22);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(95, 105, 95);
    doc.text(
      'Separação entre movimentação geral (bruta) e recursos de terceiros transitados pela conta da igreja (Ofertas Destino Específico).',
      18,
      29
    );

    autoTable(doc, {
      startY: 36,
      margin: { left: 18, right: 18 },
      head: [
        [
          { content: `APURAÇÃO CONSOLIDADA — EXERCÍCIO ${selectedYear}`, styles: { fillColor: COLOR_TABLE_HEAD, textColor: [255, 255, 255], fontStyle: 'bold', halign: 'left' } },
          { content: 'RECEITAS (R$)', styles: { fillColor: COLOR_TABLE_HEAD, textColor: [255, 255, 255], fontStyle: 'bold', halign: 'right' } },
          { content: 'DESPESAS (R$)', styles: { fillColor: COLOR_TABLE_HEAD, textColor: [255, 255, 255], fontStyle: 'bold', halign: 'right' } },
          { content: 'RESULTADO (R$)', styles: { fillColor: COLOR_TABLE_HEAD, textColor: [255, 255, 255], fontStyle: 'bold', halign: 'right' } },
        ],
      ],
      body: [
        [
          { content: 'Movimentação Geral (Bruta)', styles: { fillColor: COLOR_TABLE_ALT } },
          { content: formatCurrency(totalReceitas), styles: { halign: 'right', fillColor: COLOR_TABLE_ALT } },
          { content: formatCurrency(totalDespesas), styles: { halign: 'right', fillColor: COLOR_TABLE_ALT } },
          {
            content: formatCurrency(resultadoPeriodo),
            styles: { halign: 'right', fontStyle: 'bold', fillColor: COLOR_TABLE_ALT, textColor: resultadoPeriodo < 0 ? COLOR_RED : COLOR_IPB_DARK },
          },
        ],
        [
          { content: '(-) Recursos de Terceiros / Ofertas Destino Específico', styles: { fillColor: COLOR_TABLE_LIGHT } },
          { content: `- ${formatCurrency(dedInc)}`, styles: { halign: 'right', fillColor: COLOR_TABLE_LIGHT } },
          { content: `- ${formatCurrency(dedExp)}`, styles: { halign: 'right', fillColor: COLOR_TABLE_LIGHT } },
          { content: formatCurrency(sumAmounts([dedInc, -dedExp])), styles: { halign: 'right', fillColor: COLOR_TABLE_LIGHT } },
        ],
        [
          { content: '(=) RECURSOS PRÓPRIOS DA IGREJA (LÍQUIDO)', styles: { fontStyle: 'bold', fillColor: COLOR_TABLE_SUB, textColor: [255, 255, 255] } },
          { content: formatCurrency(liqReceitas), styles: { halign: 'right', fontStyle: 'bold', fillColor: COLOR_TABLE_SUB, textColor: [255, 255, 255] } },
          { content: formatCurrency(liqDespesas), styles: { halign: 'right', fontStyle: 'bold', fillColor: COLOR_TABLE_SUB, textColor: [255, 255, 255] } },
          { content: formatCurrency(liqResultado), styles: { halign: 'right', fontStyle: 'bold', fillColor: COLOR_TABLE_SUB, textColor: [255, 255, 255] } },
        ],
      ],
      theme: 'grid',
      styles: { fontSize: 10, cellPadding: 3.5, lineColor: COLOR_BORDER, lineWidth: 0.35, textColor: COLOR_TEXT },
    });

    let nextY = ((doc as any).lastAutoTable?.finalY || 92) + 8;

    if (deductionsForYear && deductionsForYear.length > 0) {
      autoTable(doc, {
        startY: nextY,
        margin: { left: 18, right: 18 },
        head: [[
          { content: `DETALHAMENTO DOS REPASSES DE TERCEIROS (${selectedYear})`, styles: { fillColor: COLOR_TABLE_HEAD, textColor: [255, 255, 255], fontStyle: 'bold', halign: 'left' } },
          { content: 'ENTRADA (R$)', styles: { fillColor: COLOR_TABLE_HEAD, textColor: [255, 255, 255], fontStyle: 'bold', halign: 'right' } },
          { content: 'SAÍDA (R$)', styles: { fillColor: COLOR_TABLE_HEAD, textColor: [255, 255, 255], fontStyle: 'bold', halign: 'right' } },
          { content: 'DIFERENÇA (R$)', styles: { fillColor: COLOR_TABLE_HEAD, textColor: [255, 255, 255], fontStyle: 'bold', halign: 'right' } },
        ]],
        body: deductionsForYear.map((item, idx) => {
          const diff = sumAmounts([item.income, -item.expense]);
          const bg = idx % 2 === 0 ? COLOR_TABLE_ALT : COLOR_TABLE_LIGHT;
          return [
            { content: item.description, styles: { fillColor: bg } },
            { content: formatCurrency(item.income), styles: { halign: 'right', fillColor: bg } },
            { content: formatCurrency(item.expense), styles: { halign: 'right', fillColor: bg } },
            { content: `${diff > 0 ? '+' : ''}${formatCurrency(diff)}`, styles: { halign: 'right', fontStyle: 'bold', fillColor: bg } },
          ];
        }),
        theme: 'grid',
        styles: { fontSize: 9, cellPadding: 2.6, lineColor: COLOR_BORDER, lineWidth: 0.3, textColor: COLOR_TEXT },
      });
      nextY = ((doc as any).lastAutoTable?.finalY || nextY + 40) + 7;
    }

    if (comparativeData && nextY < 176) {
      const fmtVar = (val: number | null) =>
        val === null ? '-' : `${val >= 0 ? '+' : ''}${val.toFixed(1)}%`;

      autoTable(doc, {
        startY: nextY,
        margin: { left: 18, right: 18 },
        head: [[
          { content: `COMPARATIVO ANUAL (${selectedYear} vs ${compareYear})`, styles: { fillColor: COLOR_TABLE_HEAD, textColor: [255, 255, 255], fontStyle: 'bold', halign: 'left' } },
          { content: `EXERCÍCIO ${compareYear}`, styles: { fillColor: COLOR_TABLE_HEAD, textColor: [255, 255, 255], fontStyle: 'bold', halign: 'right' } },
          { content: `EXERCÍCIO ${selectedYear}`, styles: { fillColor: COLOR_TABLE_HEAD, textColor: [255, 255, 255], fontStyle: 'bold', halign: 'right' } },
          { content: 'VARIAÇÃO', styles: { fillColor: COLOR_TABLE_HEAD, textColor: [255, 255, 255], fontStyle: 'bold', halign: 'center' } },
        ]],
        body: [
          [
            { content: 'Receitas (Brutas)', styles: { fillColor: COLOR_TABLE_ALT } },
            { content: formatCurrency(comparativeData.totalY2Income), styles: { halign: 'right', fillColor: COLOR_TABLE_ALT } },
            { content: formatCurrency(comparativeData.totalY1Income), styles: { halign: 'right', fillColor: COLOR_TABLE_ALT } },
            { content: fmtVar(comparativeData.totalIncomeGrowth), styles: { halign: 'center', fontStyle: 'bold', fillColor: COLOR_TABLE_ALT } },
          ],
          [
            { content: 'Despesas (Brutas)', styles: { fillColor: COLOR_TABLE_LIGHT } },
            { content: formatCurrency(comparativeData.totalY2Expense), styles: { halign: 'right', fillColor: COLOR_TABLE_LIGHT } },
            { content: formatCurrency(comparativeData.totalY1Expense), styles: { halign: 'right', fillColor: COLOR_TABLE_LIGHT } },
            { content: fmtVar(comparativeData.totalExpenseGrowth), styles: { halign: 'center', fontStyle: 'bold', fillColor: COLOR_TABLE_LIGHT } },
          ],
        ],
        theme: 'grid',
        styles: { fontSize: 9, cellPadding: 2.6, lineColor: COLOR_BORDER, lineWidth: 0.3, textColor: COLOR_TEXT },
      });
    }
  }

  // ==========================================
  // SLIDE FINAL — VERSÍCULO DE ENCERRAMENTO
  // ==========================================
  doc.addPage();
  drawCornerLogo(50, 36);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(19);
  doc.setTextColor(25, 25, 25);

  const versePart1 =
    'Tudo quanto fizerdes, fazei-o de todo o coração, como para o Senhor e não para homens, cientes de que recebereis do Senhor a recompensa da herança.';
  const verseLines = doc.splitTextToSize(versePart1, 148);
  doc.text(verseLines, 66, 76);

  const afterPart1Y = 76 + verseLines.length * 9.5 + 3;
  doc.setFont('helvetica', 'bolditalic');
  doc.setFontSize(19);
  doc.setTextColor(...COLOR_IPB_DARK);
  doc.text('A Cristo, o Senhor, é que estais servindo;', 66, afterPart1Y);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(29, 78, 216);
  doc.text('Colossenses 3:23,24', 66, afterPart1Y + 22);

  // Rodapé discreto em todos os slides internos (exceto capa)
  const totalPages = (doc as any).internal.getNumberOfPages();
  for (let i = 2; i <= totalPages; i++) {
    doc.setPage(i);
    drawSlideFooter(i);
  }

  doc.save(`Apresentacao_Assembleia_${selectedYear}.pdf`);
}
