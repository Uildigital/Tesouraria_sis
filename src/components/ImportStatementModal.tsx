import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useEscapeKey } from '../hooks/useEscapeKey';
import {
  X,
  Upload,
  FileSpreadsheet,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  ArrowUpRight,
  ArrowDownRight,
  Loader2,
  Check,
  RefreshCw,
  Info,
} from 'lucide-react';
import { toast } from 'sonner';
import { Category, Transaction, TransactionType } from '../types';
import { apiService } from '../services/apiService';
import {
  CategorySuggestion,
  DuplicateMatch,
  ParsedBankStatement,
  detectDuplicateTransaction,
  parseBankStatement,
  suggestCategoryForEntry,
} from '../domain/bankStatementParser';
import { sumAmounts } from '../domain/finance';
import { cn, formatCurrency, formatDate } from '../lib/utils';

interface ImportStatementModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultAccount: 'Corrente' | 'Poupança';
  categories: Category[];
  existingTransactions: Transaction[];
  onImported: (count: number, firstDate?: string) => void;
}

interface ReviewRow {
  tempId: string;
  selected: boolean;
  date: string;
  time: string;
  description: string;
  originalDescription: string;
  amount: number;
  type: TransactionType;
  category_id: string;
  fitid?: string;
  suggestion: CategorySuggestion | null;
  duplicate: DuplicateMatch | null;
}

