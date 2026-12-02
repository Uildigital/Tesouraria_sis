# 📋 Progresso da Execução — Auditoria Técnica (`sistema_tesouraria_v5`)

Atualize este checklist ao concluir cada tarefa, registrando data e commit hash.

## 🔴 Sprint 1 — Segurança Crítica, Backend Único e Build
- [x] **1.1 (`P1-01`)** Corrigir `tsconfig.json` (`include`/`exclude`) e validar `npm run lint` sem OOM *(concluído em 2026-12-02)*
- [x] **1.2 (`P1-03`)** Unificar backend em `server/app.ts` (compartilhado por `server.ts` e `api/index.ts`) e remover vazamento de `stack`/`sent_data` *(concluído em 2026-12-02)*
- [x] **1.3 (`P0-01`, `P0-02`)** Implementar autenticação JWT real + middlewares `requireAuth` e `requireRole` (fail-closed) + wrapper `apiFetch` no frontend *(concluído em 2026-12-02)*
- [x] **1.4 (`P0-03`, `P0-04`, `P0-05`, `P1-04`, `P1-05`)** Fechar rotas abertas (`/api/users`, `/api/categories`, `/api/reset-categories`, `/api/audit-logs`), desabilitar auto-cadastro público `admin`, remover `password_hash` dos retornos, criar `/api/auth/change-password`, rate limit no login, Zod no backend e restringir `/configuracoes` a `admin` *(concluído em 2026-12-02)*

## 🟠 Sprint 2 — Integridade Financeira e Escalabilidade de Dados
- [x] **2.1 (`P2-03` DB)** Resolver limite silencioso de 1.000 linhas do Supabase em `/api/transactions` *(concluído em 2026-12-02)*
- [x] **2.2 (`P1-02`, `P2-05`)** Criar `src/domain/finance.ts`, corrigir bug de data `-1 dia` no Dashboard, unificar `isInternalTransfer`/`isOpeningBalance` e corrigir comparações float *(concluído em 2026-12-02)*
- [x] **2.3 (`P1-05` Storage)** Validar tipo/tamanho no upload de anexos, remover cliente Supabase duplicado e preparar URLs assinadas (`POST /api/uploads/sign`) *(concluído em 2026-12-02)*
- [x] **2.4 (`P2-01`)** Implementar endpoints granulares anti-Lost-Update (`/api/reconciliations`, `/api/historical-totals`, `/api/deductions`) + script SQL `scripts/migrations/001_structured_tables.sql` *(concluído em 2026-12-02)*

## 🟡 Sprint 3 — Refatoração, Performance, Testes e Polimento
- [ ] **3.1 (`P2-03` Bundle)** Implementar `React.lazy`, import dinâmico de `jspdf` e `manualChunks` (chunk principal `< 450 kB`)
- [ ] **3.2 (`P2-02`)** Modularizar `Reports.tsx` em calculadora pura, serviço de PDF e subcomponentes
- [ ] **3.3 (`P2-04`)** Limpar dependências mortas/duplicadas em `package.json` e reduzir usos de `any`
- [ ] **3.4 (`P3-06`)** Configurar Vitest e implementar testes unitários de regras financeiras e RBAC
- [ ] **3.5 (`P2-06`, `P3-01`..`P3-05`)** Corrigir exportação CSV (UTF-8 BOM + anti CSV Injection), `index.html`, `.env.example`, tradução de perfil na Sidebar e fallback de logo
