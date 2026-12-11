import React, { useEffect, useState, useRef, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { 
  Plus, 
  Search, 
  Filter, 
  MoreHorizontal, 
  CheckCircle2, 
  Clock,
  FileText,
  Download,
  Printer,
  Trash2,
  AlertCircle,
  Loader2,
  X,
  ArrowUpRight,
  ArrowDownRight,
  Calendar,
  Edit2,
  Upload,
  Eye
} from 'lucide-react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { apiService } from '../services/apiService';
import { useAuth } from '../contexts/AuthContext';
import { formatCurrency, formatDate, cn, parseAmount } from '../lib/utils';
import {
  formatIsoDateParts,
  isInternalTransfer,
  isOpeningBalance,
  sumAmounts,
  sumSignedTransactions,
} from '../domain/finance';
import { Transaction, Category, TransactionStatus } from '../types';
import { motion, AnimatePresence } from 'framer-motion';
import { toast } from 'sonner';
import { ImportStatementModal } from '../components/ImportStatementModal';
import { useConfirm } from '../components/ConfirmDialog';
import { useEscapeKey } from '../hooks/useEscapeKey';

function getLocalTodayIso(): string {
  const d = new Date();
  return formatIsoDateParts(d.getFullYear(), d.getMonth(), d.getDate());
}

const transactionSchema = z.object({
  description: z.string().min(3, 'Descrição muito curta'),
  amount: z.number().min(0.01, 'Valor deve ser maior que zero'),
  date: z.string(),
  time: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, 'Hora inválida'),
  type: z.enum(['income', 'expense']),
  category_id: z.string().min(1, 'Selecione uma subcategoria'),
  account: z.enum(['Corrente', 'Poupança']),
  observation: z.string().optional(),
  attachment_url: z.string().optional(),
});

type TransactionFormValues = z.infer<typeof transactionSchema>;

const parseAttachments = (url?: string): string[] => {
  if (!url) return [];
  try {
    const parsed = JSON.parse(url);
    return Array.isArray(parsed) ? parsed : [url];
  } catch {
    return [url];
  }
};