export const ImportStatementModal: React.FC<ImportStatementModalProps> = ({
  isOpen,
  onClose,
  defaultAccount,
  categories,
  existingTransactions,
  onImported,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [account, setAccount] = useState<'Corrente' | 'Poupança'>(defaultAccount);
  const [fileName, setFileName] = useState('');
  const [parsedMeta, setParsedMeta] = useState<ParsedBankStatement | null>(null);
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [filter, setFilter] = useState<'all' | 'selected' | 'missing_cat' | 'duplicates'>('all');
  const [isDragging, setIsDragging] = useState(false);
  const [isImporting, setIsImporting] = useState(false);

  useEffect(() => {
    if (isOpen && !parsedMeta) {
      setAccount(defaultAccount);
    }
  }, [defaultAccount, isOpen, parsedMeta]);

  useEscapeKey(isOpen, () => {
    if (!isImporting) handleResetAndClose();
  });

  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const getGroupedCategoriesByType = (type: TransactionType) => {
    const byType = categories.filter((c) => c.type === type);
    const roots = byType
      .filter((c) => !c.parent_id)
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true }));

    return roots.map((parent) => ({
      parent,
      children: byType
        .filter((c) => c.parent_id === parent.id)
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true })),
    }));
  };

  const incomeGroups = useMemo(() => getGroupedCategoriesByType('income'), [categories]);
  const expenseGroups = useMemo(() => getGroupedCategoriesByType('expense'), [categories]);

  const buildReviewRows = (statement: ParsedBankStatement, targetAccount: 'Corrente' | 'Poupança'): ReviewRow[] => {
    return statement.entries.map((entry) => {
      const duplicate = detectDuplicateTransaction(entry, targetAccount, existingTransactions);
      const suggestion = suggestCategoryForEntry(entry, categories, existingTransactions);
      return {
        tempId: entry.tempId,
        selected: !duplicate, // Já desmarca duplicadas automaticamente
        date: entry.date,
        time: entry.time,
        description: entry.description,
        originalDescription: entry.originalDescription,
        amount: entry.amount,
        type: entry.type,
        category_id: suggestion?.categoryId || '',
        fitid: entry.fitid,
        suggestion,
        duplicate,
      };
    });
  };

  const handleFileSelected = async (selectedFile: File) => {
    const ext = selectedFile.name.split('.').pop()?.toLowerCase() || '';
    if (!['ofx', 'csv', 'txt'].includes(ext)) {
      toast.error('Formato não suportado. Baixe o extrato em OFX (recomendado) ou CSV no Bradesco.');
      return;
    }

    try {
      const buffer = await selectedFile.arrayBuffer();
      const parsed = parseBankStatement(selectedFile.name, buffer);

      if (parsed.entries.length === 0) {
        toast.error(
          'Não foram encontrados lançamentos válidos neste arquivo. No Bradesco Net Empresa, prefira a opção "OFX (Money 2000 em diante)".'
        );
        return;
      }

      const detectedAccount = parsed.accountHint || account;
      setAccount(detectedAccount);
      setFileName(selectedFile.name);
      setParsedMeta(parsed);
      setRows(buildReviewRows(parsed, detectedAccount));
      setFilter('all');
      toast.success(`${parsed.entries.length} lançamento(s) lido(s) do extrato!`);
    } catch (err: any) {
      console.error('Erro ao ler extrato:', err);
      toast.error('Erro ao processar arquivo de extrato: ' + (err.message || 'arquivo inválido'));
    }
  };

  const handleAccountChange = (newAcc: 'Corrente' | 'Poupança') => {
    setAccount(newAcc);
    if (parsedMeta) {
      // Recalcula duplicidade para a conta selecionada preservando escolhas manuais de categoria/descrição
      setRows((prev) =>
        prev.map((row) => {
          const duplicate = detectDuplicateTransaction(row, newAcc, existingTransactions);
          return {
            ...row,
            duplicate,
            selected: duplicate ? false : row.selected,
          };
        })
      );
    }
  };

  const updateRow = (tempId: string, patch: Partial<ReviewRow>) => {
    setRows((prev) => prev.map((r) => (r.tempId === tempId ? { ...r, ...patch } : r)));
  };

  const summary = useMemo(() => {
    const selectedRows = rows.filter((r) => r.selected);
    const duplicateRows = rows.filter((r) => Boolean(r.duplicate));
    const missingCatSelected = selectedRows.filter((r) => !r.category_id);
    const autoCategorized = rows.filter((r) => Boolean(r.suggestion));
    const totalIncome = sumAmounts(selectedRows.filter((r) => r.type === 'income').map((r) => r.amount));
    const totalExpense = sumAmounts(selectedRows.filter((r) => r.type === 'expense').map((r) => r.amount));

    return {
      total: rows.length,
      selectedCount: selectedRows.length,
      duplicateCount: duplicateRows.length,
      missingCatCount: missingCatSelected.length,
      autoCategorizedCount: autoCategorized.length,
      totalIncome,
      totalExpense,
    };
  }, [rows]);

  const filteredRows = useMemo(() => {
    return rows.filter((r) => {
      if (filter === 'selected') return r.selected;
      if (filter === 'missing_cat') return r.selected && !r.category_id;
      if (filter === 'duplicates') return Boolean(r.duplicate);
      return true;
    });
  }, [rows, filter]);

  const handleImport = async () => {
    const selectedRows = rows.filter((r) => r.selected);
    if (selectedRows.length === 0) {
      toast.error('Selecione pelo menos um lançamento para importar.');
      return;
    }

    const missing = selectedRows.filter((r) => !r.category_id);
    if (missing.length > 0) {
      setFilter('missing_cat');
      toast.error(`Falta escolher a categoria em ${missing.length} lançamento(s) marcado(s).`);
      return;
    }

    setIsImporting(true);
    try {
      const payload = selectedRows.map((r) => {
        const obsParts: string[] = [];
        if (r.fitid) obsParts.push(`[OFX:${r.fitid}]`);
        if (r.description.trim() !== r.originalDescription.trim()) {
          obsParts.push(`Extrato: ${r.originalDescription}`);
        }
        return {
          date: r.date,
          time: r.time || '12:00',
          description: r.description.trim() || r.originalDescription,
          amount: r.amount,
          type: r.type,
          category_id: r.category_id,
          account,
          status: 'completed' as const,
          observation: obsParts.join(' | ') || `Importado via extrato (${parsedMeta?.format.toUpperCase() || 'OFX'})`,
        };
      });

      const sourceLabel = `${parsedMeta?.bankName || 'Bradesco'} ${parsedMeta?.format.toUpperCase() || ''} · ${account}`;
      const res = await apiService.createTransactionsBatch(payload, sourceLabel);

      toast.success(
        `${res.count} lançamento(s) importado(s) com sucesso para Conta ${account}!`
      );
      const firstDate = selectedRows[0]?.date;
      handleResetAndClose();
      onImported(res.count, firstDate);
    } catch (err: any) {
      toast.error(err.message || 'Erro ao importar lançamentos.');
    } finally {
      setIsImporting(false);
    }
  };

  const handleResetAndClose = () => {
    setParsedMeta(null);
    setRows([]);
    setFileName('');
    setFilter('all');
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 sm:p-6 backdrop-blur-sm">
      <div className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-200 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
              <FileSpreadsheet size={20} />
            </div>
            <div>
              <h3 className="text-lg font-bold text-zinc-900">Importar Extrato Bancário</h3>
              <p className="text-xs text-zinc-500">
                Compatível com <strong>OFX</strong> (recomendado) e <strong>CSV</strong> do Bradesco Net Empresa
              </p>
            </div>
          </div>
          <button
            onClick={handleResetAndClose}
            className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
          >
            <X size={20} />
          </button>
        </div>

        {/* Body */}
        {!parsedMeta ? (
          <div className="flex-1 overflow-y-auto p-6 space-y-5">
            {/* Conta de Destino */}
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4">
              <div>
                <div className="text-sm font-semibold text-zinc-900">Conta de destino</div>
                <div className="text-xs text-zinc-500">
                  Escolha em qual conta os lançamentos serão importados (o OFX também detecta automaticamente).
                </div>
              </div>
              <div className="flex rounded-lg bg-white p-1 border border-zinc-200">
                {(['Corrente', 'Poupança'] as const).map((acc) => (
                  <button
                    key={acc}
                    type="button"
                    onClick={() => setAccount(acc)}
                    className={cn(
                      'rounded-md px-4 py-1.5 text-xs font-semibold transition-colors',
                      account === acc
                        ? 'bg-emerald-600 text-white shadow-sm'
                        : 'text-zinc-600 hover:text-zinc-900'
                    )}
                  >
                    Conta {acc}
                  </button>
                ))}
              </div>
            </div>

            {/* Área de Upload */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const f = e.dataTransfer.files?.[0];
                if (f) handleFileSelected(f);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={cn(
                'flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed p-12 text-center transition-all',
                isDragging
                  ? 'border-emerald-500 bg-emerald-50/70'
                  : 'border-zinc-300 bg-zinc-50/60 hover:border-emerald-400 hover:bg-emerald-50/30'
              )}
            >
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700">
                <Upload size={26} />
              </div>
              <p className="mt-4 text-base font-semibold text-zinc-900">
                Clique para selecionar ou arraste o extrato aqui
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                Aceita arquivos <strong>.OFX</strong> (Bradesco Money 2000 em diante) ou <strong>.CSV</strong>
              </p>
              <input
                ref={fileInputRef}
                type="file"
                accept=".ofx,.csv,.txt"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFileSelected(f);
                  e.target.value = '';
                }}
              />
            </div>

            {/* Passo a passo Bradesco */}
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 text-xs text-emerald-950">
              <div className="flex items-center gap-2 font-semibold text-emerald-800">
                <Info size={15} />
                Dica para o Bradesco Net Empresa
              </div>
              <ol className="mt-2 list-decimal space-y-1 pl-5 text-emerald-900">
                <li>Na tela de extrato do mês, clique em <strong>Salvar como Arquivo</strong>.</li>
                <li>
                  Na seção <strong>Gerenciador Financeiro</strong>, clique em{' '}
                  <strong>OFX (Money 2000 em diante)</strong> — é o formato mais preciso e traz o código único de cada transação para evitar duplicidades.
                </li>
                <li>Envie o arquivo baixado aqui, revise as categorias sugeridas e confirme.</li>
              </ol>
            </div>
          </div>
        ) : (
          /* ETAPA 2: REVISÃO DOS LANÇAMENTOS */
          <div className="flex flex-1 flex-col overflow-hidden">
            {/* Barra de metadados + KPIs */}
            <div className="border-b border-zinc-200 bg-zinc-50 px-6 py-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-600">
                  <span className="rounded-md bg-emerald-100 px-2 py-0.5 font-bold uppercase text-emerald-800">
                    {parsedMeta.format}
                  </span>
                  <span className="font-semibold text-zinc-900">{fileName}</span>
                  {parsedMeta.startDate && parsedMeta.endDate && (
                    <span>
                      • Período: {formatDate(parsedMeta.startDate)} a {formatDate(parsedMeta.endDate)}
                    </span>
                  )}
                  {parsedMeta.ledgerBalance !== undefined && (
                    <span className="font-semibold text-zinc-800">
                      • Saldo no extrato: {formatCurrency(parsedMeta.ledgerBalance)}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <select
                    value={account}
                    onChange={(e) => handleAccountChange(e.target.value as 'Corrente' | 'Poupança')}
                    className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-xs font-semibold text-zinc-700"
                  >
                    <option value="Corrente">Conta Corrente</option>
                    <option value="Poupança">Conta Poupança</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      setParsedMeta(null);
                      setRows([]);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-100"
                  >
                    <RefreshCw size={12} /> Trocar arquivo
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="rounded-lg border border-zinc-200 bg-white px-3 py-2">
                  <div className="text-[11px] text-zinc-500">Selecionados</div>
                  <div className="text-sm font-bold text-zinc-900">
                    {summary.selectedCount} de {summary.total}
                  </div>
                </div>
                <div className="rounded-lg border border-zinc-200 bg-white px-3 py-2">
                  <div className="text-[11px] text-zinc-500">Entradas marcadas</div>
                  <div className="text-sm font-bold text-emerald-700">
                    {formatCurrency(summary.totalIncome)}
                  </div>
                </div>
                <div className="rounded-lg border border-zinc-200 bg-white px-3 py-2">
                  <div className="text-[11px] text-zinc-500">Saídas marcadas</div>
                  <div className="text-sm font-bold text-rose-600">
                    {formatCurrency(summary.totalExpense)}
                  </div>
                </div>
                <div className="rounded-lg border border-zinc-200 bg-white px-3 py-2">
                  <div className="text-[11px] text-zinc-500">Categorização automática</div>
                  <div className="flex items-center gap-1.5 text-sm font-bold text-emerald-700">
                    <Sparkles size={14} />
                    {summary.autoCategorizedCount} de {summary.total}
                  </div>
                </div>
              </div>

              {/* Filtros e ações rápidas */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { id: 'all', label: `Todas (${summary.total})` },
                    { id: 'selected', label: `A importar (${summary.selectedCount})` },
                    {
                      id: 'missing_cat',
                      label: `Sem categoria (${summary.missingCatCount})`,
                      alert: summary.missingCatCount > 0,
                    },
                    { id: 'duplicates', label: `Já no caixa (${summary.duplicateCount})` },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setFilter(tab.id as any)}
                      className={cn(
                        'rounded-lg px-2.5 py-1 text-xs font-medium transition-colors',
                        filter === tab.id
                          ? tab.alert
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-emerald-100 text-emerald-800'
                          : tab.alert
                          ? 'bg-amber-50 text-amber-700 hover:bg-amber-100'
                          : 'bg-white border border-zinc-200 text-zinc-600 hover:bg-zinc-100'
                      )}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() =>
                      setRows((prev) => prev.map((r) => ({ ...r, selected: !r.duplicate })))
                    }
                    className="font-medium text-emerald-700 hover:underline"
                  >
                    Marcar só novas
                  </button>
                  <span className="text-zinc-300">|</span>
                  <button
                    type="button"
                    onClick={() => setRows((prev) => prev.map((r) => ({ ...r, selected: false })))}
                    className="font-medium text-zinc-500 hover:underline"
                  >
                    Desmarcar todas
                  </button>
                </div>
              </div>
            </div>

            {/* Tabela de revisão */}
            <div className="flex-1 overflow-auto">
              <table className="w-full min-w-[740px] text-left border-collapse">
                <thead className="sticky top-0 z-10 bg-zinc-100 text-[11px] font-bold uppercase tracking-wider text-zinc-500 border-b border-zinc-200">
                  <tr>
                    <th className="w-10 px-3 py-2.5 text-center">OK</th>
                    <th className="w-24 px-3 py-2.5">Data</th>
                    <th className="px-3 py-2.5">Descrição (editável)</th>
                    <th className="w-32 px-3 py-2.5 text-right">Valor</th>
                    <th className="w-64 px-3 py-2.5">Categoria</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 text-sm">
                  {filteredRows.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-10 text-center text-sm text-zinc-400">
                        Nenhum lançamento neste filtro.
                      </td>
                    </tr>
                  ) : (
                    filteredRows.map((row) => {
                      const groups = row.type === 'income' ? incomeGroups : expenseGroups;
                      const needsCategory = row.selected && !row.category_id;

                      return (
                        <tr
                          key={row.tempId}
                          className={cn(
                            'transition-colors',
                            !row.selected && 'bg-zinc-50/70 opacity-60',
                            needsCategory && 'bg-amber-50/50'
                          )}
                        >
                          <td className="px-3 py-2.5 text-center align-top">
                            <input
                              type="checkbox"
                              checked={row.selected}
                              onChange={(e) => updateRow(row.tempId, { selected: e.target.checked })}
                              className="mt-1.5 h-4 w-4 rounded border-zinc-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                            />
                          </td>

                          <td className="px-3 py-2.5 align-top whitespace-nowrap text-xs font-medium text-zinc-600">
                            <div className="mt-1">{formatDate(row.date)}</div>
                            <span
                              className={cn(
                                'mt-1 inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-semibold',
                                row.type === 'income'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-rose-50 text-rose-700'
                              )}
                            >
                              {row.type === 'income' ? (
                                <>
                                  <ArrowUpRight size={10} /> Entrada
                                </>
                              ) : (
                                <>
                                  <ArrowDownRight size={10} /> Saída
                                </>
                              )}
                            </span>
                          </td>

                          <td className="px-3 py-2.5 align-top">
                            <input
                              type="text"
                              value={row.description}
                              onChange={(e) =>
                                updateRow(row.tempId, { description: e.target.value })
                              }
                              className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-900 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                            />
                            <div className="mt-1 flex flex-wrap items-center gap-2">
                              {row.duplicate && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                                  <AlertTriangle size={10} />
                                  {row.duplicate.reason === 'fitid'
                                    ? 'Já importado (código OFX)'
                                    : 'Possível duplicado (mesma data e valor)'}
                                </span>
                              )}
                              {row.suggestion && row.category_id === row.suggestion.categoryId && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
                                  <Sparkles size={10} />
                                  {row.suggestion.source === 'history'
                                    ? 'Sugerido pelo histórico'
                                    : 'Sugerido automaticamente'}
                                </span>
                              )}
                            </div>
                          </td>

                          <td className="px-3 py-2.5 align-top text-right whitespace-nowrap">
                            <span
                              className={cn(
                                'mt-1 inline-block text-xs font-bold',
                                row.type === 'income' ? 'text-emerald-700' : 'text-rose-600'
                              )}
                            >
                              {row.type === 'income' ? '+' : '-'} {formatCurrency(row.amount)}
                            </span>
                          </td>

                          <td className="px-3 py-2.5 align-top">
                            <select
                              value={row.category_id}
                              onChange={(e) =>
                                updateRow(row.tempId, { category_id: e.target.value })
                              }
                              className={cn(
                                'w-full rounded-lg border px-2 py-1.5 text-xs focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500',
                                needsCategory
                                  ? 'border-amber-400 bg-amber-50 text-amber-900 font-medium'
                                  : 'border-zinc-200 bg-white text-zinc-800'
                              )}
                            >
                              <option value="">-- Escolha a categoria --</option>
                              {groups.map(({ parent, children }) =>
                                children.length > 0 ? (
                                  <optgroup key={parent.id} label={parent.name}>
                                    {children.map((child) => (
                                      <option key={child.id} value={child.id}>
                                        {child.name}
                                      </option>
                                    ))}
                                  </optgroup>
                                ) : (
                                  <option key={parent.id} value={parent.id}>
                                    {parent.name}
                                  </option>
                                )
                              )}
                            </select>
                            {row.category_id && categoryMap.get(row.category_id)?.parent_id && (
                              <div className="mt-0.5 truncate text-[10px] text-zinc-400">
                                Grupo:{' '}
                                {categoryMap.get(categoryMap.get(row.category_id)!.parent_id!)?.name}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Footer */}
            <div className="flex flex-col gap-3 border-t border-zinc-200 bg-white px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-xs text-zinc-500">
                {summary.missingCatCount > 0 ? (
                  <span className="inline-flex items-center gap-1.5 font-semibold text-amber-700">
                    <AlertTriangle size={14} />
                    Falta definir a categoria em {summary.missingCatCount} lançamento(s) marcado(s).
                  </span>
                ) : summary.selectedCount > 0 ? (
                  <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                    <CheckCircle2 size={14} />
                    Tudo pronto para importar {summary.selectedCount} lançamento(s) na Conta {account}!
                  </span>
                ) : (
                  'Nenhum lançamento selecionado.'
                )}
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={handleResetAndClose}
                  className="rounded-xl border border-zinc-200 px-4 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={isImporting || summary.selectedCount === 0}
                  onClick={handleImport}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2 text-sm font-bold text-white shadow-sm transition-colors hover:bg-emerald-700 disabled:opacity-50"
                >
                  {isImporting ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : (
                    <Check size={16} />
                  )}
                  Importar ({summary.selectedCount})
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
