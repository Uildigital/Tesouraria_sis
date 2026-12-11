import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useConfirm } from '../components/ConfirmDialog';
import {
  Mail,
  Plus,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Upload,
  FileText,
  Image as ImageIcon,
  Eye,
  Pencil,
  Trash2,
  Link2,
  Sparkles,
  Loader2,
  X,
  ExternalLink,
  Calendar,
  Users,
  Wallet,
  Check,
  Receipt,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiService } from '../services/apiService';
import { useAuth } from '../contexts/AuthContext';
import { Category, Transaction, WorshipOffering, WorshipOfferingStatus } from '../types';
import { cn, formatCurrency, formatDate, parseAmount } from '../lib/utils';
import { compressImageForUpload } from '../lib/imageCompression';
import {
  formatIsoDateParts,
  formatYearMonth,
  isInternalTransfer,
  isOpeningBalance,
  sumAmounts,
  toCents,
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

const WEEKDAYS_PT = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado',
];

function getWeekdayLabel(isoDate: string): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return '';
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return WEEKDAYS_PT[dt.getDay()] || '';
}

function getTodayIso(): string {
  const now = new Date();
  return formatIsoDateParts(now.getFullYear(), now.getMonth(), now.getDate());
}

function getLastSundayIso(year: number, monthIndex0: number): string {
  const now = new Date();
  const isCurrentMonth = now.getFullYear() === year && now.getMonth() === monthIndex0;
  const ref = isCurrentMonth ? new Date(year, monthIndex0, now.getDate()) : new Date(year, monthIndex0, 1);
  if (isCurrentMonth) {
    ref.setDate(ref.getDate() - ref.getDay());
    if (ref.getMonth() !== monthIndex0) {
      return formatIsoDateParts(year, monthIndex0, now.getDate());
    }
  }
  return formatIsoDateParts(ref.getFullYear(), ref.getMonth(), ref.getDate());
}

function isPdfUrl(url: string): boolean {
  return /\.pdf(\?|$)/i.test(url);
}

type CashLinkMode = 'none' | 'create_tx' | 'link_tx';

interface LightboxState {
  title: string;
  items: Array<{ url: string; label: string }>;
  index: number;
}

