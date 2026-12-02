import React, { useState, useEffect } from 'react';
import { 
  Building2, 
  Users, 
  Tags, 
  Bell, 
  Shield, 
  ChevronRight, 
  ArrowLeft,
  Save,
  Loader2,
  History,
  Globe,
  Church,
  Calendar,
  Image as ImageIcon
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useSettings } from '../contexts/SettingsContext';
import { CategoryManager } from '../components/CategoryManager';
import { AuditLogs } from '../components/AuditLogs';
import { apiService } from '../services/apiService';
import { motion, AnimatePresence } from 'framer-motion';
import { cn } from '../lib/utils';
import { toast } from 'sonner';

type SettingsView = 'menu' | 'org' | 'cats' | 'audit' | 'integrations';

export const Settings: React.FC = () => {
  const { profile } = useAuth();
  const { settings, updateSettings: saveGlobalSettings } = useSettings();
  const [activeView, setActiveView] = useState<SettingsView>('menu');
  const [isSaving, setIsSaving] = useState(false);
  
  const [churchName, setChurchName] = useState(settings.app_name);
  const [logoUrl, setLogoUrl] = useState(settings.app_logo);
  const [logoError, setLogoError] = useState(false);
  const [fiscalYearStart, setFiscalYearStart] = useState(settings.fiscal_year_start || '12');

  useEffect(() => {
    setChurchName(settings.app_name);
    setLogoUrl(settings.app_logo);
    setLogoError(false);
    setFiscalYearStart(settings.fiscal_year_start || '12');
  }, [settings]);

  if (profile?.role !== 'admin') {
    return (
      <div className="flex h-[60vh] flex-col items-center justify-center text-center">
        <Shield className="h-16 w-16 text-zinc-200 mb-4" />
        <h2 className="text-2xl font-bold text-zinc-900 font-display">Acesso Restrito</h2>
        <p className="text-zinc-500 max-w-md mt-2">Apenas administradores podem acessar as configurações do sistema.</p>
      </div>
    );
  }

  const sections = [
    { id: 'org', title: 'Organização', description: 'Nome da igreja e identidade visual', icon: Building2, color: 'text-emerald-600', bg: 'bg-emerald-50' },
    { id: 'cats', title: 'Categorias', description: 'Plano de contas e hierarquia de gastos', icon: Tags, color: 'text-amber-600', bg: 'bg-amber-50' },
    { id: 'audit', title: 'Logs de Auditoria', description: 'Histórico de ações e segurança', icon: History, color: 'text-rose-600', bg: 'bg-rose-50' },
    { id: 'integrations', title: 'Integrações', description: 'Conectar com n8n e bancos', icon: Globe, color: 'text-violet-600', bg: 'bg-violet-50' },
  ];

  const handleSaveSettings = async () => {
    setIsSaving(true);
    try {
      await saveGlobalSettings({
        app_name: churchName,
        app_logo: logoUrl,
        fiscal_year_start: fiscalYearStart
      });
      toast.success('Configurações salvas!');
    } catch (error: any) {
      toast.error('Erro ao salvar: ' + error.message);
    } finally {
      setIsSaving(false);
    }
  };

  const handleTestConnection = async () => {
    setIsSaving(true);
    try {
      const res = await fetch('/api/health');
      const data = await res.json();
      if (data.status === 'ok') {
        toast.success(`Conexão com ${data.backend || 'Backend'} estabelecida!`, {
          description: `Projeto: ${data.project}`
        });
      } else {
        toast.error('Falha na conexão', {
          description: 'Verifique as variáveis de ambiente.'
        });
      }
    } catch (error: any) {
      toast.error('Erro ao testar conexão: ' + error.message);
    } finally {
      setIsSaving(false);
    }
  };

  const handleResetCategories = async () => {
    if (!window.confirm('Isso irá apagar todas as categorias atuais e criar a nova estrutura hierárquica. Deseja continuar?')) return;
    
    setIsSaving(true);
    try {
      const res = await apiService.resetCategories();
      if (res.success) {
        toast.success('Estrutura de categorias atualizada!', {
          description: 'A nova hierarquia foi aplicada com sucesso.'
        });
      }
    } catch (error: any) {
      toast.error('Erro ao atualizar categorias: ' + error.message);
    } finally {
      setIsSaving(false);
    }
  };

  const handleExportCSV = async () => {
    setIsSaving(true);
    try {
      const transactions = await apiService.getTransactions();
      if (!transactions || transactions.length === 0) {
        toast.error('Não há dados para exportar.');
        return;
      }

      const sanitizeCsvCell = (raw: unknown): string => {
        let str = String(raw ?? '');
        // Proteção contra CSV Formula Injection (Excel/Calc)
        if (/^[=+\-@\t\r]/.test(str)) {
          str = `'${str}`;
        }
        return `"${str.replace(/"/g, '""')}"`;
      };

      // Separador ';' e BOM UTF-8 (\uFEFF) para abertura perfeita no Excel PT-BR
      const headers = ['Data', 'Hora', 'Descrição', 'Valor', 'Tipo', 'Conta', 'Categoria', 'Status', 'Observação'];
      const csvRows = [headers.join(';')];

      transactions.forEach(t => {
        const formattedAmount = Number(t.amount || 0).toFixed(2).replace('.', ',');
        const row = [
          sanitizeCsvCell(t.date),
          sanitizeCsvCell(t.time || ''),
          sanitizeCsvCell(t.description),
          sanitizeCsvCell(formattedAmount),
          sanitizeCsvCell(t.type === 'income' ? 'Entrada' : 'Saída'),
          sanitizeCsvCell(t.account || 'Corrente'),
          sanitizeCsvCell((t as any).category?.name || ''),
          sanitizeCsvCell(t.status === 'completed' ? 'Conciliado' : 'Pendente'),
          sanitizeCsvCell(t.observation || '')
        ];
        csvRows.push(row.join(';'));
      });

      const csvContent = '\uFEFF' + csvRows.join('\r\n');
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.setAttribute('href', url);
      link.setAttribute('download', `tesouraria_export_${new Date().toISOString().split('T')[0]}.csv`);
      link.style.visibility = 'hidden';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      
      toast.success('Dados exportados com sucesso!', {
        description: `${transactions.length} lançamentos processados.`
      });
    } catch (error: any) {
      toast.error('Erro ao exportar: ' + error.message);
    } finally {
      setIsSaving(false);
    }
  };

  const renderHeader = (title: string) => (
    <div className="mb-10 flex items-center gap-4">
      <button 
        onClick={() => setActiveView('menu')}
        className="rounded-2xl bg-white p-3 text-zinc-400 shadow-sm border border-zinc-100 hover:text-zinc-900 transition-all"
      >
        <ArrowLeft size={20} />
      </button>
      <div>
        <h2 className="font-display text-3xl font-bold text-zinc-900">{title}</h2>
        <p className="text-sm text-zinc-500">Configurações avançadas do sistema.</p>
      </div>
    </div>
  );

  return (
    <motion.div 
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="max-w-4xl mx-auto pb-12"
    >
      <AnimatePresence mode="wait">
        {activeView === 'menu' ? (
          <motion.div 
            key="menu"
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 20 }}
            className="space-y-8"
          >
            <div>
              <h2 className="font-display text-4xl font-bold tracking-tight text-zinc-900">Configurações</h2>
              <p className="mt-1 text-zinc-500">Personalize sua experiência e gerencie sua organização.</p>
            </div>

            <div className="grid gap-4">
              {sections.map((section) => (
                <button
                  key={section.id}
                  onClick={() => setActiveView(section.id as SettingsView)}
                  className="premium-card group flex items-center justify-between p-6 text-left"
                >
                  <div className="flex items-center gap-5">
                    <div className={cn("rounded-2xl p-4 transition-transform group-hover:scale-110", section.bg)}>
                      <section.icon className={cn("h-7 w-7", section.color)} />
                    </div>
                    <div>
                      <h3 className="font-bold text-zinc-900">{section.title}</h3>
                      <p className="text-sm text-zinc-500">{section.description}</p>
                    </div>
                  </div>
                  <ChevronRight className="h-5 w-5 text-zinc-300 group-hover:text-zinc-900 transition-colors" />
                </button>
              ))}
            </div>

            <div className="rounded-3xl bg-zinc-900 p-8 text-white shadow-xl relative overflow-hidden">
              <div className="relative z-10">
                <div className="flex items-center gap-3">
                  <div className="rounded-lg bg-emerald-500 p-1.5">
                    <Church className="h-4 w-4 text-white" />
                  </div>
                  <h4 className="text-sm font-bold">Plano Premium Ativo</h4>
                </div>
                <p className="mt-4 text-sm leading-relaxed text-zinc-400 max-w-md">
                  Sua organização está utilizando todos os recursos avançados, incluindo relatórios em PDF e logs de auditoria.
                </p>
                <button 
                  onClick={() => toast.info('Funcionalidade em desenvolvimento', { description: 'O gerenciamento de assinaturas estará disponível em breve.' })}
                  className="mt-6 rounded-xl bg-white/10 px-4 py-2 text-xs font-bold uppercase tracking-widest text-white hover:bg-white/20 transition-all"
                >
                  Gerenciar Assinatura
                </button>
              </div>
              <div className="absolute -right-10 -bottom-10 h-40 w-40 rounded-full bg-emerald-500/10 blur-3xl" />
            </div>
          </motion.div>
        ) : activeView === 'org' ? (
          <motion.div 
            key="org"
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -20 }}
            className="space-y-8"
          >
            {renderHeader('Organização')}
            
            <div className="premium-card p-8 space-y-8">
              <div className="grid gap-6">
                <div className="space-y-2">
                  <label className="text-sm font-bold text-zinc-700">Nome da Igreja / Organização</label>
                  <div className="relative">
                    <Church className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-400" size={18} />
                    <input 
                      type="text"
                      value={churchName}
                      onChange={(e) => setChurchName(e.target.value)}
                      placeholder="Ex: Igreja Batista Central"
                      className="w-full rounded-xl border border-zinc-200 bg-zinc-50 py-3 pl-12 pr-4 text-zinc-900 outline-none transition-all focus:border-emerald-500 focus:bg-white focus:ring-4 focus:ring-emerald-500/10"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="text-sm font-bold text-zinc-700">URL da Logo</label>
                  <div className="relative">
                    <ImageIcon className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-400" size={18} />
                    <input 
                      type="text"
                      value={logoUrl}
                      onChange={(e) => {
                        setLogoUrl(e.target.value);
                        setLogoError(false);
                      }}
                      placeholder="https://exemplo.com/logo.png"
                      className="w-full rounded-xl border border-zinc-200 bg-zinc-50 py-3 pl-12 pr-4 text-zinc-900 outline-none transition-all focus:border-emerald-500 focus:bg-white focus:ring-4 focus:ring-emerald-500/10"
                    />
                  </div>
                  <p className="text-xs text-zinc-500">Insira o link direto para a imagem da sua logo.</p>
                </div>

                <div className="space-y-2">
                  <label className="text-sm font-bold text-zinc-700">Ano Fiscal / Exercício Financeiro</label>
                  <div className="relative">
                    <Calendar className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-400" size={18} />
                    <select
                      value={fiscalYearStart}
                      onChange={(e) => setFiscalYearStart(e.target.value)}
                      className="w-full rounded-xl border border-zinc-200 bg-zinc-50 py-3 pl-12 pr-4 text-zinc-900 outline-none transition-all focus:border-emerald-500 focus:bg-white focus:ring-4 focus:ring-emerald-500/10 cursor-pointer"
                    >
                      <option value="12">Dezembro a Novembro (Padrão da Igreja - 12 meses)</option>
                      <option value="1">Janeiro a Dezembro (Ano Civil Padrão)</option>
                    </select>
                  </div>
                  <p className="text-xs text-zinc-500">
                    Define o período de apuração dos relatórios anuais e comparativos da igreja.
                  </p>
                </div>

                {logoUrl && (
                  <div className="mt-4 flex flex-col items-center p-6 rounded-2xl border border-dashed border-zinc-200 bg-zinc-50/50">
                    <p className="text-xs font-bold text-zinc-400 uppercase tracking-widest mb-4">Pré-visualização</p>
                    {logoError ? (
                      <div className="flex flex-col items-center gap-2 text-rose-500 py-4">
                        <ImageIcon className="h-10 w-10 opacity-60" />
                        <span className="text-xs font-medium">URL da imagem inválida ou inacessível</span>
                      </div>
                    ) : (
                      <img 
                        src={logoUrl} 
                        alt="Logo Preview" 
                        className="h-24 w-auto object-contain"
                        onError={() => {
                          setLogoError(true);
                          toast.error('URL da logo inválida ou inacessível');
                        }}
                      />
                    )}
                  </div>
                )}
              </div>

              <div className="flex justify-end pt-4">
                <button
                  onClick={handleSaveSettings}
                  disabled={isSaving}
                  className="flex items-center gap-2 rounded-xl bg-emerald-600 px-8 py-3 font-bold text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-700 hover:shadow-emerald-600/40 disabled:opacity-50"
                >
                  {isSaving ? <Loader2 className="h-5 w-5 animate-spin" /> : <Save size={20} />}
                  Salvar Alterações
                </button>
              </div>
            </div>
          </motion.div>
        ) : activeView === 'cats' ? (
          <motion.div 
            key="cats"
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -20 }}
          >
            {renderHeader('Categorias')}
            <CategoryManager />
          </motion.div>
        ) : activeView === 'audit' ? (
          <motion.div 
            key="audit"
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -20 }}
          >
            {renderHeader('Logs de Auditoria')}
            <AuditLogs />
          </motion.div>
        ) : (
          <motion.div 
            key="other"
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -20 }}
            className="premium-card p-12 text-center"
          >
            {renderHeader('Integrações')}
            <div className="py-12 space-y-8">
                <div className="flex flex-col items-center">
                  <div className="mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-full bg-emerald-50">
                    <Globe className="h-10 w-10 text-emerald-600" />
                  </div>
                  <h3 className="text-xl font-bold text-zinc-900">Integrações</h3>
                  <p className="mt-2 text-zinc-500">Conecte seu sistema com ferramentas externas.</p>
                </div>

                <div className="rounded-2xl border border-zinc-100 p-6 bg-zinc-50/50">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex items-center gap-4">
                      <div className="h-12 w-12 rounded-xl bg-white shadow-sm border border-zinc-100 flex items-center justify-center shrink-0">
                        <Church className="h-6 w-6 text-emerald-600" />
                      </div>
                      <div>
                        <h4 className="font-bold text-zinc-900">Banco de Dados</h4>
                        <p className="text-xs text-zinc-500">O sistema está conectado ao Supabase Cloud.</p>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                       <button 
                        onClick={handleExportCSV}
                        disabled={isSaving}
                        className="flex-1 sm:flex-none rounded-xl bg-emerald-600 px-6 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 transition-all disabled:opacity-50"
                      >
                        {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Exportar para Excel'}
                      </button>
                      <button 
                        onClick={handleTestConnection}
                        disabled={isSaving}
                        className="flex-1 sm:flex-none rounded-xl bg-zinc-900 px-6 py-2.5 text-xs font-bold text-white hover:bg-zinc-800 disabled:opacity-50"
                      >
                        {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Testar Conexão'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
};
