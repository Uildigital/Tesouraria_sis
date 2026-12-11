import React, { useEffect, useState, useMemo } from 'react';
import { 
  TrendingUp, 
  TrendingDown, 
  Wallet, 
  Clock,
  ArrowUpRight,
  ArrowDownRight,
  Calendar,
  CalendarCheck2,
  Mail,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Plus,
  RotateCcw
} from 'lucide-react';
import { 
  BarChart, 
  Bar, 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  ResponsiveContainer
} from 'recharts';
import { motion, AnimatePresence } from 'framer-motion';
import { useAuth } from '../contexts/AuthContext';
import { useSettings } from '../contexts/SettingsContext';
import { apiService } from '../services/apiService';
import { formatCurrency, formatDate, cn } from '../lib/utils';
import {
  formatIsoDateParts,
  formatYearMonth,
  getMonthDateRange,
  isInternalTransfer,
  isOpeningBalance,
  sumAmounts,
  sumSignedTransactions
} from '../domain/finance';
import { Transaction } from '../types';

import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';

export const Dashboard: React.FC = () => {
  const { canEdit } = useAuth();
  const { settings } = useSettings();
  const navigate = useNavigate();
  const [stats, setStats] = useState({
    previousBalance: 0,
    income: 0,
    expenses: 0,
    currentBalance: 0,
    correnteBalance: 0,
    poupancaBalance: 0
  });
  const [opsSummary, setOpsSummary] = useState({
    billsPending: 0,
    billsOverdue: 0,
    billsTotal: 0,
    envelopesPendingCount: 0,
    envelopesPendingAmount: 0,
  });
  const [recentTransactions, setRecentTransactions] = useState<Transaction[]>([]);
  const [allTxYears, setAllTxYears] = useState<number[]>([]);
  const [chartData, setChartData] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth());
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());

  const availableYears = useMemo(() => {
    const curr = new Date().getFullYear();
    const ys = new Set<number>([curr - 1, curr, curr + 1, ...allTxYears]);
    return Array.from(ys).sort((a, b) => a - b);
  }, [allTxYears]);

  useEffect(() => {
    fetchDashboardData(selectedMonth, selectedYear);
  }, [selectedMonth, selectedYear]);

  const fetchDashboardData = async (month: number, year: number) => {
    setLoading(true);
    setLoadError(null);

    const { startDate: startOfMonthStr, endDate: endOfMonthStr, yearMonth } = getMonthDateRange(year, month);
    const now = new Date();
    const todayIso = formatIsoDateParts(now.getFullYear(), now.getMonth(), now.getDate());

    try {
      const [transactions, billsRes, offeringsRes] = await Promise.all([
        apiService.getTransactions(),
        apiService.getBills(yearMonth).catch(() => ({ recurringBills: [], monthlyItems: [] })),
        apiService.getWorshipOfferings(yearMonth).catch(() => ({ items: [] })),
      ]);

      // Calcula pendências operacionais do mês (Contas a Pagar + Envelopes de Culto)
      const activeRec = (billsRes.recurringBills || []).filter((r: any) => r.is_active);
      const monthlyItems = billsRes.monthlyItems || [];
      const monthlyByRec = new Map<string, any>();
      for (const m of monthlyItems) {
        if (m.recurring_bill_id) monthlyByRec.set(m.recurring_bill_id, m);
      }
      let billsPending = 0;
      let billsOverdue = 0;
      let billsTotal = 0;
      const lastDayOfMonth = new Date(year, month + 1, 0).getDate();
      const consumedMonthly = new Set<string>();

      for (const r of activeRec) {
        const saved = monthlyByRec.get(r.id);
        if (saved) consumedMonthly.add(saved.id);
        const st = saved?.status || 'pending';
        if (st === 'skipped') continue;
        billsTotal++;
        if (st === 'pending') {
          billsPending++;
          const dIso = formatIsoDateParts(year, month, Math.min(Math.max(1, r.due_day || 10), lastDayOfMonth));
          if (dIso < todayIso) billsOverdue++;
        }
      }
      for (const m of monthlyItems) {
        if (consumedMonthly.has(m.id) || m.status === 'skipped') continue;
        billsTotal++;
        if (m.status === 'pending') {
          billsPending++;
          const dIso = formatIsoDateParts(year, month, Math.min(Math.max(1, m.due_day || 10), lastDayOfMonth));
          if (dIso < todayIso) billsOverdue++;
        }
      }

      const pendingEnvelopes = (offeringsRes.items || []).filter(
        (o: any) => o.status === 'pending_deposit'
      );
      setOpsSummary({
        billsPending,
        billsOverdue,
        billsTotal,
        envelopesPendingCount: pendingEnvelopes.length,
        envelopesPendingAmount: sumAmounts(pendingEnvelopes.map((o: any) => o.envelope_amount)),
      });

      if (transactions) {
        const yearsFound = new Set<number>();
        for (const t of transactions) {
          const y = Number((t.date || '').slice(0, 4));
          if (y >= 2020 && y <= 2100) yearsFound.add(y);
        }
        setAllTxYears(Array.from(yearsFound));

        const previousBalance = sumSignedTransactions(
          transactions.filter(t => t.date && t.date < startOfMonthStr)
        );

        const currentMonthTransactions = transactions.filter(
          t => t.date && t.date >= startOfMonthStr && t.date <= endOfMonthStr
        );

        const income = sumAmounts(
          currentMonthTransactions
            .filter(t => t.type === 'income' && !isInternalTransfer(t) && !isOpeningBalance(t))
            .map(t => t.amount)
        );

        const expenses = sumAmounts(
          currentMonthTransactions
            .filter(t => t.type === 'expense' && !isInternalTransfer(t) && !isOpeningBalance(t))
            .map(t => t.amount)
        );

        // Saldos acumulados até o final do mês selecionado (mantendo consistência contábil: Saldo Ant + Entradas - Saídas = Saldo)
        const transactionsUpToMonth = transactions.filter(t => t.date && t.date <= endOfMonthStr);

        const currentBalance = sumSignedTransactions(transactionsUpToMonth);

        const correnteBalance = sumSignedTransactions(
          transactionsUpToMonth.filter(t => t.account === 'Corrente' || !t.account)
        );

        const poupancaBalance = sumSignedTransactions(
          transactionsUpToMonth.filter(t => t.account === 'Poupança')
        );

        const sortedMonthTx = [...(currentMonthTransactions.length > 0 ? currentMonthTransactions : transactions)].sort((a, b) => {
          const dateA = new Date(`${a.date}T${a.time || '00:00'}`).getTime();
          const dateB = new Date(`${b.date}T${b.time || '00:00'}`).getTime();
          
          if (dateA !== dateB) {
            return dateB - dateA;
          }
          
          const createA = new Date(a.created_at || 0).getTime();
          const createB = new Date(b.created_at || 0).getTime();
          return createA - createB;
        });

        setStats({ previousBalance, income, expenses, currentBalance, correnteBalance, poupancaBalance });
        setRecentTransactions(sortedMonthTx.slice(0, 5));

        const monthsData: any[] = [];
        const monthNames = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
        
        for (let i = 5; i >= 0; i--) {
          const d = new Date(year, month - i, 1);
          const monthStr = formatYearMonth(d.getFullYear(), d.getMonth());
          const monthLabel = monthNames[d.getMonth()];
          
          const monthTransactions = transactions.filter(
            t => t.date && t.date.startsWith(monthStr) && !isInternalTransfer(t) && !isOpeningBalance(t)
          );
          const monthIncome = sumAmounts(
            monthTransactions.filter(t => t.type === 'income').map(t => t.amount)
          );
          const monthExpenses = sumAmounts(
            monthTransactions.filter(t => t.type === 'expense').map(t => t.amount)
          );
            
          monthsData.push({
            name: monthLabel,
            receita: monthIncome,
            despesa: monthExpenses
          });
        }
        setChartData(monthsData);
      }
    } catch (error: any) {
      console.error('Error fetching dashboard data:', error);
      setLoadError(error.message || 'Falha ao carregar os dados do painel.');
      toast.error('Erro ao carregar dashboard: ' + error.message);
    } finally {
      setLoading(false);
    }
  };

  const kpis = [
    { name: 'Saldo Anterior', value: stats.previousBalance, icon: Clock, color: 'text-zinc-500', bg: 'bg-zinc-50', delay: 0 },
    { name: 'Entradas (Mês)', value: stats.income, icon: TrendingUp, color: 'text-emerald-600', bg: 'bg-emerald-50', delay: 0.1 },
    { name: 'Saídas (Mês)', value: stats.expenses, icon: TrendingDown, color: 'text-rose-600', bg: 'bg-rose-50', delay: 0.2 },
    { name: 'Saldo em Caixa', value: stats.currentBalance, icon: Wallet, color: 'text-indigo-600', bg: 'bg-indigo-50', delay: 0.3 },
  ];

  const containerVariants = {
    hidden: { opacity: 0 },
    visible: {
      opacity: 1,
      transition: {
        staggerChildren: 0.1
      }
    }
  };

  const itemVariants = {
    hidden: { y: 20, opacity: 0 },
    visible: {
      y: 0,
      opacity: 1
    }
  };

  return (
    <motion.div 
      initial="hidden"
      animate="visible"
      variants={containerVariants}
      className="space-y-10 pb-12"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <motion.h2 
            variants={itemVariants}
            className="font-display text-4xl font-bold tracking-tight text-zinc-900"
          >
            Gestão Financeira
          </motion.h2>
          <motion.p 
            variants={itemVariants}
            className="mt-1 text-zinc-500"
          >
            Bem-vindo ao painel de controle da <span className="font-semibold text-zinc-900">{settings.app_name || 'Igreja'}</span>.
          </motion.p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {canEdit && (
            <motion.button 
              variants={itemVariants}
              onClick={() => navigate(`/lancamentos?novo=1`)}
              className="flex items-center gap-2 rounded-2xl bg-zinc-900 px-5 py-2.5 text-sm font-bold text-white hover:bg-zinc-800 transition-all shadow-lg shadow-zinc-200"
            >
              <Plus className="h-5 w-5" />
              Novo Lançamento
            </motion.button>
          )}
          <motion.div 
            variants={itemVariants}
            className="flex items-center gap-2 rounded-2xl bg-white px-3 py-2 shadow-sm border border-zinc-100"
          >
            <Calendar className="h-4 w-4 text-emerald-600" />
            <select 
              aria-label="Selecionar mês"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(parseInt(e.target.value))}
              className="bg-transparent text-sm font-medium text-zinc-600 focus:outline-none cursor-pointer"
            >
              {['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'].map((m, i) => (
                <option key={m} value={i}>{m}</option>
              ))}
            </select>
            <select 
              aria-label="Selecionar ano"
              value={selectedYear}
              onChange={(e) => setSelectedYear(parseInt(e.target.value))}
              className="bg-transparent text-sm font-medium text-zinc-600 focus:outline-none cursor-pointer border-l border-zinc-100 pl-2"
            >
              {availableYears.map(y => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
          </motion.div>
        </div>
      </div>

      {loadError && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4 text-sm text-rose-800">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-5 w-5 shrink-0 text-rose-600" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => fetchDashboardData(selectedMonth, selectedYear)}
            className="inline-flex items-center gap-1.5 self-start sm:self-auto rounded-xl bg-rose-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-rose-700"
          >
            <RotateCcw size={13} /> Tentar novamente
          </button>
        </div>
      )}

      <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
        {kpis.map((kpi) => (
          <motion.div 
            key={kpi.name}
            variants={itemVariants}
            whileHover={{ y: -5 }}
            className="premium-card p-4 sm:p-6"
          >
            <div className="flex items-center justify-between">
              <div className={cn("rounded-xl sm:rounded-2xl p-2 sm:p-3", kpi.bg)}>
                <kpi.icon className={cn("h-5 w-5 sm:h-6 sm:w-6", kpi.color)} />
              </div>
            </div>
            <div className="mt-4 sm:mt-6">
              <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">{kpi.name}</p>
              {loading ? (
                <div className="mt-2 h-7 sm:h-9 w-28 sm:w-36 animate-pulse rounded-lg bg-zinc-100" />
              ) : (
                <h3
                  className="mt-1 text-lg sm:text-3xl font-bold tracking-tight text-zinc-900 truncate tabular-nums"
                  title={formatCurrency(kpi.value)}
                >
                  {formatCurrency(kpi.value)}
                </h3>
              )}
            </div>
          </motion.div>
        ))}
      </div>

      {/* Painel de Pendências Operacionais do Mês */}
      {!loading && (opsSummary.billsTotal > 0 || opsSummary.envelopesPendingCount > 0) && (
        <motion.div variants={itemVariants} className="grid gap-4 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => navigate('/contas-a-pagar')}
            className={cn(
              "premium-card p-5 text-left flex items-center justify-between gap-4 border-l-4 transition-all hover:shadow-md",
              opsSummary.billsOverdue > 0
                ? "border-l-rose-500"
                : opsSummary.billsPending > 0
                ? "border-l-amber-500"
                : "border-l-emerald-500"
            )}
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <div
                className={cn(
                  "rounded-xl p-2.5 shrink-0",
                  opsSummary.billsOverdue > 0
                    ? "bg-rose-50 text-rose-600"
                    : opsSummary.billsPending > 0
                    ? "bg-amber-50 text-amber-600"
                    : "bg-emerald-50 text-emerald-600"
                )}
              >
                <CalendarCheck2 size={20} />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                  Contas a Pagar do Mês
                </p>
                <p className="mt-0.5 text-sm font-bold text-zinc-900">
                  {opsSummary.billsPending === 0 ? (
                    <span className="inline-flex items-center gap-1 text-emerald-700">
                      <CheckCircle2 size={14} /> Todas as {opsSummary.billsTotal} contas pagas!
                    </span>
                  ) : (
                    <>
                      {opsSummary.billsPending} pendente(s) de {opsSummary.billsTotal}
                      {opsSummary.billsOverdue > 0 && (
                        <span className="ml-1.5 text-rose-600">
                          · {opsSummary.billsOverdue} vencida(s)
                        </span>
                      )}
                    </>
                  )}
                </p>
              </div>
            </div>
            <ChevronRight className="h-5 w-5 shrink-0 text-zinc-400" />
          </button>

          <button
            type="button"
            onClick={() => navigate('/ofertas-de-culto')}
            className={cn(
              "premium-card p-5 text-left flex items-center justify-between gap-4 border-l-4 transition-all hover:shadow-md",
              opsSummary.envelopesPendingCount > 0 ? "border-l-amber-500" : "border-l-emerald-500"
            )}
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <div
                className={cn(
                  "rounded-xl p-2.5 shrink-0",
                  opsSummary.envelopesPendingCount > 0
                    ? "bg-amber-50 text-amber-600"
                    : "bg-emerald-50 text-emerald-600"
                )}
              >
                <Mail size={20} />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                  Ofertas de Culto (Envelopes)
                </p>
                <p className="mt-0.5 text-sm font-bold text-zinc-900">
                  {opsSummary.envelopesPendingCount === 0 ? (
                    <span className="inline-flex items-center gap-1 text-emerald-700">
                      <CheckCircle2 size={14} /> Nenhum envelope aguardando depósito
                    </span>
                  ) : (
                    <span className="text-amber-700">
                      {opsSummary.envelopesPendingCount} aguardando depósito (
                      {formatCurrency(opsSummary.envelopesPendingAmount)})
                    </span>
                  )}
                </p>
              </div>
            </div>
            <ChevronRight className="h-5 w-5 shrink-0 text-zinc-400" />
          </button>
        </motion.div>
      )}

      <motion.div 
        variants={itemVariants}
        className="grid gap-4 sm:grid-cols-2"
      >
        <div className="premium-card p-6 border-l-4 border-l-zinc-900">
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold uppercase tracking-widest text-zinc-400">Conta Corrente</p>
            <span className="text-xs font-bold text-zinc-900">{formatCurrency(stats.correnteBalance)}</span>
          </div>
          <div className="mt-2 h-1.5 w-full rounded-full bg-zinc-100">
            <div 
              className="h-full rounded-full bg-zinc-900" 
              style={{ width: `${Math.min(100, Math.max(0, (stats.correnteBalance / (stats.currentBalance || 1)) * 100))}%` }} 
            />
          </div>
        </div>
        <div className="premium-card p-6 border-l-4 border-l-indigo-600">
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold uppercase tracking-widest text-zinc-400">Poupança</p>
            <span className="text-xs font-bold text-indigo-600">{formatCurrency(stats.poupancaBalance)}</span>
          </div>
          <div className="mt-2 h-1.5 w-full rounded-full bg-zinc-100">
            <div 
              className="h-full rounded-full bg-indigo-600" 
              style={{ width: `${Math.min(100, Math.max(0, (stats.poupancaBalance / (stats.currentBalance || 1)) * 100))}%` }} 
            />
          </div>
        </div>
      </motion.div>

      <div className="grid gap-8 lg:grid-cols-3">
        <motion.div 
          variants={itemVariants}
          className="lg:col-span-2 premium-card p-5 sm:p-8"
        >
          <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="font-display text-2xl font-bold text-zinc-900">Fluxo de Caixa</h3>
              <p className="text-sm text-zinc-500">Comparativo de receitas e despesas nos últimos 6 meses.</p>
            </div>
            <div className="flex items-center gap-4">
              <div className="flex items-center gap-2">
                <div className="h-3 w-3 rounded-full bg-emerald-500" />
                <span className="text-xs font-medium text-zinc-500">Receitas</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="h-3 w-3 rounded-full bg-rose-500" />
                <span className="text-xs font-medium text-zinc-500">Despesas</span>
              </div>
            </div>
          </div>
          <div className="h-[320px] sm:h-[350px] w-full min-h-[320px] relative">
            {chartData.length > 0 && (
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={320}>
                <BarChart data={chartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f4f4f5" />
                  <XAxis 
                    dataKey="name" 
                    axisLine={false} 
                    tickLine={false} 
                    tick={{ fill: '#71717a', fontSize: 12 }} 
                    dy={10}
                  />
                  <YAxis 
                    axisLine={false} 
                    tickLine={false} 
                    width={58}
                    tick={{ fill: '#71717a', fontSize: 11 }} 
                    tickFormatter={(v) => {
                      const n = Number(v);
                      return Math.abs(n) >= 1000 ? `R$ ${(n / 1000).toFixed(0)}k` : `R$ ${n}`;
                    }}
                  />
                  <Tooltip 
                    cursor={{ fill: '#f8fafc' }}
                    formatter={(value: any) => [formatCurrency(value), ""]}
                    contentStyle={{ 
                      borderRadius: '20px', 
                      border: 'none', 
                      boxShadow: '0 20px 25px -5px rgb(0 0 0 / 0.1)',
                      padding: '12px 16px'
                    }}
                  />

                  <Bar 
                    dataKey="receita" 
                    name="Receitas"
                    fill="#10b981" 
                    radius={[4, 4, 0, 0]}
                    barSize={30}
                  />
                  <Bar 
                    dataKey="despesa" 
                    name="Despesas"
                    fill="#f43f5e" 
                    radius={[4, 4, 0, 0]}
                    barSize={30}
                  />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </motion.div>

        <motion.div 
          variants={itemVariants}
          className="premium-card p-5 sm:p-8"
        >
          <div className="mb-6 flex items-center justify-between">
            <h3 className="font-display text-2xl font-bold text-zinc-900">Atividade</h3>
            <button 
              onClick={() => navigate(`/lancamentos`)}
              className="text-xs font-bold uppercase tracking-widest text-emerald-600 hover:text-emerald-700"
            >
              Ver Tudo
            </button>
          </div>
          <div className="space-y-5">
            <AnimatePresence>
              {recentTransactions.map((t, index) => (
                <motion.div 
                  key={t.id}
                  initial={{ x: 20, opacity: 0 }}
                  animate={{ x: 0, opacity: 1 }}
                  transition={{ delay: index * 0.08 }}
                  onClick={() => navigate(`/lancamentos?highlight=${encodeURIComponent(t.id)}`)}
                  className="flex items-center justify-between gap-3 group cursor-pointer"
                >
                  <div className="flex items-center min-w-0">
                    <div className={cn(
                      "mr-3 flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl transition-transform group-hover:scale-105",
                      t.type === 'income' ? "bg-emerald-50 text-emerald-600" : "bg-rose-50 text-rose-600"
                    )}>
                      {t.type === 'income' ? <ArrowUpRight size={20} /> : <ArrowDownRight size={20} />}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-zinc-900 truncate group-hover:text-emerald-600 transition-colors">
                        {t.description}
                      </p>
                      <div className="flex items-center gap-2">
                        <p className="text-[11px] font-semibold text-zinc-500 truncate">
                          {t.category?.name || 'Sem Categoria'}
                        </p>
                        <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-600 shrink-0">
                          {t.account || 'Corrente'}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p className={cn(
                      "text-sm font-bold tabular-nums",
                      t.type === 'income' ? "text-emerald-600" : "text-rose-600"
                    )}>
                      {t.type === 'income' ? '+' : '-'}{formatCurrency(t.amount)}
                    </p>
                    <p className="text-[11px] text-zinc-500">
                      {formatDate(t.date)}
                    </p>
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
            
            {recentTransactions.length === 0 && !loading && (
              <div className="flex flex-col items-center justify-center py-12 text-center">
                <div className="mb-4 rounded-full bg-zinc-50 p-4">
                  <Clock className="h-8 w-8 text-zinc-300" />
                </div>
                <p className="text-sm font-medium text-zinc-500">Nenhuma transação recente.</p>
              </div>
            )}
          </div>
        </motion.div>
      </div>
    </motion.div>
  );
};

// Helper for conditional classes (since I'm using it in multiple places)