export const WorshipOfferings: React.FC = () => {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const canEdit = profile?.role === 'admin' || profile?.role === 'treasurer';

  const now = useMemo(() => new Date(), []);
  const [selectedYear, setSelectedYear] = useState(now.getFullYear());
  const [selectedMonth, setSelectedMonth] = useState(now.getMonth());
  const yearMonth = useMemo(
    () => formatYearMonth(selectedYear, selectedMonth),
    [selectedYear, selectedMonth]
  );

  const [statusFilter, setStatusFilter] = useState<'all' | 'pending_deposit' | 'deposited'>('all');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [uploadingKind, setUploadingKind] = useState<'envelope' | 'receipt' | null>(null);

  const [offerings, setOfferings] = useState<WorshipOffering[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);

  const [lightbox, setLightbox] = useState<LightboxState | null>(null);

  // Modal de Cadastro / Edição
  const [showModal, setShowModal] = useState(false);

  useEscapeKey(showModal || Boolean(lightbox), () => {
    if (lightbox) setLightbox(null);
    else if (showModal) setShowModal(false);
  });
  const [editingOffering, setEditingOffering] = useState<WorshipOffering | null>(null);
  const [cashMode, setCashMode] = useState<CashLinkMode>('none');
  const [form, setForm] = useState({
    service_date: getTodayIso(),
    service_name: 'Culto de Domingo',
    envelope_amount: '',
    status: 'pending_deposit' as WorshipOfferingStatus,
    deposited_amount: '',
    deposit_date: '',
    account: 'Corrente' as 'Corrente' | 'Poupança',
    counted_by: '',
    notes: '',
    envelope_urls: [] as string[],
    receipt_urls: [] as string[],
    transaction_id: '',
    category_id: '',
  });

  const fetchData = async (targetYm = yearMonth) => {
    setLoading(true);
    try {
      const [offRes, catsRes, txRes] = await Promise.all([
        apiService.getWorshipOfferings(targetYm),
        apiService.getCategories(),
        apiService.getTransactions(),
      ]);
      setOfferings(offRes.items || []);
      setCategories(catsRes || []);
      setTransactions(txRes || []);
    } catch (err: any) {
      toast.error(err.message || 'Erro ao carregar ofertas de culto.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData(yearMonth);
  }, [yearMonth]);

  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const incomeCategories = useMemo(() => {
    const inc = categories.filter((c) => c.type === 'income');
    const parentIds = new Set(inc.map((c) => c.parent_id).filter(Boolean));
    return inc
      .filter((c) => !(!c.parent_id && parentIds.has(c.id)))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [categories]);

  const defaultOfferingCategoryId = useMemo(() => {
    const match = incomeCategories.find((c) => {
      const n = c.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      return n === 'ofertas' || n.includes('gasofilacio') || n.includes('oferta');
    });
    return match?.id || incomeCategories[0]?.id || '';
  }, [incomeCategories]);

  // Entradas reais do mês selecionado (e início do mês seguinte, pois domingo 30/31 pode ser depositado dia 01/02)
  const candidateIncomeTransactions = useMemo(() => {
    const nextMonthYm = formatYearMonth(selectedYear, selectedMonth + 1);
    return transactions
      .filter(
        (t) =>
          t.type === 'income' &&
          t.date &&
          (t.date.startsWith(yearMonth) || t.date.startsWith(`${nextMonthYm}-0`)) &&
          !isInternalTransfer(t) &&
          !isOpeningBalance(t)
      )
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }, [transactions, yearMonth, selectedYear, selectedMonth]);

  const txById = useMemo(() => new Map(transactions.map((t) => [t.id, t])), [transactions]);

  const linkedTxIds = useMemo(
    () => new Set(offerings.map((o) => o.transaction_id).filter((id): id is string => Boolean(id))),
    [offerings]
  );

  // Sugere entrada do caixa compatível (mesmo valor em centavos, ainda não vinculada)
  const findSuggestedTransaction = (offering: WorshipOffering): Transaction | undefined => {
    if (offering.transaction_id) return undefined;
    const targetCents = toCents(offering.deposited_amount ?? offering.envelope_amount);
    if (targetCents <= 0) return undefined;

    return candidateIncomeTransactions.find(
      (tx) => !linkedTxIds.has(tx.id) && toCents(tx.amount) === targetCents
    );
  };

  // KPIs do mês
  const stats = useMemo(() => {
    const totalCount = offerings.length;
    const depositedItems = offerings.filter((o) => o.status === 'deposited');
    const pendingItems = offerings.filter((o) => o.status === 'pending_deposit');
    const totalEnvelope = sumAmounts(offerings.map((o) => o.envelope_amount));
    const totalDeposited = sumAmounts(
      depositedItems.map((o) => o.deposited_amount ?? o.envelope_amount)
    );
    const totalPending = sumAmounts(pendingItems.map((o) => o.envelope_amount));
    const totalDocs = offerings.reduce(
      (acc, o) => acc + o.envelope_urls.length + o.receipt_urls.length,
      0
    );

    return {
      totalCount,
      depositedCount: depositedItems.length,
      pendingCount: pendingItems.length,
      totalEnvelope,
      totalDeposited,
      totalPending,
      totalDocs,
    };
  }, [offerings]);

  const filteredOfferings = useMemo(() => {
    if (statusFilter === 'all') return offerings;
    return offerings.filter((o) => o.status === statusFilter);
  }, [offerings, statusFilter]);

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

  const openNewModal = () => {
    setEditingOffering(null);
    setCashMode('none');
    setForm({
      service_date: getLastSundayIso(selectedYear, selectedMonth),
      service_name: 'Culto de Domingo',
      envelope_amount: '',
      status: 'pending_deposit',
      deposited_amount: '',
      deposit_date: getTodayIso(),
      account: 'Corrente',
      counted_by: '',
      notes: '',
      envelope_urls: [],
      receipt_urls: [],
      transaction_id: '',
      category_id: defaultOfferingCategoryId,
    });
    setShowModal(true);
  };

  const openEditModal = (off: WorshipOffering, focusDeposit = false) => {
    setEditingOffering(off);
    const nextStatus: WorshipOfferingStatus = focusDeposit ? 'deposited' : off.status;
    setCashMode(off.transaction_id ? 'link_tx' : 'none');
    setForm({
      service_date: off.service_date,
      service_name: off.service_name,
      envelope_amount: String(off.envelope_amount),
      status: nextStatus,
      deposited_amount:
        off.deposited_amount !== null
          ? String(off.deposited_amount)
          : focusDeposit
          ? String(off.envelope_amount)
          : '',
      deposit_date: off.deposit_date || (focusDeposit ? getTodayIso() : ''),
      account: off.account || 'Corrente',
      counted_by: off.counted_by || '',
      notes: off.notes || '',
      envelope_urls: [...off.envelope_urls],
      receipt_urls: [...off.receipt_urls],
      transaction_id: off.transaction_id || '',
      category_id: defaultOfferingCategoryId,
    });
    setShowModal(true);
  };

  const handleUploadFiles = async (files: FileList | null, kind: 'envelope' | 'receipt') => {
    if (!files || files.length === 0) return;
    setUploadingKind(kind);
    try {
      const folder = `offerings/${selectedYear}/${selectedMonth + 1}`;
      const uploadedUrls: string[] = [];

      for (const rawFile of Array.from(files)) {
        const prepared = await compressImageForUpload(rawFile);
        const url = await apiService.uploadFile(prepared, folder);
        uploadedUrls.push(url);
      }

      setForm((prev) => ({
        ...prev,
        envelope_urls:
          kind === 'envelope' ? [...prev.envelope_urls, ...uploadedUrls] : prev.envelope_urls,
        receipt_urls:
          kind === 'receipt' ? [...prev.receipt_urls, ...uploadedUrls] : prev.receipt_urls,
        // Se anexou comprovante de depósito, já facilita marcando como depositado
        status: kind === 'receipt' ? 'deposited' : prev.status,
        deposit_date:
          kind === 'receipt' && !prev.deposit_date ? getTodayIso() : prev.deposit_date,
        deposited_amount:
          kind === 'receipt' && !prev.deposited_amount && prev.envelope_amount
            ? prev.envelope_amount
            : prev.deposited_amount,
      }));

      toast.success(
        `${uploadedUrls.length} arquivo(s) enviado(s) com sucesso!`
      );
    } catch (err: any) {
      toast.error('Erro no envio do arquivo: ' + (err.message || 'falha no upload'));
    } finally {
      setUploadingKind(null);
    }
  };

  const handleQuickLinkTransaction = async (off: WorshipOffering, tx: Transaction) => {
    setSubmitting(true);
    try {
      await apiService.updateWorshipOffering(off.id, {
        status: 'deposited',
        deposited_amount: Number(tx.amount),
        deposit_date: tx.date,
        account: tx.account || off.account,
        transaction_id: tx.id,
      });
      toast.success(`Oferta vinculada ao lançamento de ${formatCurrency(tx.amount)}!`);
      await fetchData(yearMonth);
    } catch (err: any) {
      toast.error(err.message || 'Erro ao vincular lançamento.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const envVal = parseAmount(form.envelope_amount);
    if (!form.envelope_amount.trim() || !Number.isFinite(envVal) || envVal <= 0) {
      toast.error('Informe um valor válido (maior que zero) contado nos envelopes.');
      return;
    }

    const depVal = form.deposited_amount.trim() ? parseAmount(form.deposited_amount) : null;
    const isDeposited = form.status === 'deposited';

    if (cashMode === 'create_tx') {
      if (!form.category_id) {
        toast.error('Selecione a categoria de entrada para lançar no caixa.');
        return;
      }
      const effectiveVal = depVal && depVal > 0 ? depVal : envVal;
      if (effectiveVal <= 0) {
        toast.error('Informe um valor maior que zero para lançar no caixa.');
        return;
      }
    }

    if (cashMode === 'link_tx' && !form.transaction_id) {
      toast.error('Selecione qual lançamento de entrada deseja vincular.');
      return;
    }

    setSubmitting(true);
    try {
      const linkedTx = cashMode === 'link_tx' ? txById.get(form.transaction_id) : undefined;
      const payload = {
        service_date: form.service_date,
        service_name: form.service_name.trim() || 'Culto de Domingo',
        envelope_amount: envVal,
        status: isDeposited || cashMode !== 'none' ? ('deposited' as const) : ('pending_deposit' as const),
        deposited_amount:
          linkedTx
            ? Number(linkedTx.amount)
            : depVal !== null
            ? depVal
            : isDeposited
            ? envVal
            : null,
        deposit_date: linkedTx
          ? linkedTx.date
          : isDeposited || cashMode !== 'none'
          ? form.deposit_date || getTodayIso()
          : null,
        account: linkedTx ? linkedTx.account : form.account,
        counted_by: form.counted_by.trim() || null,
        notes: form.notes.trim() || null,
        envelope_urls: form.envelope_urls,
        receipt_urls: form.receipt_urls,
        transaction_id: cashMode === 'link_tx' ? form.transaction_id : cashMode === 'none' ? null : undefined,
        createTransaction: cashMode === 'create_tx' && !editingOffering?.transaction_id,
        category_id: cashMode === 'create_tx' ? form.category_id : null,
      };

      if (editingOffering) {
        await apiService.updateWorshipOffering(editingOffering.id, payload);
        toast.success(
          payload.createTransaction
            ? 'Oferta atualizada e lançada automaticamente no caixa!'
            : 'Registro de oferta atualizado!'
        );
      } else {
        await apiService.createWorshipOffering(payload);
        toast.success(
          payload.createTransaction
            ? 'Oferta registrada e lançada automaticamente no caixa!'
            : 'Oferta de culto registrada com sucesso!'
        );
      }

      setShowModal(false);
      const [yStr, mStr] = form.service_date.split('-');
      const targetYm = `${yStr}-${mStr}`;
      if (targetYm !== yearMonth) {
        setSelectedYear(Number(yStr));
        setSelectedMonth(Number(mStr) - 1);
      } else {
        await fetchData(yearMonth);
      }
    } catch (err: any) {
      toast.error(err.message || 'Erro ao salvar registro.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (off: WorshipOffering) => {
    const msg = off.transaction_id
      ? `Deseja excluir o registro "${off.service_name} (${formatDate(off.service_date)})"?\n\nObs.: O lançamento já existente na aba Lançamentos NÃO será apagado.`
      : `Deseja excluir o registro "${off.service_name} (${formatDate(off.service_date)})"?`;
    const ok = await confirm({
      title: 'Excluir oferta de culto',
      description: msg,
      confirmLabel: 'Excluir registro',
      variant: 'danger',
    });
    if (!ok) return;

    try {
      await apiService.deleteWorshipOffering(off.id);
      toast.success('Registro excluído.');
      await fetchData(yearMonth);
    } catch (err: any) {
      toast.error(err.message || 'Erro ao excluir registro.');
    }
  };

  const openGallery = (off: WorshipOffering, startUrl: string) => {
    const items = [
      ...off.envelope_urls.map((url, idx) => ({
        url,
        label: `Envelope / Contagem ${off.envelope_urls.length > 1 ? `#${idx + 1}` : ''}`.trim(),
      })),
      ...off.receipt_urls.map((url, idx) => ({
        url,
        label: `Comprovante de Depósito ${off.receipt_urls.length > 1 ? `#${idx + 1}` : ''}`.trim(),
      })),
    ];
    const startIdx = Math.max(
      0,
      items.findIndex((it) => it.url === startUrl)
    );
    setLightbox({
      title: `${off.service_name} — ${formatDate(off.service_date)}`,
      items,
      index: startIdx,
    });
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-bold tracking-tight text-zinc-900">Ofertas de Culto</h1>
            {!canEdit && (
              <span className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-medium text-zinc-600">
                <Eye size={12} /> Somente leitura
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-zinc-500">
            Arquivo visual dos envelopes de ofertas dos cultos e seus comprovantes de depósito bancário.
          </p>
        </div>

        {canEdit && (
          <button
            onClick={openNewModal}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-emerald-700"
          >
            <Plus size={16} />
            Registrar Oferta / Envelope
          </button>
        )}
      </div>

      {/* Seletor de Mês + Filtros */}
      <div className="flex flex-col gap-3 rounded-xl border border-zinc-200 bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'all', label: `Todos (${stats.totalCount})` },
            { id: 'pending_deposit', label: `Aguardando Depósito (${stats.pendingCount})` },
            { id: 'deposited', label: `Depositados (${stats.depositedCount})` },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setStatusFilter(tab.id as any)}
              className={cn(
                'rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
                statusFilter === tab.id
                  ? tab.id === 'pending_deposit'
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-emerald-100 text-emerald-800'
                  : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200'
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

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
      </div>

      {/* KPIs do Mês */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-zinc-200 bg-white p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-zinc-500">
              Cultos no Mês
            </span>
            <Mail className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-zinc-900">{stats.totalCount}</span>
            <span className="text-xs text-zinc-500">{stats.totalDocs} comprovante(s)</span>
          </div>
          <p className="mt-1 text-xs text-zinc-500">
            {stats.depositedCount} depositado(s) no banco
          </p>
        </div>

        <div className="rounded-xl border border-zinc-200 bg-white p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-zinc-500">
              Total nos Envelopes
            </span>
            <Wallet className="h-4 w-4 text-zinc-500" />
          </div>
          <div className="mt-2 text-2xl font-bold text-zinc-900">
            {formatCurrency(stats.totalEnvelope)}
          </div>
          <p className="mt-1 text-xs text-zinc-500">Soma das contagens dos cultos</p>
        </div>

        <div className="rounded-xl border border-zinc-200 bg-white p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-zinc-500">
              Total Depositado
            </span>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-emerald-700">
            {formatCurrency(stats.totalDeposited)}
          </div>
          <p className="mt-1 text-xs text-zinc-500">Confirmados no banco</p>
        </div>

        <div className="rounded-xl border border-zinc-200 bg-white p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-zinc-500">
              Aguardando Depósito
            </span>
            <Clock
              className={cn(
                'h-4 w-4',
                stats.pendingCount > 0 ? 'text-amber-500' : 'text-emerald-600'
              )}
            />
          </div>
          <div
            className={cn(
              'mt-2 text-2xl font-bold',
              stats.pendingCount > 0 ? 'text-amber-600' : 'text-emerald-600'
            )}
          >
            {formatCurrency(stats.totalPending)}
          </div>
          <p className="mt-1 text-xs text-zinc-500">
            {stats.pendingCount > 0
              ? `${stats.pendingCount} envelope(s) pendente(s)`
              : 'Tudo depositado!'}
          </p>
        </div>
      </div>

      {/* Lista de Cards dos Cultos */}
      {loading ? (
        <div className="flex h-64 items-center justify-center rounded-xl border border-zinc-200 bg-white">
          <Loader2 className="h-8 w-8 animate-spin text-emerald-600" />
        </div>
      ) : filteredOfferings.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-300 bg-white p-10 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
            <Mail size={24} />
          </div>
          <h3 className="mt-4 text-base font-semibold text-zinc-900">
            Nenhum registro de culto em {MONTH_NAMES_PT[selectedMonth]}/{selectedYear}
          </h3>
          <p className="mx-auto mt-1 max-w-md text-sm text-zinc-500">
            Fotografe o envelope de ofertas no domingo e anexe o comprovante de depósito bancário — tudo fica organizado e acessível para conferência!
          </p>
          {canEdit && (
            <button
              onClick={openNewModal}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700"
            >
              <Plus size={16} />
              Registrar Primeiro Culto do Mês
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {filteredOfferings.map((off) => {
            const diffCents =
              off.status === 'deposited' && off.deposited_amount !== null
                ? toCents(off.deposited_amount) - toCents(off.envelope_amount)
                : 0;
            const hasDiff = Math.abs(diffCents) > 0;
            const suggestedTx = findSuggestedTransaction(off);
            const linkedTx = off.transaction_id ? txById.get(off.transaction_id) : undefined;

            return (
              <div
                key={off.id}
                className={cn(
                  'overflow-hidden rounded-2xl border bg-white shadow-sm transition-shadow hover:shadow-md',
                  off.status === 'pending_deposit'
                    ? 'border-amber-200'
                    : hasDiff
                    ? 'border-rose-200'
                    : 'border-zinc-200'
                )}
              >
                {/* Cabeçalho do Card */}
                <div className="flex flex-col gap-3 border-b border-zinc-100 bg-zinc-50/70 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-3">
                    <div
                      className={cn(
                        'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl',
                        off.status === 'deposited'
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-amber-100 text-amber-700'
                      )}
                    >
                      {off.status === 'deposited' ? (
                        <CheckCircle2 size={20} />
                      ) : (
                        <Clock size={20} />
                      )}
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-bold text-zinc-900">{off.service_name}</h3>
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold',
                            off.status === 'deposited'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-800'
                          )}
                        >
                          {off.status === 'deposited' ? (
                            <>
                              <Check size={11} /> Depositado OK
                            </>
                          ) : (
                            'Aguardando Depósito'
                          )}
                        </span>
                        {hasDiff && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
                            <AlertTriangle size={11} />
                            Diferença: {diffCents > 0 ? '+' : ''}
                            {formatCurrency(diffCents / 100)}
                          </span>
                        )}
                        {off.transaction_id && (
                          <button
                            type="button"
                            onClick={() => navigate(`/lancamentos?highlight=${encodeURIComponent(off.transaction_id!)}`)}
                            title="Abrir lançamento vinculado no caixa"
                            className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700 hover:bg-blue-100 cursor-pointer"
                          >
                            <Link2 size={11} /> Vinculado ao Caixa
                          </button>
                        )}
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500">
                        <span className="inline-flex items-center gap-1 font-medium text-zinc-700">
                          <Calendar size={12} />
                          {getWeekdayLabel(off.service_date)}, {formatDate(off.service_date)}
                        </span>
                        <span>• Conta {off.account}</span>
                        {off.counted_by && (
                          <span className="inline-flex items-center gap-1">
                            • <Users size={12} /> {off.counted_by}
                          </span>
                        )}
                        {off.deposit_date && (
                          <span className="font-medium text-emerald-700">
                            • Depositado em {formatDate(off.deposit_date)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Valores + Ações */}
                  <div className="flex flex-wrap items-center justify-between gap-4 sm:justify-end">
                    <div className="flex items-center gap-5">
                      <div>
                        <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                          Envelope
                        </div>
                        <div className="text-base font-bold text-zinc-900">
                          {formatCurrency(off.envelope_amount)}
                        </div>
                      </div>
                      <div className="border-l border-zinc-200 pl-4">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                          Depositado
                        </div>
                        <div
                          className={cn(
                            'text-base font-bold',
                            off.status === 'deposited' ? 'text-emerald-700' : 'text-zinc-400'
                          )}
                        >
                          {off.deposited_amount !== null
                            ? formatCurrency(off.deposited_amount)
                            : 'Pendente'}
                        </div>
                      </div>
                    </div>

                    {canEdit && (
                      <div className="flex items-center gap-1.5">
                        {off.status === 'pending_deposit' && (
                          <button
                            onClick={() => openEditModal(off, true)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                          >
                            <Receipt size={13} />
                            Registrar Depósito
                          </button>
                        )}
                        <button
                          onClick={() => openEditModal(off, false)}
                          title="Editar registro / anexos"
                          className="rounded-lg border border-zinc-200 bg-white p-1.5 text-zinc-600 hover:bg-zinc-100"
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          onClick={() => handleDelete(off)}
                          title="Excluir registro"
                          className="rounded-lg border border-zinc-200 bg-white p-1.5 text-rose-500 hover:bg-rose-50"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Corpo do Card: Notas + Sugestão + Galeria lado a lado */}
                <div className="p-5 space-y-4">
                  {off.notes && (
                    <p className="rounded-lg bg-zinc-50 px-3 py-2 text-xs text-zinc-600 italic">
                      {off.notes}
                    </p>
                  )}

                  {linkedTx && (
                    <div className="flex items-center gap-2 rounded-lg border border-blue-100 bg-blue-50/60 px-3 py-2 text-xs text-blue-900">
                      <Link2 size={13} className="shrink-0 text-blue-600" />
                      <span>
                        Lançamento vinculado no caixa:{' '}
                        <strong>{formatCurrency(linkedTx.amount)}</strong> em{' '}
                        {formatDate(linkedTx.date)} — {linkedTx.description}
                      </span>
                    </div>
                  )}

                  {suggestedTx && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-900">
                      <div className="flex items-center gap-2">
                        <Sparkles size={14} className="shrink-0 text-emerald-600" />
                        <span>
                          Entrada compatível encontrada nos Lançamentos:{' '}
                          <strong>{formatCurrency(suggestedTx.amount)}</strong> em{' '}
                          {formatDate(suggestedTx.date)} ({suggestedTx.description})
                        </span>
                      </div>
                      {canEdit && (
                        <button
                          disabled={submitting}
                          onClick={() => handleQuickLinkTransaction(off, suggestedTx)}
                          className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          <Check size={12} /> Vincular e marcar Depositado
                        </button>
                      )}
                    </div>
                  )}

                  {/* Galeria lado a lado: Envelopes | Comprovantes de Depósito */}
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {/* Coluna 1: Envelopes */}
                    <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/50 p-3.5">
                      <div className="mb-2.5 flex items-center justify-between">
                        <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-zinc-600">
                          <Mail size={13} className="text-emerald-600" />
                          Envelopes / Contagem ({off.envelope_urls.length})
                        </span>
                      </div>

                      {off.envelope_urls.length === 0 ? (
                        <div className="flex h-24 items-center justify-center rounded-lg border border-dashed border-zinc-200 bg-white text-xs text-zinc-400">
                          Nenhuma foto de envelope anexada
                        </div>
                      ) : (
                        <div className="grid grid-cols-3 gap-2">
                          {off.envelope_urls.map((url, idx) => (
                            <button
                              key={`${off.id}-env-${idx}`}
                              type="button"
                              onClick={() => openGallery(off, url)}
                              className="group relative aspect-[4/3] overflow-hidden rounded-lg border border-zinc-200 bg-white text-left hover:border-emerald-500 transition-all"
                            >
                              {isPdfUrl(url) ? (
                                <div className="flex h-full flex-col items-center justify-center bg-rose-50/60 text-rose-600 p-2">
                                  <FileText size={22} />
                                  <span className="mt-1 text-[10px] font-semibold">PDF</span>
                                </div>
                              ) : (
                                <img
                                  src={url}
                                  alt={`Envelope ${idx + 1}`}
                                  loading="lazy"
                                  className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                                />
                              )}
                              <div className="absolute inset-0 flex items-center justify-center bg-black/0 opacity-0 transition-all group-hover:bg-black/30 group-hover:opacity-100">
                                <Eye size={18} className="text-white" />
                              </div>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Coluna 2: Comprovantes de Depósito */}
                    <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/50 p-3.5">
                      <div className="mb-2.5 flex items-center justify-between">
                        <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-zinc-600">
                          <Receipt size={13} className="text-emerald-600" />
                          Comprovantes de Depósito ({off.receipt_urls.length})
                        </span>
                        {canEdit && off.receipt_urls.length === 0 && (
                          <button
                            type="button"
                            onClick={() => openEditModal(off, true)}
                            className="text-[11px] font-semibold text-emerald-700 hover:underline"
                          >
                            + Anexar recibo
                          </button>
                        )}
                      </div>

                      {off.receipt_urls.length === 0 ? (
                        <div className="flex h-24 items-center justify-center rounded-lg border border-dashed border-zinc-200 bg-white text-xs text-zinc-400">
                          Nenhum comprovante de depósito anexado
                        </div>
                      ) : (
                        <div className="grid grid-cols-3 gap-2">
                          {off.receipt_urls.map((url, idx) => (
                            <button
                              key={`${off.id}-rec-${idx}`}
                              type="button"
                              onClick={() => openGallery(off, url)}
                              className="group relative aspect-[4/3] overflow-hidden rounded-lg border border-zinc-200 bg-white text-left hover:border-emerald-500 transition-all"
                            >
                              {isPdfUrl(url) ? (
                                <div className="flex h-full flex-col items-center justify-center bg-emerald-50/60 text-emerald-700 p-2">
                                  <FileText size={22} />
                                  <span className="mt-1 text-[10px] font-semibold">PDF</span>
                                </div>
                              ) : (
                                <img
                                  src={url}
                                  alt={`Comprovante ${idx + 1}`}
                                  loading="lazy"
                                  className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                                />
                              )}
                              <div className="absolute inset-0 flex items-center justify-center bg-black/0 opacity-0 transition-all group-hover:bg-black/30 group-hover:opacity-100">
                                <Eye size={18} className="text-white" />
                              </div>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* MODAL: REGISTRAR / EDITAR OFERTA DE CULTO */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 sm:p-5 backdrop-blur-sm">
          <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-zinc-200 px-6 py-4">
              <div>
                <h3 className="text-lg font-bold text-zinc-900">
                  {editingOffering ? 'Editar Oferta de Culto' : 'Registrar Oferta / Envelope'}
                </h3>
                <p className="text-xs text-zinc-500">
                  Anexe as fotos dos envelopes e o recibo do depósito bancário (imagens são otimizadas automaticamente).
                </p>
              </div>
              <button
                onClick={() => setShowModal(false)}
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100"
              >
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleSave} className="flex-1 overflow-y-auto p-6 space-y-6">
              {/* Bloco 1: Contagem do Culto */}
              <div className="space-y-4">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-700">
                  <Mail size={14} /> 1. Dados da Contagem / Envelopes
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-700">
                      Data do Culto <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="date"
                      required
                      value={form.service_date}
                      onChange={(e) => setForm({ ...form, service_date: e.target.value })}
                      className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs font-medium text-zinc-700">
                      Culto / Identificação <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="Ex.: Culto de Domingo (Manhã e Noite)"
                      value={form.service_name}
                      onChange={(e) => setForm({ ...form, service_name: e.target.value })}
                      className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-700">
                      Valor Contado no(s) Envelope(s) (R$) <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      required
                      placeholder="0,00"
                      value={form.envelope_amount}
                      onChange={(e) => setForm({ ...form, envelope_amount: e.target.value })}
                      className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm font-semibold focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-700">
                      Responsáveis pela Contagem (opcional)
                    </label>
                    <input
                      type="text"
                      placeholder="Ex.: Diác. João e Diác. Pedro"
                      value={form.counted_by}
                      onChange={(e) => setForm({ ...form, counted_by: e.target.value })}
                      className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                    />
                  </div>
                </div>

                {/* Upload Fotos dos Envelopes */}
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-700">
                    Fotos dos Envelopes / Ficha de Contagem
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-emerald-300 bg-emerald-50/70 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100">
                      {uploadingKind === 'envelope' ? (
                        <Loader2 size={15} className="animate-spin" />
                      ) : (
                        <Upload size={15} />
                      )}
                      {uploadingKind === 'envelope'
                        ? 'Otimizando e enviando...'
                        : 'Adicionar Foto(s) do Envelope'}
                      <input
                        type="file"
                        multiple
                        accept="image/*,application/pdf"
                        disabled={uploadingKind !== null}
                        className="hidden"
                        onChange={(e) => {
                          handleUploadFiles(e.target.files, 'envelope');
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>

                  {form.envelope_urls.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {form.envelope_urls.map((url, idx) => (
                        <div
                          key={`form-env-${idx}`}
                          className="relative h-16 w-20 overflow-hidden rounded-lg border border-zinc-200 bg-zinc-50"
                        >
                          {isPdfUrl(url) ? (
                            <div className="flex h-full items-center justify-center text-rose-600">
                              <FileText size={20} />
                            </div>
                          ) : (
                            <img src={url} alt="" className="h-full w-full object-cover" />
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setForm((prev) => ({
                                ...prev,
                                envelope_urls: prev.envelope_urls.filter((_, i) => i !== idx),
                              }))
                            }
                            className="absolute right-1 top-1 rounded-full bg-black/70 p-0.5 text-white hover:bg-rose-600"
                          >
                            <X size={11} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Bloco 2: Depósito Bancário */}
              <div className="space-y-4 border-t border-zinc-100 pt-5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-700">
                    <Receipt size={14} /> 2. Depósito Bancário e Comprovante
                  </div>
                  <div className="flex rounded-lg bg-zinc-100 p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setForm({ ...form, status: 'pending_deposit' })}
                      className={cn(
                        'rounded-md px-2.5 py-1 font-medium transition-colors',
                        form.status === 'pending_deposit'
                          ? 'bg-white text-amber-700 shadow-sm'
                          : 'text-zinc-600'
                      )}
                    >
                      Aguardando
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          status: 'deposited',
                          deposited_amount: prev.deposited_amount || prev.envelope_amount,
                          deposit_date: prev.deposit_date || getTodayIso(),
                        }))
                      }
                      className={cn(
                        'rounded-md px-2.5 py-1 font-medium transition-colors',
                        form.status === 'deposited'
                          ? 'bg-white text-emerald-700 shadow-sm'
                          : 'text-zinc-600'
                      )}
                    >
                      Já Depositado
                    </button>
                  </div>
                </div>

                {form.status === 'deposited' && (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-zinc-700">
                        Data do Depósito
                      </label>
                      <input
                        type="date"
                        value={form.deposit_date}
                        onChange={(e) => setForm({ ...form, deposit_date: e.target.value })}
                        className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-zinc-700">
                        Valor Depositado (R$)
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="0,00"
                        value={form.deposited_amount}
                        onChange={(e) => setForm({ ...form, deposited_amount: e.target.value })}
                        className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm font-semibold focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-zinc-700">Conta</label>
                      <select
                        value={form.account}
                        onChange={(e) =>
                          setForm({ ...form, account: e.target.value as 'Corrente' | 'Poupança' })
                        }
                        className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      >
                        <option value="Corrente">Conta Corrente</option>
                        <option value="Poupança">Conta Poupança</option>
                      </select>
                    </div>
                  </div>
                )}

                {/* Upload Comprovantes de Depósito */}
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-700">
                    Comprovante(s) de Depósito (Foto ou PDF)
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-zinc-300 bg-zinc-50 px-3.5 py-2 text-xs font-semibold text-zinc-700 hover:border-emerald-400 hover:bg-emerald-50/50">
                    {uploadingKind === 'receipt' ? (
                      <Loader2 size={15} className="animate-spin" />
                    ) : (
                      <ImageIcon size={15} />
                    )}
                    {uploadingKind === 'receipt'
                      ? 'Otimizando e enviando...'
                      : 'Adicionar Recibo de Depósito'}
                    <input
                      type="file"
                      multiple
                      accept="image/*,application/pdf"
                      disabled={uploadingKind !== null}
                      className="hidden"
                      onChange={(e) => {
                        handleUploadFiles(e.target.files, 'receipt');
                        e.target.value = '';
                      }}
                    />
                  </label>

                  {form.receipt_urls.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {form.receipt_urls.map((url, idx) => (
                        <div
                          key={`form-rec-${idx}`}
                          className="relative h-16 w-20 overflow-hidden rounded-lg border border-zinc-200 bg-zinc-50"
                        >
                          {isPdfUrl(url) ? (
                            <div className="flex h-full items-center justify-center text-emerald-700">
                              <FileText size={20} />
                            </div>
                          ) : (
                            <img src={url} alt="" className="h-full w-full object-cover" />
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setForm((prev) => ({
                                ...prev,
                                receipt_urls: prev.receipt_urls.filter((_, i) => i !== idx),
                              }))
                            }
                            className="absolute right-1 top-1 rounded-full bg-black/70 p-0.5 text-white hover:bg-rose-600"
                          >
                            <X size={11} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Integração Híbrida com Lançamentos */}
                <div className="space-y-2 rounded-xl border border-zinc-200 bg-zinc-50/70 p-3.5">
                  <div className="text-xs font-bold uppercase tracking-wider text-zinc-600">
                    3. Integração com Lançamentos (Híbrido)
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {[
                      {
                        id: 'none',
                        title: 'Só arquivar aqui',
                        desc: 'Não mexe no caixa',
                      },
                      {
                        id: 'link_tx',
                        title: 'Vincular ao caixa',
                        desc: 'Liga a depósito já lançado',
                      },
                      {
                        id: 'create_tx',
                        title: 'Lançar no caixa',
                        desc: 'Cria entrada automática',
                        disabled: Boolean(editingOffering?.transaction_id),
                      },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={opt.disabled}
                        onClick={() => {
                          setCashMode(opt.id as CashLinkMode);
                          if (opt.id !== 'none') {
                            setForm((prev) => ({
                              ...prev,
                              status: 'deposited',
                              deposited_amount: prev.deposited_amount || prev.envelope_amount,
                              deposit_date: prev.deposit_date || getTodayIso(),
                            }));
                          }
                        }}
                        className={cn(
                          'rounded-lg border p-2.5 text-left transition-colors disabled:opacity-45',
                          cashMode === opt.id
                            ? 'border-emerald-500 bg-emerald-50'
                            : 'border-zinc-200 bg-white hover:bg-zinc-50'
                        )}
                      >
                        <div className="text-xs font-semibold text-zinc-900">{opt.title}</div>
                        <div className="text-[11px] text-zinc-500">{opt.desc}</div>
                      </button>
                    ))}
                  </div>

                  {cashMode === 'create_tx' && (
                    <div className="pt-2">
                      <label className="mb-1 block text-xs font-medium text-zinc-700">
                        Categoria de Entrada em Lançamentos <span className="text-rose-500">*</span>
                      </label>
                      <select
                        value={form.category_id}
                        onChange={(e) => setForm({ ...form, category_id: e.target.value })}
                        required
                        className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      >
                        <option value="">Selecione...</option>
                        {incomeCategories.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.parent_id ? `${categoryMap.get(c.parent_id)?.name} › ` : ''}
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {cashMode === 'link_tx' && (
                    <div className="pt-2">
                      <label className="mb-1 block text-xs font-medium text-zinc-700">
                        Escolha o lançamento de entrada correspondente
                      </label>
                      <select
                        value={form.transaction_id}
                        onChange={(e) => setForm({ ...form, transaction_id: e.target.value })}
                        required
                        className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      >
                        <option value="">-- Selecione um lançamento --</option>
                        {candidateIncomeTransactions.map((tx) => (
                          <option key={tx.id} value={tx.id}>
                            {formatDate(tx.date)} — {formatCurrency(tx.amount)} — {tx.description}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-700">
                    Observações (opcional)
                  </label>
                  <input
                    type="text"
                    placeholder="Ex.: Inclui oferta especial de missões, notas conferidas..."
                    value={form.notes}
                    onChange={(e) => setForm({ ...form, notes: e.target.value })}
                    className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 border-t border-zinc-100 pt-4">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="rounded-lg border border-zinc-200 px-4 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting || uploadingKind !== null}
                  className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
                >
                  {submitting && <Loader2 size={15} className="animate-spin" />}
                  {editingOffering ? 'Salvar Alterações' : 'Salvar Registro'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* LIGHTBOX EM TELA CHEIA PARA ENVELOPES E COMPROVANTES */}
      {lightbox && lightbox.items[lightbox.index] && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
          onClick={() => setLightbox(null)}
        >
          <div
            className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-zinc-900 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-3 text-white">
              <div>
                <div className="text-sm font-bold">{lightbox.title}</div>
                <div className="text-xs text-zinc-400">
                  {lightbox.items[lightbox.index].label} ({lightbox.index + 1} de{' '}
                  {lightbox.items.length})
                </div>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={lightbox.items[lightbox.index].url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700"
                >
                  <ExternalLink size={13} /> Abrir original
                </a>
                <button
                  onClick={() => setLightbox(null)}
                  className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
                >
                  <X size={20} />
                </button>
              </div>
            </div>

            <div className="relative flex flex-1 items-center justify-center overflow-auto bg-black p-4 min-h-[60vh]">
              {isPdfUrl(lightbox.items[lightbox.index].url) ? (
                <iframe
                  src={lightbox.items[lightbox.index].url}
                  title="Comprovante PDF"
                  className="h-[72vh] w-full rounded-lg bg-white"
                />
              ) : (
                <img
                  src={lightbox.items[lightbox.index].url}
                  alt={lightbox.items[lightbox.index].label}
                  className="max-h-[75vh] max-w-full rounded-lg object-contain"
                />
              )}

              {lightbox.items.length > 1 && (
                <>
                  <button
                    onClick={() =>
                      setLightbox((prev) =>
                        prev
                          ? {
                              ...prev,
                              index: (prev.index - 1 + prev.items.length) % prev.items.length,
                            }
                          : null
                      )
                    }
                    className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full bg-white/90 p-2 text-zinc-900 shadow-lg hover:bg-white"
                  >
                    <ChevronLeft size={22} />
                  </button>
                  <button
                    onClick={() =>
                      setLightbox((prev) =>
                        prev ? { ...prev, index: (prev.index + 1) % prev.items.length } : null
                      )
                    }
                    className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full bg-white/90 p-2 text-zinc-900 shadow-lg hover:bg-white"
                  >
                    <ChevronRight size={22} />
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
