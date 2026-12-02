import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiService } from '../services/apiService';
import { Church, Mail, Lock, Loader2, ArrowRight, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../contexts/AuthContext';
import { useSettings } from '../contexts/SettingsContext';

export const Login: React.FC = () => {
  const { session, signIn } = useAuth();
  const { settings } = useSettings();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const navigate = useNavigate();

  // Se já estiver logado, redireciona para fora da tela de login
  useEffect(() => {
    if (!loading && session) {
      navigate('/');
    }
  }, [session, loading, navigate]);

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);

    try {
      const normalizedEmail = email.toLowerCase().trim();
      const res = await apiService.login({ email: normalizedEmail, password });
      if (res.success && res.token) {
        toast.success('Login realizado com sucesso!');
        signIn(res.user, res.token);
        navigate('/');
      } else {
        throw new Error('Resposta de autenticação incompleta.');
      }
    } catch (err: any) {
      console.error('Auth error:', err);
      setFormKey(prev => prev + 1);
      const errorMessage = err.message || 'Erro na autenticação';
      toast.error(errorMessage);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-zinc-50 px-4">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-zinc-900 text-white shadow-xl overflow-hidden">
            {settings.app_logo ? (
              <img src={settings.app_logo} alt="Logo" className="h-full w-full object-cover" />
            ) : (
              <Church size={32} />
            )}
          </div>
          <h1 className="text-3xl font-bold tracking-tight text-zinc-900 font-display">
            {settings.app_name || 'ChurchFinance'}
          </h1>
          <p className="mt-2 text-zinc-600">Gestão financeira eclesiástica</p>
        </div>

        <div className="premium-card p-8">
          <h2 className="text-xl font-bold text-zinc-900 mb-6">
            Entrar na sua conta
          </h2>

          <form
            key={formKey}
            onSubmit={handleAuth}
            className="space-y-6"
          >
            <div>
              <label className="mb-2 block text-xs font-bold uppercase tracking-widest text-zinc-400">Email</label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-zinc-400" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-xl border border-zinc-200 bg-zinc-50 py-3 pl-10 pr-4 text-sm transition-all focus:border-emerald-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-emerald-500/10 disabled:opacity-60"
                  placeholder="seu@email.com"
                />
              </div>
            </div>

            <div>
              <label className="mb-2 block text-xs font-bold uppercase tracking-widest text-zinc-400">Senha</label>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-zinc-400" />
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-xl border border-zinc-200 bg-zinc-50 py-3 pl-10 pr-4 text-sm transition-all focus:border-emerald-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-emerald-500/10"
                  placeholder="••••••••"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="flex w-full items-center justify-center rounded-xl bg-zinc-900 py-4 text-sm font-bold text-white transition-all hover:bg-zinc-800 shadow-lg shadow-zinc-200 disabled:opacity-50"
            >
              {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : (
                <>
                  Entrar
                  <ArrowRight className="ml-2 h-5 w-5" />
                </>
              )}
            </button>
          </form>

          <div className="mt-6 pt-5 border-t border-zinc-100 flex items-center justify-center gap-2 text-xs text-zinc-500">
            <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
            <span>Acesso restrito a membros autorizados pela administração.</span>
          </div>
        </div>
      </div>
    </div>
  );
};