export const Transactions: React.FC = () => {
  const { profile, canEdit } = useAuth();
  const confirm = useConfirm();
  const [searchParams, setSearchParams] = useSearchParams();
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);
  const [file, setFile] = useState<File | null>(null);
  
  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState<'all' | 'income' | 'expense'>('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [attachmentFilter, setAttachmentFilter] = useState<'all' | 'with' | 'without'>('all');
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth());
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');

  const [showFilters, setShowFilters] = useState(false);
  const [activeAccountTab, setActiveAccountTab] = useState<'Corrente' | 'Poupança'>('Corrente');
  const [attachmentPreview, setAttachmentPreview] = useState<{ urls: string[], index: number } | null>(null);

  const { register, handleSubmit, reset, formState: { errors }, watch, setValue } = useForm<TransactionFormValues>({
    resolver: zodResolver(transactionSchema),
    defaultValues: {
      type: 'income',
      account: 'Corrente',
      date: getLocalTodayIso(),
      time: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
    }
  });

  useEscapeKey(showModal || Boolean(attachmentPreview), () => {
    if (attachmentPreview) {
      setAttachmentPreview(null);
    } else if (showModal) {
      setShowModal(false);
      setEditingTransaction(null);
      reset();
    }
  });

  const handleDelete = async (id: string) => {
    if (!canEdit) {
      toast.error('Perfil de conferente possui permissão apenas de visualização.');
      return;
    }
    const ok = await confirm({
      title: 'Excluir lançamento',
      description: 'Tem certeza que deseja excluir este lançamento? Se houver comprovante exclusivo vinculado, ele também será removido.',
      confirmLabel: 'Excluir lançamento',
      variant: 'danger',
    });
    if (!ok) return;
    
    try {
      const res = await apiService.deleteTransaction(id);
      if (res.success) {
        toast.success('Lançamento excluído com sucesso!');
        fetchData();
      }
    } catch (error: any) {
      toast.error('Erro ao excluir: ' + error.message);
    }
  };

  const selectedType = watch('type');
  const description = watch('description');

  const groupedCategories = categories
    .filter(c => !c.parent_id && c.type === selectedType)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
    .map(parent => ({
      ...parent,
      children: categories
        .filter(c => c.parent_id === parent.id)
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
    }));

  const availableYears = useMemo(() => {
    const curr = new Date().getFullYear();
    const ys = new Set<number>([curr - 1, curr, curr + 1]);
    for (const t of transactions) {
      const y = Number((t.date || '').slice(0, 4));
      if (y >= 2020 && y <= 2100) ys.add(y);
    }
    return Array.from(ys).sort((a, b) => a - b);
  }, [transactions]);

  const openNewTransactionModal = () => {
    setEditingTransaction(null);
    reset({
      type: 'income',
      account: activeAccountTab,
      date: getLocalTodayIso(),
      time: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
      description: '',
      amount: undefined as any,
      category_id: '',
      observation: '',
      attachment_url: '',
    });
    setFile(null);
    setShowModal(true);
  };

  useEffect(() => {
    fetchData();
  }, []);

  // Suporte a atalhos de URL (?novo=1 vindo do Dashboard e ?highlight=<id> vindo de Contas a Pagar / Ofertas)
  useEffect(() => {
    if (searchParams.get('novo') === '1' && canEdit) {
      openNewTransactionModal();
      searchParams.delete('novo');
      setSearchParams(searchParams, { replace: true });
    }
  }, [searchParams, canEdit]);

  useEffect(() => {
    const hlId = searchParams.get('highlight');
    if (hlId && transactions.length > 0) {
      const target = transactions.find(t => t.id === hlId);
      if (target) {
        const [y, m] = (target.date || '').split('-').map(Number);
        if (y && m) {
          setSelectedYear(y);
          setSelectedMonth(m - 1);
        }
        setActiveAccountTab((target.account as 'Corrente' | 'Poupança') || 'Corrente');
        setHighlightedId(hlId);
        searchParams.delete('highlight');
        setSearchParams(searchParams, { replace: true });
      }
    }
  }, [searchParams, transactions]);

  const fetchData = async () => {
    setLoading(true);
    try {
      const [transRes, catRes] = await Promise.all([
        apiService.getTransactions(),
        apiService.getCategories()
      ]);

      setTransactions(transRes || []);
      setCategories(catRes || []);
    } catch (error: any) {
      console.error('Error fetching data:', error);
      toast.error('Erro ao carregar dados: ' + error.message);
    } finally {
      setLoading(false);
    }
  };

  const handleEdit = (transaction: Transaction) => {
    if (!canEdit) {
      toast.error('Perfil de conferente possui permissão apenas de visualização.');
      return;
    }
    setEditingTransaction(transaction);
    setValue('description', transaction.description);
    setValue('amount', transaction.amount);
    setValue('date', transaction.date);
    setValue('time', transaction.time || '00:00');
    setValue('type', transaction.type);
    setValue('category_id', transaction.category_id);
    setValue('account', transaction.account || 'Corrente');
    setValue('observation', transaction.observation || '');
    setValue('attachment_url', transaction.attachment_url || '');
    
    setShowModal(true);
  };

  const handleFileUpload = async (file: File) => {
    try {
      const url = await apiService.uploadFile(file, 'transactions');
      return url;
    } catch (error: any) {
      toast.error('Erro no upload: ' + error.message);
      return '';
    }
  };

  const handleAuthError = (error: any) => {
    if (!profile) {
      toast.error('Sessão inválida ou perfil não encontrado. Por favor, faça login novamente.');
      return;
    }
    toast.error('Erro ao salvar: ' + error.message);
  };

  const onSubmit = async (data: TransactionFormValues) => {
    if (!canEdit) {
      toast.error('Perfil de conferente possui permissão apenas de visualização.');
      return;
    }
    if (!profile) {
      toast.error('Você precisa estar logado para realizar lançamentos.');
      return;
    }
    setIsSubmitting(true);

    try {
      // Se tivermos múltiplos anexos vindos do watch('attachment_url')
      // eles já devem estar no formato correto se salvarmos como JSON string
      const payload = {
        ...data,
        user_id: profile.id
      };

      if (editingTransaction) {
        const res = await apiService.updateTransaction(editingTransaction.id, payload);
        if (!res.success) throw new Error('Erro ao atualizar');
        toast.success('Lançamento atualizado com sucesso!');
      } else {
        const res = await apiService.createTransaction(payload);
        if (!res.success) throw new Error('Erro ao salvar');
        toast.success('Lançamento salvo com sucesso!');
      }

      reset();
      setFile(null);
      setEditingTransaction(null);
      setShowModal(false);
      fetchData();
    } catch (error: any) {
      handleAuthError(error);
    } finally {
      setIsSubmitting(false);
    }
  };

  const toggleConciliation = async (id: string, currentStatus: string) => {
    if (!canEdit) {
      toast.error('Perfil de conferente possui permissão apenas de visualização.');
      return;
    }
    try {
      // O banco de dados só aceita 'pending' e 'completed' por enquanto
      const nextStatus: TransactionStatus = currentStatus === 'completed' ? 'pending' : 'completed';

      const res = await apiService.updateTransaction(id, { status: nextStatus });
      if (res.success) {
        toast.success(`Status atualizado para: ${nextStatus === 'completed' ? 'Conciliado' : 'Pendente'}`);
        fetchData();
      }
    } catch (error: any) {
      toast.error('Erro ao atualizar status: ' + error.message);
    }
  };

  const filteredTransactions = transactions
    .filter(t => {
      const matchesSearch = t.description.toLowerCase().includes(searchTerm.toLowerCase());
      const matchesStatus = statusFilter === 'all' || t.status === statusFilter;
      const matchesAccount = (t.account || 'Corrente') === activeAccountTab;
      const matchesType = typeFilter === 'all' || t.type === typeFilter;
      const matchesCategory = categoryFilter === 'all' || t.category_id === categoryFilter;
      const hasAttachment = parseAttachments(t.attachment_url).length > 0;
      const matchesAttachment =
        attachmentFilter === 'all' ||
        (attachmentFilter === 'with' ? hasAttachment : !hasAttachment);
      
      const [tYear, tMonth] = t.date.split('-').map(Number);
      const matchesMonth = tMonth - 1 === selectedMonth;
      const matchesYear = tYear === selectedYear;
      
      return (
        matchesSearch &&
        matchesStatus &&
        matchesAccount &&
        matchesType &&
        matchesCategory &&
        matchesAttachment &&
        matchesMonth &&
        matchesYear
      );
    })
    .sort((a, b) => {
      const dateA = new Date(`${a.date}T${a.time || '00:00'}`).getTime();
      const dateB = new Date(`${b.date}T${b.time || '00:00'}`).getTime();
      
      if (dateA !== dateB) {
        return sortDirection === 'desc' ? dateB - dateA : dateA - dateB;
      }
      
      // For same day/time, preserve entry order (Ascending within the day group)
      const createA = new Date(a.created_at || 0).getTime();
      const createB = new Date(b.created_at || 0).getTime();
      return createA - createB;
    });
  
  // Get unique descriptions for autocomplete
  const descriptionSuggestions = useMemo(() => {
    const descriptions = transactions.map(t => t.description);
    return Array.from(new Set(descriptions)).sort();
  }, [transactions]);

  return (
    <motion.div 
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="space-y-10 pb-12"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-display text-4xl font-bold tracking-tight text-zinc-900">Lançamentos</h2>
          <p className="mt-1 text-zinc-500">Gerencie entradas e saídas com precisão.</p>
        </div>
        <div className="flex flex-wrap gap-3">
          {canEdit && (
            <>
              <button
                onClick={() => setShowImportModal(true)}
                className="flex items-center justify-center rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-2.5 text-sm font-bold text-emerald-700 hover:bg-emerald-100 transition-all"
              >
                <Upload className="mr-2 h-4 w-4" />
                Importar Extrato
              </button>
              <button 
                onClick={openNewTransactionModal}
                className="flex items-center justify-center rounded-2xl bg-zinc-900 px-5 py-2.5 text-sm font-bold text-white hover:bg-zinc-800 transition-all shadow-lg shadow-zinc-200"
              >
                <Plus className="mr-2 h-5 w-5" />
                Novo Lançamento
              </button>
            </>
          )}
        </div>
      </div>

      <div className="grid gap-4 grid-cols-2 lg:grid-cols-3">
        {(() => {
          const monthAccountOps = transactions.filter(t => {
            const [y, m] = (t.date || '').split('-').map(Number);
            return (
              (t.account || 'Corrente') === activeAccountTab &&
              m - 1 === selectedMonth &&
              y === selectedYear &&
              !isInternalTransfer(t) &&
              !isOpeningBalance(t)
            );
          });
          const monthIncomeTotal = sumAmounts(
            monthAccountOps.filter(t => t.type === 'income').map(t => t.amount)
          );
          const monthExpenseTotal = sumAmounts(
            monthAccountOps.filter(t => t.type === 'expense').map(t => t.amount)
          );
          const monthNetTotal = sumSignedTransactions(monthAccountOps);

          return (
            <>
              <div className="premium-card p-4 sm:p-6 flex items-center gap-3 sm:gap-4">
                <div className="rounded-xl sm:rounded-2xl bg-emerald-50 p-2 sm:p-3 text-emerald-600">
                  <ArrowUpRight className="h-5 w-5 sm:h-6 sm:w-6" />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">Entradas ({activeAccountTab})</p>
                  <p className="text-base sm:text-xl font-bold text-zinc-900 truncate" title={formatCurrency(monthIncomeTotal)}>
                    {formatCurrency(monthIncomeTotal)}
                  </p>
                </div>
              </div>
              <div className="premium-card p-4 sm:p-6 flex items-center gap-3 sm:gap-4">
                <div className="rounded-xl sm:rounded-2xl bg-rose-50 p-2 sm:p-3 text-rose-600">
                  <ArrowDownRight className="h-5 w-5 sm:h-6 sm:w-6" />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">Saídas ({activeAccountTab})</p>
                  <p className="text-base sm:text-xl font-bold text-zinc-900 truncate" title={formatCurrency(monthExpenseTotal)}>
                    {formatCurrency(monthExpenseTotal)}
                  </p>
                </div>
              </div>
              <div className="premium-card p-4 sm:p-6 flex items-center gap-3 sm:gap-4 col-span-2 lg:col-span-1">
                <div className="rounded-xl sm:rounded-2xl bg-indigo-50 p-2 sm:p-3 text-indigo-600">
                  <Calendar className="h-5 w-5 sm:h-6 sm:w-6" />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">Resultado ({activeAccountTab})</p>
                  <p className={cn(
                    "text-base sm:text-xl font-bold truncate",
                    monthNetTotal >= 0 ? "text-emerald-600" : "text-rose-600"
                  )} title={formatCurrency(monthNetTotal)}>
                    {formatCurrency(monthNetTotal)}
                  </p>
                </div>
              </div>
            </>
          );
        })()}
      </div>

      <div className="flex border-b border-zinc-200">
        <button
          onClick={() => setActiveAccountTab('Corrente')}
          className={cn(
            "px-6 py-3 text-sm font-bold transition-all border-b-2",
            activeAccountTab === 'Corrente' 
              ? "border-zinc-900 text-zinc-900" 
              : "border-transparent text-zinc-400 hover:text-zinc-600"
          )}
        >
          Conta Corrente
        </button>
        <button
          onClick={() => setActiveAccountTab('Poupança')}
          className={cn(
            "px-6 py-3 text-sm font-bold transition-all border-b-2",
            activeAccountTab === 'Poupança' 
              ? "border-zinc-900 text-zinc-900" 
              : "border-transparent text-zinc-400 hover:text-zinc-600"
          )}
        >
          Poupança
        </button>
      </div>

      <div className="premium-card p-8">
        <div className="mb-8 flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
            <input 
              type="text" 
              placeholder="Buscar por descrição..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full rounded-2xl border border-zinc-200 bg-zinc-50 pl-11 pr-4 py-3 text-sm focus:border-emerald-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-emerald-500/10 transition-all"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2">
              <Calendar className="h-4 w-4 text-emerald-600" />
              <select 
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(parseInt(e.target.value))}
                className="bg-transparent text-sm font-medium text-zinc-600 focus:outline-none cursor-pointer"
              >
                {['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'].map((m, i) => (
                  <option key={m} value={i}>{m}</option>
                ))}
              </select>
              <select 
                value={selectedYear}
                onChange={(e) => setSelectedYear(parseInt(e.target.value))}
                className="bg-transparent text-sm font-medium text-zinc-600 focus:outline-none cursor-pointer border-l border-zinc-100 pl-2"
              >
                {availableYears.map(y => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-sm font-medium focus:border-emerald-500 focus:outline-none focus:ring-4 focus:ring-emerald-500/10 transition-all text-zinc-600"
            >
              <option value="all">Todos os Status</option>
              <option value="completed">Conciliado</option>
              <option value="pending">Pendente</option>
            </select>
            <button 
              onClick={() => setSortDirection(prev => prev === 'desc' ? 'asc' : 'desc')}
              aria-label={sortDirection === 'desc' ? "Ordenar mais antigos primeiro" : "Ordenar mais recentes primeiro"}
              className="flex items-center justify-center rounded-xl border border-zinc-200 px-4 py-2.5 text-sm font-medium bg-white text-zinc-600 hover:bg-zinc-50 transition-all"
              title={sortDirection === 'desc' ? "Mais recentes primeiro" : "Mais antigos primeiro"}
            >
              {sortDirection === 'desc' ? <ArrowDownRight className="h-4 w-4" /> : <ArrowUpRight className="h-4 w-4" />}
            </button>
            <button 
              onClick={() => setShowFilters(!showFilters)}
              aria-label="Alternar filtros avançados"
              title="Filtros avançados"
              className={cn(
                "flex items-center justify-center rounded-xl border border-zinc-200 px-4 py-2.5 text-sm font-medium transition-all",
                showFilters || typeFilter !== 'all' || categoryFilter !== 'all' || attachmentFilter !== 'all'
                  ? "bg-zinc-900 text-white"
                  : "bg-white text-zinc-600 hover:bg-zinc-50"
              )}
            >
              <Filter className="h-4 w-4" />
            </button>
          </div>
        </div>
        
        <AnimatePresence>
          {showFilters && (
            <motion.div 
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="overflow-hidden"
            >
              <div className="pt-6 border-t border-zinc-100 grid gap-4 sm:grid-cols-3">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-zinc-600">Tipo de Movimentação</label>
                  <select
                    value={typeFilter}
                    onChange={(e) => setTypeFilter(e.target.value as 'all' | 'income' | 'expense')}
                    className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm text-zinc-700 focus:border-emerald-500 focus:bg-white focus:outline-none"
                  >
                    <option value="all">Todas (Entradas e Saídas)</option>
                    <option value="income">Somente Entradas</option>
                    <option value="expense">Somente Saídas</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-zinc-600">Categoria</label>
                  <select
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value)}
                    className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm text-zinc-700 focus:border-emerald-500 focus:bg-white focus:outline-none"
                  >
                    <option value="all">Todas as Categorias</option>
                    {categories
                      .slice()
                      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.type === 'income' ? 'Entrada' : 'Saída'})
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-zinc-600">Comprovante / Anexo</label>
                  <div className="flex gap-2">
                    <select
                      value={attachmentFilter}
                      onChange={(e) => setAttachmentFilter(e.target.value as 'all' | 'with' | 'without')}
                      className="flex-1 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm text-zinc-700 focus:border-emerald-500 focus:bg-white focus:outline-none"
                    >
                      <option value="all">Todos</option>
                      <option value="with">Com comprovante</option>
                      <option value="without">Sem comprovante</option>
                    </select>
                    {(typeFilter !== 'all' || categoryFilter !== 'all' || attachmentFilter !== 'all') && (
                      <button
                        type="button"
                        onClick={() => {
                          setTypeFilter('all');
                          setCategoryFilter('all');
                          setAttachmentFilter('all');
                        }}
                        className="rounded-xl border border-zinc-200 px-3 py-2 text-xs font-semibold text-zinc-600 hover:bg-zinc-100"
                      >
                        Limpar
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-zinc-200 bg-white shadow-sm">
        <div className="min-w-[800px]">
          <table className="w-full text-left text-sm">
          <thead className="bg-zinc-50 text-xs font-semibold uppercase text-zinc-500">
            <tr>
              <th className="px-6 py-4">Data/Hora</th>
              <th className="px-6 py-4">Descrição</th>
              <th className="px-6 py-4">Conta</th>
              <th className="px-6 py-4">Categoria</th>
              <th className="px-6 py-4">Valor</th>
              <th className="px-6 py-4">Status</th>
              <th className="px-6 py-4 text-right">Ações</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {loading ? (
              <tr>
                <td colSpan={7} className="px-6 py-12 text-center">
                  <Loader2 className="mx-auto h-8 w-8 animate-spin text-emerald-600" />
                </td>
              </tr>
            ) : filteredTransactions.map((t) => (
              <tr
                key={t.id}
                className={cn(
                  "hover:bg-zinc-50/50 transition-colors",
                  highlightedId === t.id && "bg-emerald-50/90 ring-1 ring-inset ring-emerald-300"
                )}
              >
                <td className="px-6 py-4">
                  <div className="flex flex-col">
                    <span className="text-zinc-600 font-medium">{formatDate(t.date)}</span>
                    <span className="text-[10px] text-zinc-400">{t.time || '--:--'}</span>
                  </div>
                </td>
                <td className="px-6 py-4">
                  <div className="flex flex-col">
                    <span className="font-semibold text-zinc-900">{t.description}</span>
                    {t.observation && <span className="text-xs text-zinc-400 italic">{t.observation}</span>}
                    {t.attachment_url && (
                      <button 
                        onClick={() => {
                          const urls = parseAttachments(t.attachment_url);
                          if (urls.length > 0) setAttachmentPreview({ urls, index: 0 });
                        }}
                        className="mt-1 flex items-center text-xs text-emerald-600 hover:text-emerald-700 font-medium transition-colors"
                      >
                        <FileText className="mr-1 h-3 w-3" /> 
                        {parseAttachments(t.attachment_url).length > 1 
                          ? `${parseAttachments(t.attachment_url).length} arquivos` 
                          : 'Ver comprovante'}
                      </button>
                    )}
                  </div>
                </td>
                <td className="px-6 py-4">
                  <span className={cn(
                    "inline-flex items-center rounded-lg px-2 py-1 text-[10px] font-bold uppercase tracking-wider",
                    t.account === 'Poupança' ? "bg-indigo-50 text-indigo-700" : "bg-zinc-100 text-zinc-700"
                  )}>
                    {t.account || 'Corrente'}
                  </span>
                </td>
                <td className="px-6 py-4">
                  <div className="flex flex-col">
                    <span className="text-zinc-700">{t.category?.name}</span>
                  </div>
                </td>
                <td className="px-6 py-4">
                  <span className={cn(
                    "font-bold",
                    t.type === 'income' ? "text-emerald-600" : "text-red-600"
                  )}>
                    {t.type === 'income' ? '+' : '-'}{formatCurrency(t.amount)}
                  </span>
                </td>
                <td className="px-6 py-4">
                  {canEdit ? (
                    <button 
                      onClick={() => toggleConciliation(t.id, t.status)}
                      className={cn(
                        "flex items-center rounded-full px-2.5 py-1 text-xs font-medium cursor-pointer transition-transform active:scale-95",
                        t.status === 'completed' ? "bg-emerald-50 text-emerald-700 hover:bg-emerald-100" : "bg-amber-50 text-amber-700 hover:bg-amber-100"
                      )}
                      title="Clique para alternar status da conciliação"
                    >
                      {t.status === 'completed' ? (
                        <><CheckCircle2 className="mr-1 h-3 w-3" /> Conciliado</>
                      ) : (
                        <><Clock className="mr-1 h-3 w-3" /> Pendente</>
                      )}
                    </button>
                  ) : (
                    <span 
                      className={cn(
                        "inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium cursor-default select-none",
                        t.status === 'completed' ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"
                      )}
                    >
                      {t.status === 'completed' ? (
                        <><CheckCircle2 className="mr-1 h-3 w-3" /> Conciliado</>
                      ) : (
                        <><Clock className="mr-1 h-3 w-3" /> Pendente</>
                      )}
                    </span>
                  )}
                </td>
                <td className="px-6 py-4 text-right">
                  <div className="flex items-center justify-end gap-2">
                    {t.attachment_url && (
                      <button 
                        onClick={() => {
                          const urls = parseAttachments(t.attachment_url);
                          setAttachmentPreview({ urls, index: 0 });
                        }}
                        className="rounded-lg p-1 text-zinc-400 hover:bg-emerald-50 hover:text-emerald-600 transition-colors"
                        title="Ver Comprovante"
                      >
                        <Eye className="h-5 w-5" />
                      </button>
                    )}
                    {canEdit && (
                      <>
                        <button 
                          onClick={() => handleEdit(t)}
                          className="rounded-lg p-1 text-zinc-400 hover:bg-amber-50 hover:text-amber-600 transition-colors"
                          title="Editar"
                        >
                          <Edit2 className="h-5 w-5" />
                        </button>
                        <button 
                          onClick={() => handleDelete(t.id)}
                          className="rounded-lg p-1 text-zinc-400 hover:bg-rose-50 hover:text-rose-600 transition-colors"
                          title="Excluir"
                        >
                          <Trash2 className="h-5 w-5" />
                        </button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {filteredTransactions.length === 0 && !loading && (
              <tr>
                <td colSpan={7} className="px-6 py-24 text-center">
                  <div className="flex flex-col items-center justify-center">
                    <div className="mb-4 rounded-full bg-zinc-50 p-4">
                      <FileText className="h-10 w-10 text-zinc-300" />
                    </div>
                    <h3 className="text-lg font-bold text-zinc-900">Nenhum lançamento encontrado</h3>
                    <p className="mt-1 text-sm text-zinc-500">Comece registrando a primeira movimentação da igreja.</p>
                    {canEdit && (
                      <button 
                        onClick={openNewTransactionModal}
                        className="mt-6 flex items-center justify-center rounded-xl bg-zinc-900 px-6 py-2.5 text-sm font-bold text-white hover:bg-zinc-800 transition-all"
                      >
                        <Plus className="mr-2 h-4 w-4" />
                        Novo Lançamento
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
        </div>
      </div>

      {showModal && (
        <div
          onClick={() => {
            setShowModal(false);
            setEditingTransaction(null);
            reset();
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            className="w-full max-w-2xl rounded-2xl bg-white p-6 sm:p-8 shadow-2xl overflow-y-auto max-h-[90vh]"
          >
            <div className="mb-6 flex items-center justify-between">
              <h3 className="text-xl font-bold text-zinc-900">
                {editingTransaction ? 'Editar Lançamento' : 'Novo Lançamento'}
              </h3>
              <button 
                aria-label="Fechar modal"
                onClick={() => {
                  setShowModal(false);
                  setEditingTransaction(null);
                  reset();
                }} 
                className="text-zinc-400 hover:text-zinc-600"
              >
                <X className="h-6 w-6" />
              </button>
            </div>
            
            <form onSubmit={handleSubmit(onSubmit)} className="grid gap-6 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-2 block text-xs font-bold uppercase tracking-widest text-zinc-400">Descrição</label>
                <div className="relative">
                  <input 
                    {...register('description')}
                    list="description-suggestions"
                    autoComplete="off"
                    className="w-full rounded-2xl border border-zinc-200 bg-zinc-50 px-4 py-3 text-sm focus:border-emerald-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-emerald-500/10 transition-all" 
                    placeholder="Ex: Oferta Culto de Domingo" 
                  />
                  <datalist id="description-suggestions">
                    {descriptionSuggestions.map((desc, index) => (
                      <option key={`${desc}-${index}`} value={desc} />
                    ))}
                  </datalist>
                </div>
                {errors.description && <p className="mt-1 text-xs font-bold text-rose-600">{errors.description.message}</p>}
              </div>
              
              <div>
                <label className="mb-2 block text-sm font-medium text-zinc-700">Valor</label>
                <input 
                  type="number" 
                  step="0.01" 
                  {...register('amount', { valueAsNumber: true })}
                  className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-sm focus:border-emerald-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-emerald-500/10" 
                  placeholder="0,00" 
                />
                {errors.amount && <p className="mt-1 text-xs text-red-600">{errors.amount.message}</p>}
              </div>
              
              <div>
                <label className="mb-2 block text-sm font-medium text-zinc-700">Data</label>
                <input 
                  type="date" 
                  {...register('date')}
                  className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-sm focus:border-emerald-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-emerald-500/10" 
                />
              </div>

              <div>
                <label className="mb-2 block text-sm font-medium text-zinc-700">Hora</label>
                <input 
                  type="time" 
                  {...register('time')}
                  className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-sm focus:border-emerald-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-emerald-500/10" 
                />
                {errors.time && <p className="mt-1 text-xs text-red-600">{errors.time.message}</p>}
              </div>

              <div>
                <label className="mb-2 block text-sm font-medium text-zinc-700">Tipo</label>
                <select 
                  {...register('type', {
                    onChange: () => setValue('category_id', '')
                  })}
                  className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-sm focus:border-emerald-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-emerald-500/10"
                >
                  <option value="income">Entrada</option>
                  <option value="expense">Saída</option>
                </select>
              </div>

              <div>
                <label className="mb-2 block text-sm font-medium text-zinc-700">Conta</label>
                <select 
                  {...register('account')}
                  className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-sm focus:border-emerald-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-emerald-500/10"
                >
                  <option value="Corrente">Conta Corrente</option>
                  <option value="Poupança">Poupança</option>
                </select>
                {errors.account && <p className="mt-1 text-xs text-red-600">{errors.account.message}</p>}
              </div>

              <div className="sm:col-span-2">
                <label className="mb-2 block text-sm font-medium text-zinc-700">Categoria</label>
                <select 
                  {...register('category_id')}
                  className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-sm focus:border-emerald-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-emerald-500/10"
                >
                  <option value="">Selecione uma subcategoria...</option>
                  {groupedCategories.map(parent => (
                    parent.children.length > 0 ? (
                      <optgroup key={parent.id} label={parent.name}>
                        {parent.children.map(child => (
                          <option key={child.id} value={child.id}>{child.name}</option>
                        ))}
                      </optgroup>
                    ) : (
                      <option key={parent.id} value={parent.id}>{parent.name}</option>
                    )
                  ))}
                </select>
                {errors.category_id && <p className="mt-1 text-xs text-red-600">{errors.category_id.message}</p>}
              </div>

              <div className="sm:col-span-2">
                <label className="mb-2 block text-sm font-medium text-zinc-700">Observação</label>
                <input 
                  {...register('observation')}
                  className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-sm focus:border-emerald-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-emerald-500/10"
                  placeholder="Detalhes adicionais sobre o lançamento..."
                />
              </div>

              <div className="sm:col-span-2">
                <label className="mb-2 block text-sm font-medium text-zinc-700">Comprovantes ({parseAttachments(watch('attachment_url')).length})</label>
                <div className="space-y-3">
                  {/* Lista de Arquivos já subidos */}
                  <div className="grid gap-2">
                    {parseAttachments(watch('attachment_url')).map((url, idx) => (
                      <div key={idx} className="flex items-center justify-between rounded-xl border border-zinc-100 bg-zinc-50 p-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="flex-shrink-0 h-8 w-8 rounded-lg bg-emerald-100 text-emerald-600 flex items-center justify-center">
                            <FileText size={16} />
                          </div>
                          <span className="text-xs font-medium text-zinc-600 truncate max-w-[200px]">
                            Anexo {idx + 1}
                          </span>
                        </div>
                        <div className="flex gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              const urls = parseAttachments(watch('attachment_url'));
                              setAttachmentPreview({ urls, index: idx });
                            }}
                            className="rounded-lg p-2 text-zinc-400 hover:bg-emerald-50 hover:text-emerald-600 transition-colors"
                          >
                            <Eye size={16} />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const current = parseAttachments(watch('attachment_url'));
                              const updated = current.filter((_, i) => i !== idx);
                              setValue('attachment_url', updated.length > 0 ? JSON.stringify(updated) : '');
                            }}
                            className="rounded-lg p-2 text-zinc-400 hover:bg-rose-50 hover:text-rose-600 transition-colors"
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Botão de Upload */}
                  <div className="relative">
                    <input 
                      type="file" 
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          setIsSubmitting(true);
                          const url = await handleFileUpload(file);
                          if (url) {
                            const current = parseAttachments(watch('attachment_url'));
                            const updated = [...current, url];
                            setValue('attachment_url', JSON.stringify(updated));
                          }
                          setIsSubmitting(false);
                          // Reset input so same file can be selected again
                          e.target.value = '';
                        }
                      }}
                      className="hidden"
                      id="file-upload"
                      accept="image/*,application/pdf"
                    />
                    <label 
                      htmlFor="file-upload"
                      className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-zinc-300 bg-zinc-50 px-4 py-4 text-sm font-bold text-zinc-500 hover:border-emerald-500 hover:bg-emerald-50 transition-all w-full"
                    >
                      <Plus className="h-5 w-5" />
                      <span>Adicionar Comprovante</span>
                    </label>
                  </div>
                  <p className="text-[10px] text-zinc-400 text-center">Você pode adicionar vários arquivos (PDF ou Imagem)</p>
                </div>
              </div>

              <div className="sm:col-span-2 mt-4 flex gap-3">
                <button 
                  type="button" 
                  onClick={() => {
                    setShowModal(false);
                    setEditingTransaction(null);
                    reset();
                  }} 
                  className="flex-1 rounded-xl border border-zinc-200 py-3 text-sm font-semibold text-zinc-600 hover:bg-zinc-50"
                >
                  Cancelar
                </button>
                <button 
                  type="submit" 
                  disabled={isSubmitting}
                  className={cn(
                    "flex-1 flex items-center justify-center rounded-xl py-3 text-sm font-semibold text-white transition-all disabled:opacity-50",
                    editingTransaction ? "bg-amber-600 hover:bg-amber-700" : "bg-emerald-600 hover:bg-emerald-700"
                  )}
                >
                  {isSubmitting ? <Loader2 className="h-5 w-5 animate-spin" /> : editingTransaction ? 'Salvar Alterações' : 'Salvar Lançamento'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Attachment Preview Modal */}
      <AnimatePresence>
        {attachmentPreview && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[60] flex items-center justify-center bg-zinc-950/80 p-4 backdrop-blur-md"
            onClick={() => setAttachmentPreview(null)}
          >
            <motion.div 
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="relative max-w-5xl w-full bg-white rounded-3xl overflow-hidden shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="absolute top-4 right-4 z-10 flex gap-2">
                <button 
                  aria-label="Baixar comprovante"
                  onClick={() => {
                    const url = attachmentPreview.urls[attachmentPreview.index];
                    const link = document.createElement('a');
                    link.href = url;
                    link.download = `comprovante-${attachmentPreview.index + 1}`;
                    link.click();
                  }}
                  className="rounded-full bg-white/90 p-2 text-zinc-900 shadow-lg hover:bg-white transition-all"
                  title="Baixar comprovante"
                >
                  <Download className="h-5 w-5" />
                </button>
                <button 
                  aria-label="Imprimir comprovante"
                  onClick={() => {
                    const url = attachmentPreview.urls[attachmentPreview.index];
                    const printWindow = window.open(url, '_blank');
                    printWindow?.print();
                  }}
                  className="rounded-full bg-white/90 p-2 text-zinc-900 shadow-lg hover:bg-white transition-all"
                  title="Abrir / Imprimir"
                >
                  <Printer className="h-5 w-5" />
                </button>
                <button 
                  aria-label="Fechar visualizador"
                  onClick={() => setAttachmentPreview(null)}
                  className="rounded-full bg-white/90 p-2 text-zinc-900 shadow-lg hover:bg-white transition-all"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="p-4 bg-zinc-50 overflow-y-auto max-h-[80vh] flex flex-col items-center">
                <div className="w-full relative group">
                  {attachmentPreview.urls[attachmentPreview.index].toLowerCase().endsWith('.pdf') ? (
                    <iframe 
                      src={attachmentPreview.urls[attachmentPreview.index]} 
                      className="w-full h-[75vh] rounded-xl"
                    />
                  ) : (
                    <div className="flex justify-center">
                      <img 
                        src={attachmentPreview.urls[attachmentPreview.index]} 
                        alt="Comprovante" 
                        className="max-w-full h-auto rounded-xl shadow-sm"
                      />
                    </div>
                  )}

                  {/* Navigation Buttons */}
                  {attachmentPreview.urls.length > 1 && (
                    <>
                      <button
                        aria-label="Comprovante anterior"
                        onClick={() => setAttachmentPreview(prev => prev ? ({ ...prev, index: (prev.index - 1 + prev.urls.length) % prev.urls.length }) : null)}
                        className="absolute left-4 top-1/2 -translate-y-1/2 rounded-full bg-white/90 p-3 text-zinc-900 shadow-xl opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-all hover:bg-white"
                      >
                        <ArrowUpRight className="h-6 w-6 -rotate-135" />
                      </button>
                      <button
                        aria-label="Próximo comprovante"
                        onClick={() => setAttachmentPreview(prev => prev ? ({ ...prev, index: (prev.index + 1) % prev.urls.length }) : null)}
                        className="absolute right-4 top-1/2 -translate-y-1/2 rounded-full bg-white/90 p-3 text-zinc-900 shadow-xl opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-all hover:bg-white"
                      >
                        <ArrowUpRight className="h-6 w-6 rotate-45" />
                      </button>
                    </>
                  )}
                </div>
              </div>
              
              <div className="p-4 flex items-center justify-between border-t border-zinc-100 bg-white">
                <div className="flex items-center gap-2">
                  <div className="p-2 rounded-lg bg-emerald-50 text-emerald-600">
                    <FileText size={18} />
                  </div>
                  <div>
                    <p className="text-sm font-bold text-zinc-900">
                      Anexo {attachmentPreview.index + 1} de {attachmentPreview.urls.length}
                    </p>
                    <p className="text-[10px] text-zinc-400 uppercase tracking-widest font-bold">Documento Digitalizado</p>
                  </div>
                </div>
                <div className="flex gap-2">
                  <button 
                    onClick={() => setAttachmentPreview(null)}
                    className="rounded-xl border border-zinc-200 px-6 py-2 text-sm font-bold text-zinc-600 hover:bg-zinc-50 transition-all"
                  >
                    Fechar
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <ImportStatementModal
        isOpen={showImportModal}
        onClose={() => setShowImportModal(false)}
        defaultAccount={activeAccountTab}
        categories={categories}
        existingTransactions={transactions}
        onImported={(_count, firstDate) => {
          if (firstDate) {
            const [y, m] = firstDate.split('-').map(Number);
            if (y && m) {
              setSelectedYear(y);
              setSelectedMonth(m - 1);
            }
          }
          fetchData();
        }}
      />
    </motion.div>
  );
};
