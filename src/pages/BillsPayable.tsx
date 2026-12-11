import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useConfirm } from '../components/ConfirmDialog';
import {
  CalendarCheck2,
  ChevronLeft,
  ChevronRight,
  Plus,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Search,
  Sparkles,
  Link2,
  RotateCcw,
  Pencil,
  Trash2,
  Calendar,
  Ban,
  Loader2,
  Settings2,
  ListChecks,
  X,
  Check,
  Wallet,
  Eye,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiService } from '../services/apiService';
import { useAuth } from '../contexts/AuthContext';
import { BillStatus, Category, MonthlyBillItem, RecurringBill, Transaction } from '../types';
import { cn, formatCurrency, formatDate, parseAmount } from '../lib/utils';
import {
  formatIsoDateParts,
  formatYearMonth,
  isInternalTransfer,
  isOpeningBalance,
  sumAmounts,
} from '../domain/finance';

const MONTH_NAMES_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

function normalizeText(str: string): string {
  return (str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function getDueDateIso(year: number, monthIndex0: number, dueDay: number): string {
  const lastDay = new Date(year, monthIndex0 + 1, 0).getDate();
  const clampedDay = Math.min(Math.max(1, dueDay), lastDay);
  return formatIsoDateParts(year, monthIndex0, clampedDay);
}

function getTodayIso(): string {
  const now = new Date();
  return formatIsoDateParts(now.getFullYear(), now.getMonth(), now.getDate());
}

interface UnifiedBillRow {
  key: string;
  monthlyItemId: string | null;
  recurringBillId: string | null;
  isRecurring: boolean;
  title: string;
  category_id: string | null;
  due_day: number;
  dueDateIso: string;
  expected_amount: number | null;
  status: BillStatus;
  paid_amount: number | null;
  paid_date: string | null;
  transaction_id: string | null;
  account: 'Corrente' | 'Poupança';
  notes: string | null;
  isOverdue: boolean;
  isDueSoon: boolean;
  suggestedTransactions: Transaction[];
  linkedTransaction?: Transaction;
}

type PayMode = 'create_tx' | 'link_tx' | 'checklist_only';

export const BillsPayable: React.FC = () => {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const canEdit = profile?.role === 'admin' || profile?.role === 'treasurer';

  const now = useMemo(() => new Date(), []);
  const [selectedYear, setSelectedYear] = useState(now.getFullYear());
  const [selectedMonth, setSelectedMonth] = useState(now.getMonth()); // 0-11
  const yearMonth = useMemo(
    () => formatYearMonth(selectedYear, selectedMonth),
    [selectedYear, selectedMonth]
  );

  const [activeTab, setActiveTab] = useState<'monthly' | 'recurring'>('monthly');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'overdue' | 'paid'>('all');
  const [searchTerm, setSearchTerm] = useState('');

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const [recurringBills, setRecurringBills] = useState<RecurringBill[]>([]);
  const [monthlyItems, setMonthlyItems] = useState<MonthlyBillItem[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);

  // Modais
  const [showRecurringModal, setShowRecurringModal] = useState(false);
  const [editingRecurring, setEditingRecurring] = useState<RecurringBill | null>(null);
  const [recForm, setRecForm] = useState({
    title: '',
    category_id: '',
    due_day: '10',
    default_amount: '',
    account: 'Corrente' as 'Corrente' | 'Poupança',
    notes: '',
    is_active: true,
  });

  const [showAdHocModal, setShowAdHocModal] = useState(false);
  const [editingAdHocId, setEditingAdHocId] = useState<string | null>(null);
  const [adHocForm, setAdHocForm] = useState({
    title: '',
    category_id: '',
    due_date: getDueDateIso(now.getFullYear(), now.getMonth(), now.getDate()),
    expected_amount: '',
    account: 'Corrente' as 'Corrente' | 'Poupança',
    notes: '',
  });

  const [showBulkScheduleModal, setShowBulkScheduleModal] = useState(false);
  const [bulkScheduleRows, setBulkScheduleRows] = useState<
    Array<{ id: string; title: string; due_day: string; default_amount: string }>
  >([]);

  const [payModalBill, setPayModalBill] = useState<UnifiedBillRow | null>(null);
  const [payMode, setPayMode] = useState<PayMode>('create_tx');
  const [payForm, setPayForm] = useState({
    paid_date: getTodayIso(),
    paid_amount: '',
    category_id: '',
    account: 'Corrente' as 'Corrente' | 'Poupança',
    notes: '',
    transaction_id: '',
  });

  const [showImportModal, setShowImportModal] = useState(false);
  const [importSelectedIds, setImportSelectedIds] = useState<string[]>([]);
  const [importDueDay, setImportDueDay] = useState('10');
  const [importDueDays, setImportDueDays] = useState<Record<string, string>>({});

  useEscapeKey(
    Boolean(payModalBill) || showRecurringModal || showAdHocModal || showBulkScheduleModal || showImportModal,
    () => {
      setPayModalBill(null);
      setShowRecurringModal(false);
      setShowAdHocModal(false);
      setShowBulkScheduleModal(false);
      setShowImportModal(false);
    }
  );

  const fetchData = async (targetYm = yearMonth) => {
    setLoading(true);
    try {
      const [billsRes, catsRes, txRes] = await Promise.all([
        apiService.getBills(targetYm),
        apiService.getCategories(),
        apiService.getTransactions(),
      ]);
      setRecurringBills(billsRes.recurringBills || []);
      setMonthlyItems(billsRes.monthlyItems || []);
      setCategories(catsRes || []);
      setTransactions(txRes || []);
    } catch (err: any) {
      toast.error(err.message || 'Erro ao carregar contas a pagar.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData(yearMonth);
  }, [yearMonth]);

  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const expenseCategories = useMemo(() => {
    const exp = categories.filter((c) => c.type === 'expense');
    const parentIds = new Set(exp.map((c) => c.parent_id).filter(Boolean));
    return exp.sort((a, b) => {
      const aParent = a.parent_id ? categoryMap.get(a.parent_id)?.name || '' : a.name;
      const bParent = b.parent_id ? categoryMap.get(b.parent_id)?.name || '' : b.name;
      const cmpParent = aParent.localeCompare(bParent);
      if (cmpParent !== 0) return cmpParent;
      const aIsRoot = !a.parent_id && parentIds.has(a.id);
      const bIsRoot = !b.parent_id && parentIds.has(b.id);
      if (aIsRoot !== bIsRoot) return aIsRoot ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }, [categories, categoryMap]);

  const getCategoryDisplayName = (catId: string | null) => {
    if (!catId) return 'Sem categoria';
    const cat = categoryMap.get(catId);
    if (!cat) return 'Categoria removida';
    if (cat.parent_id) {
      const parent = categoryMap.get(cat.parent_id);
      if (parent) return `${parent.name} › ${cat.name}`;
    }
    return cat.name;
  };

  // Despesas reais do mês selecionado (excluindo transferências internas e saldo inicial)
  const monthExpenseTransactions = useMemo(() => {
    return transactions
      .filter(
        (t) =>
          t.type === 'expense' &&
          t.date &&
          t.date.startsWith(yearMonth) &&
          !isInternalTransfer(t) &&
          !isOpeningBalance(t)
      )
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }, [transactions, yearMonth]);

  const txById = useMemo(() => new Map(transactions.map((t) => [t.id, t])), [transactions]);

  // Monta lista unificada do mês (contas fixas ativas + baixas salvas + contas avulsas)
  const unifiedRows = useMemo<UnifiedBillRow[]>(() => {
    const todayIso = getTodayIso();
    const soonLimitDate = new Date();
    soonLimitDate.setDate(soonLimitDate.getDate() + 3);
    const soonIso = formatIsoDateParts(
      soonLimitDate.getFullYear(),
      soonLimitDate.getMonth(),
      soonLimitDate.getDate()
    );

    const monthlyByRecurringId = new Map<string, MonthlyBillItem>();
    for (const item of monthlyItems) {
      if (item.recurring_bill_id) {
        monthlyByRecurringId.set(item.recurring_bill_id, item);
      }
    }

    const linkedTxIds = new Set(
      monthlyItems.map((m) => m.transaction_id).filter((id): id is string => Boolean(id))
    );

    const findSuggestions = (title: string, categoryId: string | null): Transaction[] => {
      const normTitle = normalizeText(title);
      const matches: Transaction[] = [];
      for (const tx of monthExpenseTransactions) {
        if (linkedTxIds.has(tx.id)) continue;
        if (categoryId && tx.category_id === categoryId) {
          matches.push(tx);
          continue;
        }
        const normDesc = normalizeText(tx.description || '');
        const normCat = normalizeText(categoryMap.get(tx.category_id)?.name || '');
        if (
          normTitle.length >= 4 &&
          (normDesc.includes(normTitle) ||
            normTitle.includes(normDesc) && normDesc.length >= 4 ||
            (normCat.length >= 4 && (normCat.includes(normTitle) || normTitle.includes(normCat))))
        ) {
          matches.push(tx);
        }
      }
      return matches;
    };

    const rows: UnifiedBillRow[] = [];
    const consumedMonthlyIds = new Set<string>();

    // 1. Contas fixas ativas
    for (const rec of recurringBills) {
      if (!rec.is_active) continue;
      const saved = monthlyByRecurringId.get(rec.id);
      if (saved) consumedMonthlyIds.add(saved.id);

      const status: BillStatus = saved?.status || 'pending';
      const dueDay = status === 'pending' ? rec.due_day : saved?.due_day ?? rec.due_day;
      const dueDateIso = getDueDateIso(selectedYear, selectedMonth, dueDay);
      const title = status === 'pending' ? rec.title : saved?.title || rec.title;
      const categoryId = status === 'pending' ? rec.category_id : saved?.category_id ?? rec.category_id;
      const expectedAmount =
        status === 'pending'
          ? rec.default_amount
          : saved?.expected_amount !== undefined && saved?.expected_amount !== null
          ? saved.expected_amount
          : rec.default_amount;
      const isOverdue = status === 'pending' && dueDateIso < todayIso;
      const isDueSoon = status === 'pending' && !isOverdue && dueDateIso <= soonIso;

      rows.push({
        key: `rec-${rec.id}`,
        monthlyItemId: saved?.id || null,
        recurringBillId: rec.id,
        isRecurring: true,
        title,
        category_id: categoryId,
        due_day: dueDay,
        dueDateIso,
        expected_amount: expectedAmount,
        status,
        paid_amount: saved?.paid_amount ?? null,
        paid_date: saved?.paid_date ?? null,
        transaction_id: saved?.transaction_id ?? null,
        account: saved?.account || rec.account || 'Corrente',
        notes: saved?.notes ?? rec.notes ?? null,
        isOverdue,
        isDueSoon,
        suggestedTransactions: status === 'pending' ? findSuggestions(title, categoryId) : [],
        linkedTransaction: saved?.transaction_id ? txById.get(saved.transaction_id) : undefined,
      });
    }

    // 2. Contas avulsas + histórico de contas fixas desativadas posteriormente
    for (const item of monthlyItems) {
      if (consumedMonthlyIds.has(item.id)) continue;
      const dueDateIso = getDueDateIso(selectedYear, selectedMonth, item.due_day);
      const isOverdue = item.status === 'pending' && dueDateIso < todayIso;
      const isDueSoon = item.status === 'pending' && !isOverdue && dueDateIso <= soonIso;

      rows.push({
        key: `mon-${item.id}`,
        monthlyItemId: item.id,
        recurringBillId: item.recurring_bill_id,
        isRecurring: Boolean(item.recurring_bill_id),
        title: item.title,
        category_id: item.category_id,
        due_day: item.due_day,
        dueDateIso,
        expected_amount: item.expected_amount,
        status: item.status,
        paid_amount: item.paid_amount,
        paid_date: item.paid_date,
        transaction_id: item.transaction_id,
        account: item.account || 'Corrente',
        notes: item.notes,
        isOverdue,
        isDueSoon,
        suggestedTransactions:
          item.status === 'pending' ? findSuggestions(item.title, item.category_id) : [],
        linkedTransaction: item.transaction_id ? txById.get(item.transaction_id) : undefined,
      });
    }

    // Ordena: Atrasadas -> Pendentes (por dia) -> Pagas (por dia) -> Dispensadas
    const rank = (r: UnifiedBillRow) => {
      if (r.isOverdue) return 0;
      if (r.status === 'pending') return 1;
      if (r.status === 'paid') return 2;
      return 3;
    };

    return rows.sort((a, b) => {
      const dr = rank(a) - rank(b);
      if (dr !== 0) return dr;
      if (a.due_day !== b.due_day) return a.due_day - b.due_day;
      return a.title.localeCompare(b.title);
    });
  }, [recurringBills, monthlyItems, selectedYear, selectedMonth, monthExpenseTransactions, categoryMap, txById]);

  // KPIs do mês
  const stats = useMemo(() => {
    const activeRows = unifiedRows.filter((r) => r.status !== 'skipped');
    const paidRows = activeRows.filter((r) => r.status === 'paid');
    const pendingRows = activeRows.filter((r) => r.status === 'pending');
    const overdueRows = pendingRows.filter((r) => r.isOverdue);
    const totalPaid = sumAmounts(paidRows.map((r) => r.paid_amount ?? r.expected_amount ?? 0));
    const totalExpectedPending = sumAmounts(pendingRows.map((r) => r.expected_amount ?? 0));
    const progressPct =
      activeRows.length > 0 ? Math.round((paidRows.length / activeRows.length) * 100) : 0;

    return {
      totalCount: activeRows.length,
      paidCount: paidRows.length,
      pendingCount: pendingRows.length,
      overdueCount: overdueRows.length,
      totalPaid,
      totalExpectedPending,
      progressPct,
    };
  }, [unifiedRows]);

  const filteredRows = useMemo(() => {
    const q = normalizeText(searchTerm);
    return unifiedRows.filter((r) => {
      if (statusFilter === 'pending' && r.status !== 'pending') return false;
      if (statusFilter === 'overdue' && !r.isOverdue) return false;
      if (statusFilter === 'paid' && r.status !== 'paid') return false;
      if (q) {
        const catName = normalizeText(getCategoryDisplayName(r.category_id));
        const titleNorm = normalizeText(r.title);
        const notesNorm = normalizeText(r.notes || '');
        if (!titleNorm.includes(q) && !catName.includes(q) && !notesNorm.includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [unifiedRows, statusFilter, searchTerm, categoryMap]);

  // Categorias elegíveis para importação rápida (folhas de despesa ainda não cadastradas)
  const importableCategories = useMemo(() => {
    const parentIds = new Set(expenseCategories.map((c) => c.parent_id).filter(Boolean));
    const existingCatIds = new Set(recurringBills.map((r) => r.category_id).filter(Boolean));
    const existingTitles = new Set(recurringBills.map((r) => normalizeText(r.title)));

    return expenseCategories.filter((c) => {
      const isParentGroup = !c.parent_id && parentIds.has(c.id);
      if (isParentGroup) return false;
      if (existingCatIds.has(c.id)) return false;
      if (existingTitles.has(normalizeText(c.name))) return false;
      const norm = normalizeText(c.name);
      if (norm.includes('transferencia') || norm.includes('poupanca') || norm.includes('oferta destino especifico')) {
        return false;
      }
      return true;
    });
  }, [expenseCategories, recurringBills]);

  const changeMonth = (delta: number) => {
    const d = new Date(selectedYear, selectedMonth + delta, 1);
    setSelectedYear(d.getFullYear());
    setSelectedMonth(d.getMonth());
  };

  const goToCurrentMonth = () => {
    const today = new Date();
    setSelectedYear(today.getFullYear());
    setSelectedMonth(today.getMonth());
  };

  // --- AÇÕES DE CONTA FIXA ---
  const openNewRecurringModal = () => {
    setEditingRecurring(null);
    setRecForm({
      title: '',
      category_id: '',
      due_day: '10',
      default_amount: '',
      account: 'Corrente',
      notes: '',
      is_active: true,
    });
    setShowRecurringModal(true);
  };

  const openEditRecurringModal = (rec: RecurringBill) => {
    setEditingRecurring(rec);
    setRecForm({
      title: rec.title,
      category_id: rec.category_id || '',
      due_day: String(rec.due_day || 10),
      default_amount: rec.default_amount !== null ? String(rec.default_amount) : '',
      account: rec.account || 'Corrente',
      notes: rec.notes || '',
      is_active: rec.is_active,
    });
    setShowRecurringModal(true);
  };

  const handleSaveRecurring = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recForm.title.trim()) {
      toast.error('Informe o nome da conta fixa.');
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        title: recForm.title.trim(),
        category_id: recForm.category_id || null,
        due_day: Math.min(31, Math.max(1, Number(recForm.due_day) || 10)),
        default_amount: recForm.default_amount.trim() ? parseAmount(recForm.default_amount) : null,
        account: recForm.account,
        notes: recForm.notes.trim() || null,
        is_active: recForm.is_active,
      };
      if (editingRecurring) {
        await apiService.updateRecurringBill(editingRecurring.id, payload);
        toast.success('Conta fixa atualizada!');
      } else {
        await apiService.createRecurringBill(payload);
        toast.success('Conta fixa cadastrada! Ela aparecerá automaticamente todo mês.');
      }
      setShowRecurringModal(false);
      await fetchData(yearMonth);
    } catch (err: any) {
      toast.error(err.message || 'Erro ao salvar conta fixa.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleRecurringActive = async (rec: RecurringBill) => {
    try {
      await apiService.updateRecurringBill(rec.id, { is_active: !rec.is_active });
      toast.success(rec.is_active ? 'Conta fixa pausada.' : 'Conta fixa reativada.');
      await fetchData(yearMonth);
    } catch (err: any) {
      toast.error(err.message || 'Erro ao alterar status da conta fixa.');
    }
  };

  const handleDeleteRecurring = async (rec: RecurringBill) => {
    const ok = await confirm({
      title: 'Excluir conta fixa',
      description: `Deseja excluir a conta fixa "${rec.title}"? Os meses já pagos continuarão preservados no histórico.`,
      confirmLabel: 'Excluir conta fixa',
      variant: 'danger',
    });
    if (!ok) {
      return;
    }
    try {
      await apiService.deleteRecurringBill(rec.id);
      toast.success('Conta fixa removida.');
      await fetchData(yearMonth);
    } catch (err: any) {
      toast.error(err.message || 'Erro ao excluir conta fixa.');
    }
  };

  // --- IMPORTAÇÃO RÁPIDA DAS CATEGORIAS ---
  const openImportCategoriesModal = () => {
    // Pré-seleciona contas tipicamente mensais (água, luz, internet, côngrua, salário, contabilidade, etc.)
    const commonKeywords = [
      'agua',
      'luz',
      'internet',
      'congrua',
      'salario',
      'contabilidade',
      'plano de saude',
      'vigilancia',
      'taxa',
      'paf',
      'bem estar',
      'seguro de vida',
      'aluguel',
      'imovel',
    ];
    const suggested = importableCategories
      .filter((c) => {
        const n = normalizeText(c.name);
        return commonKeywords.some((kw) => n.includes(kw));
      })
      .map((c) => c.id);
    setImportSelectedIds(suggested);
    setImportDueDay('10');
    const initialDays: Record<string, string> = {};
    for (const c of importableCategories) {
      initialDays[c.id] = '10';
    }
    setImportDueDays(initialDays);
    setShowImportModal(true);
  };

  const handleBulkImportCategories = async () => {
    if (importSelectedIds.length === 0) {
      toast.error('Selecione pelo menos uma categoria.');
      return;
    }
    setSubmitting(true);
    try {
      const fallbackDay = Math.min(31, Math.max(1, Number(importDueDay) || 10));
      const itemsToCreate = importSelectedIds
        .map((id) => categoryMap.get(id))
        .filter((c): c is Category => Boolean(c))
        .map((cat) => {
          const customDay = Number(importDueDays[cat.id]);
          const dueDayNum =
            Number.isFinite(customDay) && customDay >= 1 && customDay <= 31
              ? Math.floor(customDay)
              : fallbackDay;
          return {
            title: cat.name,
            category_id: cat.id,
            due_day: dueDayNum,
            default_amount: null,
            account: 'Corrente' as const,
            notes: null,
            is_active: true,
          };
        });

      await apiService.bulkCreateRecurringBills(itemsToCreate);
      toast.success(`${itemsToCreate.length} conta(s) fixa(s) cadastrada(s) com sucesso!`);
      setShowImportModal(false);
      await fetchData(yearMonth);
    } catch (err: any) {
      toast.error(err.message || 'Erro ao importar contas.');
    } finally {
      setSubmitting(false);
    }
  };

  // --- AJUSTAR VENCIMENTOS EM LOTE ---
  const openBulkScheduleModal = () => {
    setBulkScheduleRows(
      recurringBills.map((r) => ({
        id: r.id,
        title: r.title,
        due_day: String(r.due_day || 10),
        default_amount: r.default_amount !== null && r.default_amount > 0 ? String(r.default_amount) : '',
      }))
    );
    setShowBulkScheduleModal(true);
  };

  const handleSaveBulkSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (bulkScheduleRows.length === 0) return;
    setSubmitting(true);
    try {
      const payload = bulkScheduleRows.map((row) => ({
        id: row.id,
        due_day: Math.min(31, Math.max(1, Number(row.due_day) || 10)),
        default_amount: row.default_amount.trim() ? parseAmount(row.default_amount) : null,
      }));
      await apiService.bulkUpdateRecurringSchedule(payload);
      toast.success('Datas de vencimento atualizadas com sucesso!');
      setShowBulkScheduleModal(false);
      await fetchData(yearMonth);
    } catch (err: any) {
      toast.error(err.message || 'Erro ao salvar vencimentos.');
    } finally {
      setSubmitting(false);
    }
  };

  const openEditRowFromMonthly = (row: UnifiedBillRow) => {
    if (row.isRecurring && row.recurringBillId) {
      const rec = recurringBills.find((r) => r.id === row.recurringBillId);
      if (rec) {
        openEditRecurringModal(rec);
        return;
      }
    }
    if (row.monthlyItemId) {
      setEditingAdHocId(row.monthlyItemId);
      setAdHocForm({
        title: row.title,
        category_id: row.category_id || '',
        due_date: row.dueDateIso,
        expected_amount:
          row.expected_amount !== null && row.expected_amount > 0 ? String(row.expected_amount) : '',
        account: row.account || 'Corrente',
        notes: row.notes || '',
      });
      setShowAdHocModal(true);
    }
  };

  // --- CONTA AVULSA DO MÊS ---
  const openNewAdHocModal = () => {
    setEditingAdHocId(null);
    setAdHocForm({
      title: '',
      category_id: '',
      due_date: getDueDateIso(selectedYear, selectedMonth, Math.min(28, now.getDate())),
      expected_amount: '',
      account: 'Corrente',
      notes: '',
    });
    setShowAdHocModal(true);
  };

  const handleSaveAdHoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adHocForm.title.trim()) {
      toast.error('Informe o nome da conta.');
      return;
    }
    if (!adHocForm.due_date || !/^\d{4}-\d{2}-\d{2}$/.test(adHocForm.due_date)) {
      toast.error('Informe uma data de vencimento válida.');
      return;
    }
    const [yStr, mStr, dStr] = adHocForm.due_date.split('-');
    const targetYearMonth = `${yStr}-${mStr}`;
    const dueDayNum = Math.min(31, Math.max(1, Number(dStr) || 10));

    setSubmitting(true);
    try {
      const payload = {
        year_month: targetYearMonth,
        title: adHocForm.title.trim(),
        category_id: adHocForm.category_id || null,
        due_day: dueDayNum,
        expected_amount: adHocForm.expected_amount.trim()
          ? parseAmount(adHocForm.expected_amount)
          : null,
        account: adHocForm.account,
        notes: adHocForm.notes.trim() || null,
      };

      if (editingAdHocId) {
        await apiService.updateMonthlyBill(editingAdHocId, payload);
        toast.success('Conta atualizada com sucesso!');
      } else {
        await apiService.createMonthlyBill(payload);
        toast.success(`Conta avulsa adicionada com vencimento em ${formatDate(adHocForm.due_date)}.`);
      }

      setShowAdHocModal(false);
      setEditingAdHocId(null);
      if (targetYearMonth !== yearMonth) {
        setSelectedYear(Number(yStr));
        setSelectedMonth(Number(mStr) - 1);
      } else {
        await fetchData(yearMonth);
      }
    } catch (err: any) {
      toast.error(err.message || 'Erro ao salvar conta avulsa.');
    } finally {
      setSubmitting(false);
    }
  };

  // --- BAIXA / PAGAMENTO ---
  const openPayModal = (row: UnifiedBillRow, preselectedTx?: Transaction) => {
    setPayModalBill(row);
    const hasSuggestion = Boolean(preselectedTx || row.suggestedTransactions.length > 0);
    const chosenTx = preselectedTx || row.suggestedTransactions[0];

    if (preselectedTx) {
      setPayMode('link_tx');
      setPayForm({
        paid_date: preselectedTx.date || getTodayIso(),
        paid_amount: String(preselectedTx.amount),
        category_id: preselectedTx.category_id || row.category_id || '',
        account: preselectedTx.account || row.account || 'Corrente',
        notes: row.notes || '',
        transaction_id: preselectedTx.id,
      });
    } else if (hasSuggestion && chosenTx) {
      setPayMode('link_tx');
      setPayForm({
        paid_date: chosenTx.date || getTodayIso(),
        paid_amount: String(chosenTx.amount),
        category_id: chosenTx.category_id || row.category_id || '',
        account: chosenTx.account || row.account || 'Corrente',
        notes: row.notes || '',
        transaction_id: chosenTx.id,
      });
    } else {
      setPayMode('create_tx');
      const defaultDate =
        yearMonth === formatYearMonth(now.getFullYear(), now.getMonth())
          ? getTodayIso()
          : row.dueDateIso;
      setPayForm({
        paid_date: defaultDate,
        paid_amount: row.expected_amount !== null ? String(row.expected_amount) : '',
        category_id: row.category_id || '',
        account: row.account || 'Corrente',
        notes: row.notes || '',
        transaction_id: '',
      });
    }
  };

  const handleQuickLinkSuggestion = async (row: UnifiedBillRow, tx: Transaction) => {
    setSubmitting(true);
    try {
      await apiService.payMonthlyBill({
        id: row.monthlyItemId,
        year_month: yearMonth,
        recurring_bill_id: row.recurringBillId,
        title: row.title,
        category_id: tx.category_id || row.category_id,
        due_day: row.due_day,
        expected_amount: row.expected_amount,
        status: 'paid',
        paid_amount: Number(tx.amount),
        paid_date: tx.date,
        transaction_id: tx.id,
        account: tx.account || row.account,
        notes: row.notes,
        createTransaction: false,
      });
      toast.success(`"${row.title}" marcada como PAGA e vinculada ao lançamento de ${formatCurrency(tx.amount)}!`);
      await fetchData(yearMonth);
    } catch (err: any) {
      toast.error(err.message || 'Erro ao vincular pagamento.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payModalBill) return;

    const parsedAmount = payForm.paid_amount.trim() ? parseAmount(payForm.paid_amount) : null;

    if (payMode === 'create_tx') {
      if (!parsedAmount || parsedAmount <= 0) {
        toast.error('Informe o valor pago para criar o lançamento no caixa.');
        return;
      }
      if (!payForm.paid_date) {
        toast.error('Informe a data do pagamento.');
        return;
      }
      if (!payForm.category_id) {
        toast.error('Selecione uma categoria para criar o lançamento no caixa.');
        return;
      }
    }

    if (payMode === 'link_tx' && !payForm.transaction_id) {
      toast.error('Selecione qual lançamento do mês deseja vincular.');
      return;
    }

    setSubmitting(true);
    try {
      const linkedTx = payMode === 'link_tx' ? txById.get(payForm.transaction_id) : undefined;
      await apiService.payMonthlyBill({
        id: payModalBill.monthlyItemId,
        year_month: yearMonth,
        recurring_bill_id: payModalBill.recurringBillId,
        title: payModalBill.title,
        category_id: payForm.category_id || linkedTx?.category_id || payModalBill.category_id,
        due_day: payModalBill.due_day,
        expected_amount: payModalBill.expected_amount,
        status: 'paid',
        paid_amount: linkedTx ? Number(linkedTx.amount) : parsedAmount,
        paid_date: linkedTx ? linkedTx.date : payForm.paid_date || getTodayIso(),
        transaction_id: payMode === 'link_tx' ? payForm.transaction_id : null,
        account: linkedTx ? linkedTx.account : payForm.account,
        notes: payForm.notes.trim() || null,
        createTransaction: payMode === 'create_tx',
      });

      toast.success(
        payMode === 'create_tx'
          ? `"${payModalBill.title}" paga e lançada automaticamente no caixa!`
          : payMode === 'link_tx'
          ? `"${payModalBill.title}" paga e vinculada ao lançamento existente!`
          : `"${payModalBill.title}" marcada como PAGA no checklist!`
      );
      setPayModalBill(null);
      await fetchData(yearMonth);
    } catch (err: any) {
      toast.error(err.message || 'Erro ao registrar pagamento.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleChangeBillStatus = async (row: UnifiedBillRow, newStatus: BillStatus) => {
    if (newStatus === 'pending' && row.transaction_id) {
      const ok = await confirm({
        title: 'Reabrir conta para Pendente',
        description: `Reabrir "${row.title}" para Pendente?\n\nObs.: O lançamento já existente na aba Lançamentos NÃO será apagado automaticamente.`,
        confirmLabel: 'Reabrir conta',
        variant: 'warning',
      });
      if (!ok) return;
    }
    setSubmitting(true);
    try {
      await apiService.payMonthlyBill({
        id: row.monthlyItemId,
        year_month: yearMonth,
        recurring_bill_id: row.recurringBillId,
        title: row.title,
        category_id: row.category_id,
        due_day: row.due_day,
        expected_amount: row.expected_amount,
        status: newStatus,
        paid_amount: null,
        paid_date: null,
        transaction_id: null,
        account: row.account,
        notes: row.notes,
        createTransaction: false,
      });
      toast.success(
        newStatus === 'skipped'
          ? `"${row.title}" dispensada neste mês.`
          : `"${row.title}" reaberta para Pendente.`
      );
      await fetchData(yearMonth);
    } catch (err: any) {
      toast.error(err.message || 'Erro ao atualizar conta.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteAdHoc = async (row: UnifiedBillRow) => {
    if (!row.monthlyItemId) return;
    const ok = await confirm({
      title: 'Remover conta avulsa',
      description: `Remover a conta avulsa "${row.title}" deste mês?`,
      confirmLabel: 'Remover',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      await apiService.deleteMonthlyBill(row.monthlyItemId);
      toast.success('Conta avulsa removida.');
      await fetchData(yearMonth);
    } catch (err: any) {
      toast.error(err.message || 'Erro ao remover conta.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-bold tracking-tight text-zinc-900">Contas a Pagar</h1>
            {!canEdit && (
              <span className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-medium text-zinc-600">
                <Eye size={12} /> Somente leitura
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-zinc-500">
            Acompanhe mês a mês todas as despesas fixas e avulsas da igreja — veja o que já está OK e o que falta pagar.
          </p>
        </div>

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            {recurringBills.length > 0 && (
              <button
                onClick={openBulkScheduleModal}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800 transition-colors hover:bg-amber-100"
              >
                <Calendar size={16} />
                Ajustar Vencimentos
              </button>
            )}
            {importableCategories.length > 0 && (
              <button
                onClick={openImportCategoriesModal}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700 transition-colors hover:bg-emerald-100"
              >
                <Sparkles size={16} />
                Importar Categorias
              </button>
            )}
            <button
              onClick={openNewAdHocModal}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-50"
            >
              <Plus size={16} />
              Conta Avulsa
            </button>
            <button
              onClick={openNewRecurringModal}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-emerald-700"
            >
              <Plus size={16} />
              Nova Conta Fixa
            </button>
          </div>
        )}
      </div>

      {/* Abas internas + Seletor de Mês */}
      <div className="flex flex-col gap-3 rounded-xl border border-zinc-200 bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-1 rounded-lg bg-zinc-100 p-1">
          <button
            onClick={() => setActiveTab('monthly')}
            className={cn(
              'inline-flex items-center gap-2 rounded-md px-3.5 py-1.5 text-sm font-medium transition-colors',
              activeTab === 'monthly'
                ? 'bg-white text-emerald-700 shadow-sm'
                : 'text-zinc-600 hover:text-zinc-900'
            )}
          >
            <ListChecks size={16} />
            Acompanhamento Mensal
          </button>
          <button
            onClick={() => setActiveTab('recurring')}
            className={cn(
              'inline-flex items-center gap-2 rounded-md px-3.5 py-1.5 text-sm font-medium transition-colors',
              activeTab === 'recurring'
                ? 'bg-white text-emerald-700 shadow-sm'
                : 'text-zinc-600 hover:text-zinc-900'
            )}
          >
            <Settings2 size={16} />
            Contas Fixas ({recurringBills.filter((r) => r.is_active).length})
          </button>
        </div>

        {activeTab === 'monthly' && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              aria-label="Mês anterior"
              onClick={() => changeMonth(-1)}
              className="rounded-lg border border-zinc-200 p-2 text-zinc-600 hover:bg-zinc-50"
              title="Mês anterior"
            >
              <ChevronLeft size={16} />
            </button>
            <div className="min-w-[145px] text-center text-sm font-semibold text-zinc-900">
              {MONTH_NAMES_PT[selectedMonth]} de {selectedYear}
            </div>
            <button
              aria-label="Próximo mês"
              onClick={() => changeMonth(1)}
              className="rounded-lg border border-zinc-200 p-2 text-zinc-600 hover:bg-zinc-50"
              title="Próximo mês"
            >
              <ChevronRight size={16} />
            </button>
            {(selectedYear !== now.getFullYear() || selectedMonth !== now.getMonth()) && (
              <button
                onClick={goToCurrentMonth}
                className="rounded-lg bg-zinc-100 px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-200"
              >
                Mês Atual
              </button>
            )}
          </div>
        )}
      </div>

      {loading ? (
        <div className="flex h-64 items-center justify-center rounded-xl border border-zinc-200 bg-white">
          <Loader2 className="h-8 w-8 animate-spin text-emerald-600" />
        </div>
      ) : activeTab === 'monthly' ? (
        <>
          {/* Cards de Resumo */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-zinc-200 bg-white p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium uppercase tracking-wider text-zinc-500">
                  Progresso do Mês
                </span>
                <CalendarCheck2 className="h-4 w-4 text-emerald-600" />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-bold text-zinc-900">
                  {stats.paidCount} / {stats.totalCount}
                </span>
                <span className="text-xs font-semibold text-emerald-600">
                  ({stats.progressPct}% OK)
                </span>
              </div>
              <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-zinc-100">
                <div
                  className="h-full rounded-full bg-emerald-600 transition-all duration-300"
                  style={{ width: `${stats.progressPct}%` }}
                />
              </div>
            </div>

            <div className="rounded-xl border border-zinc-200 bg-white p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium uppercase tracking-wider text-zinc-500">
                  Falta Pagar
                </span>
                {stats.overdueCount > 0 ? (
                  <AlertTriangle className="h-4 w-4 text-rose-500" />
                ) : (
                  <Clock className="h-4 w-4 text-amber-500" />
                )}
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span
                  className={cn(
                    'text-2xl font-bold',
                    stats.pendingCount === 0
                      ? 'text-emerald-600'
                      : stats.overdueCount > 0
                      ? 'text-rose-600'
                      : 'text-amber-600'
                  )}
                >
                  {stats.pendingCount}
                </span>
                <span className="text-xs text-zinc-500">
                  {stats.pendingCount === 1 ? 'conta pendente' : 'contas pendentes'}
                </span>
              </div>
              <p className="mt-2 text-xs text-zinc-500">
                {stats.overdueCount > 0 ? (
                  <span className="font-medium text-rose-600">
                    {stats.overdueCount} vencida(s) até hoje
                  </span>
                ) : stats.pendingCount === 0 && stats.totalCount > 0 ? (
                  <span className="font-medium text-emerald-600">Tudo em dia neste mês!</span>
                ) : (
                  'Nenhuma conta vencida'
                )}
              </p>
            </div>

            <div className="rounded-xl border border-zinc-200 bg-white p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium uppercase tracking-wider text-zinc-500">
                  Total Pago no Mês
                </span>
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              </div>
              <div className="mt-2 text-2xl font-bold text-emerald-700">
                {formatCurrency(stats.totalPaid)}
              </div>
              <p className="mt-2 text-xs text-zinc-500">
                Soma das contas marcadas como OK
              </p>
            </div>

            <div className="rounded-xl border border-zinc-200 bg-white p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium uppercase tracking-wider text-zinc-500">
                  Previsto Restante
                </span>
                <Wallet className="h-4 w-4 text-zinc-500" />
              </div>
              <div className="mt-2 text-2xl font-bold text-zinc-900">
                {formatCurrency(stats.totalExpectedPending)}
              </div>
              <p className="mt-2 text-xs text-zinc-500">
                Baseado nos valores previstos pendentes
              </p>
            </div>
          </div>

          {/* Filtros + Lista do Mês */}
          {unifiedRows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-zinc-300 bg-white p-10 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
                <CalendarCheck2 size={24} />
              </div>
              <h3 className="mt-4 text-base font-semibold text-zinc-900">
                Nenhuma conta cadastrada para {MONTH_NAMES_PT[selectedMonth]}/{selectedYear}
              </h3>
              <p className="mx-auto mt-1 max-w-md text-sm text-zinc-500">
                Cadastre as contas fixas da igreja (Água, Luz, Internet, Côngrua Pastoral, Salário Zelador, Contabilidade...) uma única vez e elas aparecerão automaticamente todo mês!
              </p>
              {canEdit && (
                <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                  {importableCategories.length > 0 && (
                    <button
                      onClick={openImportCategoriesModal}
                      className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-emerald-700"
                    >
                      <Sparkles size={16} />
                      Importar das Categorias de Despesa
                    </button>
                  )}
                  <button
                    onClick={openNewRecurringModal}
                    className="inline-flex items-center gap-2 rounded-lg border border-zinc-200 bg-white px-4 py-2.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50"
                  >
                    <Plus size={16} />
                    Cadastrar Manualmente
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white">
              {/* Barra de filtros */}
              <div className="flex flex-col gap-3 border-b border-zinc-100 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { id: 'all', label: `Todas (${unifiedRows.length})` },
                    { id: 'pending', label: `Falta Pagar (${stats.pendingCount})` },
                    { id: 'overdue', label: `Atrasadas (${stats.overdueCount})` },
                    { id: 'paid', label: `Pagas (${stats.paidCount})` },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      onClick={() => setStatusFilter(tab.id as any)}
                      className={cn(
                        'rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
                        statusFilter === tab.id
                          ? tab.id === 'overdue'
                            ? 'bg-rose-100 text-rose-700'
                            : 'bg-emerald-100 text-emerald-800'
                          : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200'
                      )}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="relative w-full sm:w-64">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Buscar conta ou categoria..."
                    className="w-full rounded-lg border border-zinc-200 py-1.5 pl-9 pr-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>
              </div>

              {/* Lista de contas */}
              <div className="divide-y divide-zinc-100">
                {filteredRows.length === 0 ? (
                  <div className="p-8 text-center text-sm text-zinc-500">
                    Nenhuma conta encontrada para o filtro selecionado.
                  </div>
                ) : (
                  filteredRows.map((row) => (
                    <div
                      key={row.key}
                      className={cn(
                        'flex flex-col gap-3 p-4 transition-colors sm:flex-row sm:items-center sm:justify-between',
                        row.status === 'paid' && 'bg-emerald-50/30',
                        row.status === 'skipped' && 'bg-zinc-50/70 opacity-70',
                        row.isOverdue && 'bg-rose-50/30'
                      )}
                    >
                      {/* Esquerda: Status + Info */}
                      <div className="flex items-start gap-3">
                        <div className="mt-0.5 shrink-0">
                          {row.status === 'paid' ? (
                            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                              <CheckCircle2 size={18} />
                            </div>
                          ) : row.status === 'skipped' ? (
                            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-zinc-200 text-zinc-500">
                              <Ban size={16} />
                            </div>
                          ) : row.isOverdue ? (
                            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-rose-100 text-rose-600">
                              <AlertTriangle size={17} />
                            </div>
                          ) : (
                            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-amber-100 text-amber-700">
                              <Clock size={17} />
                            </div>
                          )}
                        </div>

                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={cn(
                                'text-sm font-semibold text-zinc-900',
                                row.status === 'skipped' && 'line-through text-zinc-500'
                              )}
                            >
                              {row.title}
                            </span>

                            <span
                              className={cn(
                                'rounded-full px-2 py-0.5 text-[11px] font-medium',
                                row.isRecurring
                                  ? 'bg-zinc-100 text-zinc-600'
                                  : 'bg-blue-50 text-blue-700'
                              )}
                            >
                              {row.isRecurring ? 'Fixa' : 'Avulsa'}
                            </span>

                            {row.status === 'paid' && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                                <Check size={11} /> Paga
                              </span>
                            )}
                            {row.isOverdue && (
                              <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
                                Vencida
                              </span>
                            )}
                            {row.isDueSoon && (
                              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                                Vence em breve
                              </span>
                            )}
                            {row.status === 'skipped' && (
                              <span className="rounded-full bg-zinc-200 px-2 py-0.5 text-[11px] font-medium text-zinc-600">
                                Dispensada neste mês
                              </span>
                            )}
                          </div>

                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500">
                            {canEdit ? (
                              <button
                                type="button"
                                onClick={() => openEditRowFromMonthly(row)}
                                title="Clique para alterar a data de vencimento ou editar a conta"
                                className="inline-flex items-center gap-1 rounded px-1 -ml-1 font-medium text-zinc-700 hover:bg-zinc-100 hover:text-emerald-700 transition-colors"
                              >
                                <Calendar size={12} />
                                Venc.: {formatDate(row.dueDateIso)}
                                <Pencil size={10} className="opacity-60" />
                              </button>
                            ) : (
                              <span className="inline-flex items-center gap-1">
                                <Calendar size={12} />
                                Venc.: {formatDate(row.dueDateIso)}
                              </span>
                            )}
                            <span>• {getCategoryDisplayName(row.category_id)}</span>
                            <span>• {row.account}</span>
                            {row.status === 'paid' && row.paid_date && (
                              <span className="font-medium text-emerald-700">
                                • Pago em {formatDate(row.paid_date)}
                              </span>
                            )}
                            {row.status === 'paid' && row.transaction_id && (
                              <button
                                type="button"
                                onClick={() => navigate(`/lancamentos?highlight=${encodeURIComponent(row.transaction_id!)}`)}
                                title="Abrir lançamento vinculado no caixa"
                                className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline cursor-pointer"
                              >
                                <Link2 size={12} /> Vinculada ao Caixa
                              </button>
                            )}
                          </div>

                          {row.notes && (
                            <p className="mt-1 text-xs text-zinc-500 italic">{row.notes}</p>
                          )}

                          {/* Sugestão Inteligente de Lançamento Já Existente */}
                          {row.status === 'pending' && row.suggestedTransactions.length > 0 && (
                            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/80 px-2.5 py-1.5 text-xs text-emerald-900">
                              <Sparkles size={13} className="shrink-0 text-emerald-600" />
                              <span>
                                Encontrado nos Lançamentos:{' '}
                                <strong>{formatCurrency(row.suggestedTransactions[0].amount)}</strong>{' '}
                                em {formatDate(row.suggestedTransactions[0].date)} (
                                {row.suggestedTransactions[0].description})
                              </span>
                              {canEdit && (
                                <button
                                  disabled={submitting}
                                  onClick={() =>
                                    handleQuickLinkSuggestion(row, row.suggestedTransactions[0])
                                  }
                                  className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                                >
                                  <Check size={12} /> Vincular e dar OK
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Direita: Valores + Ações */}
                      <div className="flex flex-wrap items-center justify-between gap-3 sm:justify-end">
                        <div className="text-left sm:text-right">
                          {row.status === 'paid' ? (
                            <>
                              <div className="text-sm font-bold text-emerald-700">
                                {row.paid_amount !== null
                                  ? formatCurrency(row.paid_amount)
                                  : 'Pago (sem valor)'}
                              </div>
                              {row.expected_amount !== null &&
                                row.paid_amount !== null &&
                                Math.abs(row.paid_amount - row.expected_amount) >= 0.01 && (
                                  <div className="text-[11px] text-zinc-400">
                                    Previsto: {formatCurrency(row.expected_amount)}
                                  </div>
                                )}
                            </>
                          ) : (
                            <div className="text-sm font-semibold text-zinc-700">
                              {row.expected_amount !== null
                                ? formatCurrency(row.expected_amount)
                                : 'Valor variável'}
                            </div>
                          )}
                        </div>

                        {canEdit && (
                          <div className="flex items-center gap-1.5">
                            {row.status === 'pending' ? (
                              <>
                                <button
                                  onClick={() => openPayModal(row)}
                                  disabled={submitting}
                                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-emerald-700 disabled:opacity-50"
                                >
                                  <CheckCircle2 size={14} />
                                  Dar Baixa
                                </button>
                                <button
                                  onClick={() => openEditRowFromMonthly(row)}
                                  disabled={submitting}
                                  title="Editar vencimento / valor previsto"
                                  className="rounded-lg border border-zinc-200 p-1.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800"
                                >
                                  <Pencil size={14} />
                                </button>
                                <button
                                  onClick={() => handleChangeBillStatus(row, 'skipped')}
                                  disabled={submitting}
                                  title="Não houve cobrança neste mês (Dispensar)"
                                  className="rounded-lg border border-zinc-200 p-1.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-700"
                                >
                                  <Ban size={14} />
                                </button>
                                {!row.isRecurring && row.monthlyItemId && (
                                  <button
                                    onClick={() => handleDeleteAdHoc(row)}
                                    disabled={submitting}
                                    title="Excluir conta avulsa"
                                    className="rounded-lg border border-zinc-200 p-1.5 text-rose-500 hover:bg-rose-50"
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                )}
                              </>
                            ) : (
                              <button
                                onClick={() => handleChangeBillStatus(row, 'pending')}
                                disabled={submitting}
                                title="Reabrir conta para Pendente"
                                className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900"
                              >
                                <RotateCcw size={13} />
                                Reabrir
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </>
      ) : (
        /* ABA 2: GERENCIAMENTO DE CONTAS FIXAS MENSAIS */
        <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white">
          <div className="flex flex-col gap-3 border-b border-zinc-100 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-semibold text-zinc-900">
                Relação Padrão de Contas Fixas Mensais
              </h2>
              <p className="text-xs text-zinc-500">
                Todas as contas ativas abaixo aparecem automaticamente no checklist de cada mês.
              </p>
            </div>
            {canEdit && (
              <div className="flex items-center gap-2">
                {importableCategories.length > 0 && (
                  <button
                    onClick={openImportCategoriesModal}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
                  >
                    <Sparkles size={14} />
                    Importar das Categorias
                  </button>
                )}
                <button
                  onClick={openNewRecurringModal}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
                >
                  <Plus size={14} />
                  Adicionar Conta Fixa
                </button>
              </div>
            )}
          </div>

          {recurringBills.length === 0 ? (
            <div className="p-10 text-center text-sm text-zinc-500">
              Você ainda não cadastrou nenhuma conta fixa mensal.
            </div>
          ) : (
            <div className="divide-y divide-zinc-100">
              {recurringBills.map((rec) => (
                <div
                  key={rec.id}
                  className={cn(
                    'flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between',
                    !rec.is_active && 'bg-zinc-50 opacity-65'
                  )}
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-zinc-900">{rec.title}</span>
                      <span
                        className={cn(
                          'rounded-full px-2 py-0.5 text-[11px] font-medium',
                          rec.is_active
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-zinc-200 text-zinc-600'
                        )}
                      >
                        {rec.is_active ? 'Ativa' : 'Pausada'}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500">
                      <span>Todo dia {rec.due_day}</span>
                      <span>• {getCategoryDisplayName(rec.category_id)}</span>
                      <span>• {rec.account}</span>
                      <span>
                        •{' '}
                        {rec.default_amount !== null
                          ? `Valor previsto: ${formatCurrency(rec.default_amount)}`
                          : 'Valor variável'}
                      </span>
                    </div>
                    {rec.notes && <p className="mt-1 text-xs text-zinc-400 italic">{rec.notes}</p>}
                  </div>

                  {canEdit && (
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => handleToggleRecurringActive(rec)}
                        className="rounded-lg border border-zinc-200 px-2.5 py-1.5 text-xs font-medium text-zinc-600 hover:bg-zinc-50"
                      >
                        {rec.is_active ? 'Pausar' : 'Reativar'}
                      </button>
                      <button
                        onClick={() => openEditRecurringModal(rec)}
                        className="rounded-lg border border-zinc-200 p-1.5 text-zinc-600 hover:bg-zinc-50"
                        title="Editar"
                      >
                        <Pencil size={14} />
                      </button>
                      <button
                        onClick={() => handleDeleteRecurring(rec)}
                        className="rounded-lg border border-zinc-200 p-1.5 text-rose-500 hover:bg-rose-50"
                        title="Excluir"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* MODAL 1: DAR BAIXA / REGISTRAR PAGAMENTO */}
      {payModalBill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between border-b border-zinc-100 pb-3">
              <div>
                <h3 className="text-lg font-bold text-zinc-900">Registrar Pagamento</h3>
                <p className="text-xs text-zinc-500">
                  {payModalBill.title} · {MONTH_NAMES_PT[selectedMonth]}/{selectedYear}
                </p>
              </div>
              <button
                onClick={() => setPayModalBill(null)}
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleConfirmPayment} className="mt-4 space-y-4">
              {/* Escolha do Modo Híbrido */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-500">
                  Como registrar esta baixa?
                </label>

                <button
                  type="button"
                  onClick={() => setPayMode('create_tx')}
                  className={cn(
                    'flex w-full items-start gap-3 rounded-xl border p-3 text-left transition-colors',
                    payMode === 'create_tx'
                      ? 'border-emerald-500 bg-emerald-50/70'
                      : 'border-zinc-200 hover:bg-zinc-50'
                  )}
                >
                  <div
                    className={cn(
                      'mt-0.5 h-4 w-4 shrink-0 rounded-full border-2',
                      payMode === 'create_tx'
                        ? 'border-emerald-600 bg-emerald-600'
                        : 'border-zinc-300'
                    )}
                  />
                  <div>
                    <div className="text-sm font-semibold text-zinc-900">
                      Lançar no Caixa e marcar como Paga
                    </div>
                    <div className="text-xs text-zinc-500">
                      Cria automaticamente a despesa na aba Lançamentos e marca esta conta como OK.
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setPayMode('link_tx')}
                  className={cn(
                    'flex w-full items-start gap-3 rounded-xl border p-3 text-left transition-colors',
                    payMode === 'link_tx'
                      ? 'border-emerald-500 bg-emerald-50/70'
                      : 'border-zinc-200 hover:bg-zinc-50'
                  )}
                >
                  <div
                    className={cn(
                      'mt-0.5 h-4 w-4 shrink-0 rounded-full border-2',
                      payMode === 'link_tx'
                        ? 'border-emerald-600 bg-emerald-600'
                        : 'border-zinc-300'
                    )}
                  />
                  <div>
                    <div className="text-sm font-semibold text-zinc-900">
                      Vincular a um lançamento já existente ({monthExpenseTransactions.length})
                    </div>
                    <div className="text-xs text-zinc-500">
                      Use quando a despesa já foi lançada ou importada do extrato bancário — evita duplicidade.
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setPayMode('checklist_only')}
                  className={cn(
                    'flex w-full items-start gap-3 rounded-xl border p-3 text-left transition-colors',
                    payMode === 'checklist_only'
                      ? 'border-emerald-500 bg-emerald-50/70'
                      : 'border-zinc-200 hover:bg-zinc-50'
                  )}
                >
                  <div
                    className={cn(
                      'mt-0.5 h-4 w-4 shrink-0 rounded-full border-2',
                      payMode === 'checklist_only'
                        ? 'border-emerald-600 bg-emerald-600'
                        : 'border-zinc-300'
                    )}
                  />
                  <div>
                    <div className="text-sm font-semibold text-zinc-900">
                      Apenas marcar como Paga no checklist
                    </div>
                    <div className="text-xs text-zinc-500">
                      Não cria despesa em Lançamentos agora (apenas controle visual).
                    </div>
                  </div>
                </button>
              </div>

              {payMode === 'link_tx' ? (
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-700">
                    Selecione o lançamento de despesa em {MONTH_NAMES_PT[selectedMonth]}/{selectedYear}
                  </label>
                  <select
                    value={payForm.transaction_id}
                    onChange={(e) => {
                      const tx = txById.get(e.target.value);
                      setPayForm((prev) => ({
                        ...prev,
                        transaction_id: e.target.value,
                        paid_amount: tx ? String(tx.amount) : prev.paid_amount,
                        paid_date: tx ? tx.date : prev.paid_date,
                        account: tx ? tx.account : prev.account,
                      }));
                    }}
                    className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                    required
                  >
                    <option value="">-- Escolha um lançamento --</option>
                    {monthExpenseTransactions.map((tx) => (
                      <option key={tx.id} value={tx.id}>
                        {formatDate(tx.date)} — {formatCurrency(tx.amount)} — {tx.description} (
                        {categoryMap.get(tx.category_id)?.name || 'Sem cat.'})
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-zinc-700">
                        Data do Pagamento
                      </label>
                      <input
                        type="date"
                        value={payForm.paid_date}
                        onChange={(e) => setPayForm({ ...payForm, paid_date: e.target.value })}
                        required={payMode === 'create_tx'}
                        className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-zinc-700">
                        Valor Pago (R$)
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="0,00"
                        value={payForm.paid_amount}
                        onChange={(e) => setPayForm({ ...payForm, paid_amount: e.target.value })}
                        required={payMode === 'create_tx'}
                        className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-zinc-700">
                        Categoria {payMode === 'create_tx' && <span className="text-rose-500">*</span>}
                      </label>
                      <select
                        value={payForm.category_id}
                        onChange={(e) => setPayForm({ ...payForm, category_id: e.target.value })}
                        required={payMode === 'create_tx'}
                        className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      >
                        <option value="">Selecione...</option>
                        {expenseCategories.map((c) => (
                          <option key={c.id} value={c.id}>
                            {getCategoryDisplayName(c.id)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-zinc-700">
                        Conta Bancária
                      </label>
                      <select
                        value={payForm.account}
                        onChange={(e) =>
                          setPayForm({ ...payForm, account: e.target.value as 'Corrente' | 'Poupança' })
                        }
                        className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      >
                        <option value="Corrente">Conta Corrente</option>
                        <option value="Poupança">Conta Poupança</option>
                      </select>
                    </div>
                  </div>
                </>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-700">
                  Observação (opcional)
                </label>
                <input
                  type="text"
                  placeholder="Ex.: Pago via Pix, comprovante arquivado..."
                  value={payForm.notes}
                  onChange={(e) => setPayForm({ ...payForm, notes: e.target.value })}
                  className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>

              <div className="flex justify-end gap-2 border-t border-zinc-100 pt-4">
                <button
                  type="button"
                  onClick={() => setPayModalBill(null)}
                  className="rounded-lg border border-zinc-200 px-4 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
                >
                  {submitting && <Loader2 size={15} className="animate-spin" />}
                  Confirmar Pagamento
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: CRIAR / EDITAR CONTA FIXA MENSAL */}
      {showRecurringModal && (
        <div
          onClick={() => setShowRecurringModal(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-white p-6 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-zinc-100 pb-3">
              <h3 className="text-lg font-bold text-zinc-900">
                {editingRecurring ? 'Editar Conta Fixa' : 'Nova Conta Fixa Mensal'}
              </h3>
              <button
                onClick={() => setShowRecurringModal(false)}
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveRecurring} className="mt-4 space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-700">
                  Nome da Conta <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  placeholder="Ex.: Água, Luz, Côngrua Pastoral, Salário Zelador..."
                  value={recForm.title}
                  onChange={(e) => setRecForm({ ...recForm, title: e.target.value })}
                  required
                  className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-700">
                  Categoria de Despesa (usada para detecção automática no caixa)
                </label>
                <select
                  value={recForm.category_id}
                  onChange={(e) => setRecForm({ ...recForm, category_id: e.target.value })}
                  className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                >
                  <option value="">Sem categoria vinculada</option>
                  {expenseCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {getCategoryDisplayName(c.id)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-700">
                    Dia de Vencimento
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    value={recForm.due_day}
                    onChange={(e) => setRecForm({ ...recForm, due_day: e.target.value })}
                    required
                    className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-700">
                    Valor Previsto (opcional)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="Variável"
                    value={recForm.default_amount}
                    onChange={(e) => setRecForm({ ...recForm, default_amount: e.target.value })}
                    className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-700">
                  Conta Bancária Padrão
                </label>
                <select
                  value={recForm.account}
                  onChange={(e) =>
                    setRecForm({ ...recForm, account: e.target.value as 'Corrente' | 'Poupança' })
                  }
                  className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                >
                  <option value="Corrente">Conta Corrente</option>
                  <option value="Poupança">Conta Poupança</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-700">
                  Observações (opcional)
                </label>
                <input
                  type="text"
                  placeholder="Ex.: Débito automático, boleto por e-mail..."
                  value={recForm.notes}
                  onChange={(e) => setRecForm({ ...recForm, notes: e.target.value })}
                  className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>

              <div className="flex justify-end gap-2 border-t border-zinc-100 pt-4">
                <button
                  type="button"
                  onClick={() => setShowRecurringModal(false)}
                  className="rounded-lg border border-zinc-200 px-4 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {submitting && <Loader2 size={15} className="animate-spin" />}
                  Salvar Conta Fixa
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: NOVA / EDITAR CONTA AVULSA (SÓ ESTE MÊS) */}
      {showAdHocModal && (
        <div
          onClick={() => {
            setShowAdHocModal(false);
            setEditingAdHocId(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-white p-6 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-zinc-100 pb-3">
              <div>
                <h3 className="text-lg font-bold text-zinc-900">
                  {editingAdHocId ? 'Editar Conta Avulsa' : 'Nova Conta Avulsa'}
                </h3>
                <p className="text-xs text-zinc-500">
                  Escolha a data exata de vencimento desta conta pontual.
                </p>
              </div>
              <button
                onClick={() => {
                  setShowAdHocModal(false);
                  setEditingAdHocId(null);
                }}
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveAdHoc} className="mt-4 space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-700">
                  Descrição da Conta <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  placeholder="Ex.: 13º Salário, Conserto Ar-Condicionado, Seguro..."
                  value={adHocForm.title}
                  onChange={(e) => setAdHocForm({ ...adHocForm, title: e.target.value })}
                  required
                  className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-700">Categoria</label>
                <select
                  value={adHocForm.category_id}
                  onChange={(e) => setAdHocForm({ ...adHocForm, category_id: e.target.value })}
                  className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                >
                  <option value="">Sem categoria</option>
                  {expenseCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {getCategoryDisplayName(c.id)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-700">
                    Data de Vencimento <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    value={adHocForm.due_date}
                    onChange={(e) => setAdHocForm({ ...adHocForm, due_date: e.target.value })}
                    required
                    className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-700">
                    Valor Previsto (R$)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="0,00"
                    value={adHocForm.expected_amount}
                    onChange={(e) => setAdHocForm({ ...adHocForm, expected_amount: e.target.value })}
                    className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-700">
                    Conta Bancária
                  </label>
                  <select
                    value={adHocForm.account}
                    onChange={(e) =>
                      setAdHocForm({ ...adHocForm, account: e.target.value as 'Corrente' | 'Poupança' })
                    }
                    className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  >
                    <option value="Corrente">Conta Corrente</option>
                    <option value="Poupança">Conta Poupança</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-700">Observação</label>
                  <input
                    type="text"
                    placeholder="Opcional"
                    value={adHocForm.notes}
                    onChange={(e) => setAdHocForm({ ...adHocForm, notes: e.target.value })}
                    className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 border-t border-zinc-100 pt-4">
                <button
                  type="button"
                  onClick={() => {
                    setShowAdHocModal(false);
                    setEditingAdHocId(null);
                  }}
                  className="rounded-lg border border-zinc-200 px-4 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {submitting && <Loader2 size={15} className="animate-spin" />}
                  {editingAdHocId ? 'Salvar Alterações' : 'Adicionar ao Mês'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3B: AJUSTAR VENCIMENTOS EM LOTE (TODAS AS CONTAS FIXAS) */}
      {showBulkScheduleModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-zinc-100 p-5">
              <div>
                <h3 className="text-lg font-bold text-zinc-900">
                  Ajustar Datas de Vencimento das Contas Fixas
                </h3>
                <p className="text-xs text-zinc-500">
                  Defina o dia exato de vencimento (1 a 31) e, se desejar, o valor previsto de cada conta fixa mensal.
                </p>
              </div>
              <button
                onClick={() => setShowBulkScheduleModal(false)}
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveBulkSchedule} className="flex flex-1 flex-col overflow-hidden">
              <div className="grid grid-cols-12 gap-2 border-b border-zinc-100 bg-zinc-50 px-5 py-2.5 text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                <div className="col-span-6">Conta Fixa</div>
                <div className="col-span-3 text-center">Dia Venc. (1-31)</div>
                <div className="col-span-3 text-right">Valor Previsto</div>
              </div>

              <div className="flex-1 divide-y divide-zinc-100 overflow-y-auto px-5 py-2">
                {bulkScheduleRows.map((row, idx) => (
                  <div key={row.id} className="grid grid-cols-12 items-center gap-2 py-2.5">
                    <div className="col-span-6 truncate text-sm font-medium text-zinc-900" title={row.title}>
                      {row.title}
                    </div>
                    <div className="col-span-3 flex justify-center">
                      <input
                        type="number"
                        min={1}
                        max={31}
                        required
                        value={row.due_day}
                        onChange={(e) => {
                          const val = e.target.value;
                          setBulkScheduleRows((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, due_day: val } : item))
                          );
                        }}
                        className="w-full max-w-[76px] rounded-lg border border-zinc-200 px-1.5 py-1.5 text-center text-sm font-semibold text-zinc-900 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      />
                    </div>
                    <div className="col-span-3">
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="Variável"
                        value={row.default_amount}
                        onChange={(e) => {
                          const val = e.target.value;
                          setBulkScheduleRows((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, default_amount: val } : item
                            )
                          );
                        }}
                        className="w-full rounded-lg border border-zinc-200 px-2.5 py-1.5 text-right text-sm text-zinc-800 placeholder:text-zinc-400 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      />
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-zinc-100 p-4">
                <button
                  type="button"
                  onClick={() => setShowBulkScheduleModal(false)}
                  className="rounded-lg border border-zinc-200 px-4 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {submitting && <Loader2 size={15} className="animate-spin" />}
                  Salvar Vencimentos
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 4: IMPORTAÇÃO RÁPIDA DAS CATEGORIAS DE DESPESA */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <div className="max-h-[85vh] w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-xl flex flex-col">
            <div className="flex items-center justify-between border-b border-zinc-100 p-5">
              <div>
                <h3 className="text-lg font-bold text-zinc-900">Importar Contas das Categorias</h3>
                <p className="text-xs text-zinc-500">
                  Marque as contas fixas e já informe o dia de vencimento individual de cada uma.
                </p>
              </div>
              <button
                onClick={() => setShowImportModal(false)}
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100"
              >
                <X size={18} />
              </button>
            </div>

            <div className="border-b border-zinc-100 bg-zinc-50 px-5 py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <label className="text-xs font-medium text-zinc-700">Aplicar dia padrão:</label>
                <input
                  type="number"
                  min={1}
                  max={31}
                  value={importDueDay}
                  onChange={(e) => {
                    const val = e.target.value;
                    setImportDueDay(val);
                    setImportDueDays((prev) => {
                      const next: Record<string, string> = {};
                      for (const c of importableCategories) {
                        next[c.id] = val;
                      }
                      return { ...prev, ...next };
                    });
                  }}
                  className="w-16 rounded-lg border border-zinc-200 bg-white px-2 py-1 text-center text-sm"
                />
              </div>
              <button
                type="button"
                onClick={() =>
                  setImportSelectedIds(
                    importSelectedIds.length === importableCategories.length
                      ? []
                      : importableCategories.map((c) => c.id)
                  )
                }
                className="text-xs font-medium text-emerald-700 hover:underline"
              >
                {importSelectedIds.length === importableCategories.length
                  ? 'Desmarcar todas'
                  : 'Selecionar todas'}
              </button>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-zinc-100 px-5 py-2">
              {importableCategories.map((cat) => {
                const checked = importSelectedIds.includes(cat.id);
                return (
                  <div
                    key={cat.id}
                    className="flex items-center justify-between gap-3 py-2.5 hover:bg-zinc-50 rounded-lg px-2"
                  >
                    <label className="flex flex-1 cursor-pointer items-center gap-3 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setImportSelectedIds((prev) =>
                            prev.includes(cat.id)
                              ? prev.filter((id) => id !== cat.id)
                              : [...prev, cat.id]
                          )
                        }
                        className="h-4 w-4 rounded border-zinc-300 text-emerald-600 focus:ring-emerald-500"
                      />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-zinc-900">{cat.name}</div>
                        {cat.parent_id && (
                          <div className="text-xs text-zinc-500">
                            {categoryMap.get(cat.parent_id)?.name}
                          </div>
                        )}
                      </div>
                    </label>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[11px] text-zinc-500">Dia</span>
                      <input
                        type="number"
                        min={1}
                        max={31}
                        disabled={!checked}
                        value={importDueDays[cat.id] ?? importDueDay}
                        onChange={(e) =>
                          setImportDueDays((prev) => ({ ...prev, [cat.id]: e.target.value }))
                        }
                        className="w-14 rounded-lg border border-zinc-200 bg-white px-1.5 py-1 text-center text-xs font-semibold text-zinc-800 disabled:bg-zinc-100 disabled:text-zinc-400"
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-between border-t border-zinc-100 p-4">
              <span className="text-xs text-zinc-500">
                {importSelectedIds.length} selecionada(s)
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowImportModal(false)}
                  className="rounded-lg border border-zinc-200 px-4 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={submitting || importSelectedIds.length === 0}
                  onClick={handleBulkImportCategories}
                  className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {submitting && <Loader2 size={15} className="animate-spin" />}
                  Importar ({importSelectedIds.length})
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
