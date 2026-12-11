import React, { Suspense, lazy } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { AuthProvider } from './contexts/AuthContext';
import { SettingsProvider } from './contexts/SettingsContext';
import { ProtectedRoute } from './components/ProtectedRoute';
import { Layout } from './components/Layout';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ConfirmProvider } from './components/ConfirmDialog';
import { Login } from './pages/Login';
import { Toaster } from 'sonner';

const Dashboard = lazy(() => import('./pages/Dashboard').then(m => ({ default: m.Dashboard })));
const Transactions = lazy(() => import('./pages/Transactions').then(m => ({ default: m.Transactions })));
const BillsPayable = lazy(() => import('./pages/BillsPayable').then(m => ({ default: m.BillsPayable })));
const WorshipOfferings = lazy(() => import('./pages/WorshipOfferings').then(m => ({ default: m.WorshipOfferings })));
const Reports = lazy(() => import('./pages/Reports').then(m => ({ default: m.Reports })));
const Settings = lazy(() => import('./pages/Settings').then(m => ({ default: m.Settings })));
const Users = lazy(() => import('./pages/Users').then(m => ({ default: m.Users })));
const Reconciliation = lazy(() => import('./pages/Reconciliation').then(m => ({ default: m.Reconciliation })));

const PageLoader: React.FC = () => (
  <div className="flex h-[60vh] items-center justify-center">
    <Loader2 className="h-8 w-8 animate-spin text-emerald-600" />
  </div>
);

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <SettingsProvider>
          <ConfirmProvider>
            <Router>
            <Toaster position="top-right" richColors closeButton />
            <Suspense fallback={<PageLoader />}>
              <Routes>
                <Route path="/login" element={<Login />} />

                <Route element={<ProtectedRoute />}>
                  <Route element={<Layout />}>
                    <Route path="/dashboard" element={<Dashboard />} />
                    <Route path="/lancamentos" element={<Transactions />} />
                    <Route path="/contas-a-pagar" element={<BillsPayable />} />
                    <Route path="/ofertas-de-culto" element={<WorshipOfferings />} />
                    <Route path="/relatorios" element={<Reports />} />
                    <Route path="/conferencia" element={<Reconciliation />} />
                    <Route path="/equipe" element={<Users />} />
                    <Route path="/configuracoes" element={<Settings />} />
                    <Route path="/" element={<Navigate to="/dashboard" replace />} />
                  </Route>
                </Route>

                <Route path="*" element={<Navigate to="/dashboard" replace />} />
              </Routes>
            </Suspense>
          </Router>
          </ConfirmProvider>
        </SettingsProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
