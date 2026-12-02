# 🔴 Runbook — Sprint 1: Blindagem de Segurança, Backend Único e Build

**Objetivo:** Eliminar todas as vulnerabilidades críticas (`P0`) e estruturais de backend/build (`P1`).

---

## Tarefa 1.1 — Corrigir `tsconfig.json` (`P1-01`)
- **Arquivo:** `tsconfig.json`
- **Ação:**
  - Adicionar `"include": ["src", "api", "server", "server.ts"]`.
  - Adicionar `"exclude": ["node_modules", "dist", "build"]`.
- **Validação:** Executar `npm run lint` (`tsc --noEmit`). Deve concluir rapidamente sem erro de *Out of Memory*. Corrigir eventuais erros de tipagem reais reportados pelo `tsc`.

---

## Tarefa 1.2 — Unificar Backend Express (`P1-03`)
- **Arquivos:** Criar `server/app.ts`; simplificar `server.ts` e `api/index.ts`.
- **Ação:**
  1. Mover toda a configuração do Express e rotas `/api/*` para `server/app.ts`, exportando `export const app = express(); export default app;`.
  2. Remover duplicidade de `app.use(express.json())`, mover `import crypto from 'crypto'` para o topo, remover rota morta `/api/init-sheets` e remover vazamento de `error.stack` / `sent_data` nas respostas de erro.
  3. Em `api/index.ts`, apenas reexportar:
     ```ts
     import app from '../server/app.js';
     export default app;
     ```
     *(Atenção à resolução de módulos ESM/Vercel — testar import com `tsx` e `vite build`).*
  4. Em `server.ts`, apenas importar `app` e iniciar `app.listen(PORT)`.
- **Validação:** Testar `GET /api/health` e `GET /api/cron/keep-alive` importando `api/index.ts`.

---

## Tarefa 1.3 — Autenticação Real com JWT + Middleware Fail-Closed (`P0-01`, `P0-02`)
- **Dependências:** Instalar `jsonwebtoken`, `@types/jsonwebtoken`, `express-rate-limit` e `helmet` (ou headers de segurança no Express + `vercel.json`).
- **Variável de ambiente:** Exigir `JWT_SECRET` (com aviso explícito caso ausente em produção; atualizar `.env.example`).
- **Ação no Backend (`server/app.ts`):**
  1. No `POST /api/auth/login`:
     - Aplicar rate limiting (ex: 10 tentativas / 15 min por IP).
     - Ao validar email e senha, gerar token JWT assinado contendo `{ sub: user.id, email: user.email, role: user.role, full_name: user.full_name }` com expiração (ex: `12h` ou `7d`).
     - Retornar `{ success: true, token, user: userWithoutPassword }` (ou gravar cookie `HttpOnly; Secure; SameSite=Lax`).
  2. Criar middleware `requireAuth`:
     - Extrai e valida o JWT do header `Authorization: Bearer <token>` (ou cookie).
     - Consulta `is_active` e `role` atuais no banco (ou valida claim + checagem de bloqueio) e anexa `req.authUser`.
     - **Fail-closed:** Se não houver token válido ou ocorrer qualquer erro, retorna `401 Unauthorized` (NUNCA retornar `allowed: true`).
  3. Criar middleware `requireRole(...roles: string[])`:
     - Verifica se `req.authUser.role` está na lista permitida (`admin`, `treasurer`, `viewer`).
     - Caso contrário, grava log `'Tentativa de Alteração Bloqueada'` e retorna `403 Forbidden`.
  4. Remover função antiga `checkCanEdit` (fail-open) e headers falsificáveis `x-user-email`/`x-user-id` como fonte de confiança.
- **Ação no Frontend (`src/services/apiService.ts` e `src/contexts/AuthContext.tsx`):**
  1. Armazenar o token retornado no login (ex: `church_token`) e limpá-lo no `signOut()`.
  2. Criar um wrapper central `apiFetch(endpoint, options)` em `apiService.ts` que injeta `Authorization: Bearer <token>` em **todas** as requisições autenticadas (incluindo `updateSettings`, `categories`, `users`, `transactions`, `audit-logs`).
  3. Se a API retornar `401`, limpar sessão local e redirecionar para `/login`.

---

## Tarefa 1.4 — Fechar Rotas Abertas, Auto-Cadastro e Vazamento de `password_hash` (`P0-03`, `P0-04`, `P0-05`, `P1-04`, `P1-05`)
- **Matriz de Permissões Obrigatória no Backend:**
  - Públicas: `GET /api/health`, `GET /api/cron/keep-alive` (com `CRON_SECRET` se definido), `POST /api/auth/login`.
  - Qualquer usuário autenticado (`admin`, `treasurer`, `viewer`):
    - `GET /api/transactions`, `GET /api/categories`, `GET /api/settings`, `POST /api/auth/logout`, `POST /api/auth/change-password`.
  - Somente `admin` e `treasurer`:
    - `POST/PUT/PATCH/DELETE /api/transactions`
    - `POST/PUT/DELETE /api/categories`
    - `POST /api/settings` *(ou restringir chaves sensíveis como `app_name`/`fiscal_year_start` a `admin`, permitindo `reconciliations_data`, `historical_totals`, `comparative_deductions` para `admin` e `treasurer`)*.
  - Somente `admin`:
    - `GET/POST/PUT/PATCH/DELETE /api/users`
    - `POST /api/reset-categories`
    - `GET /api/audit-logs`
- **Segurança Adicional:**
  1. **Desabilitar auto-cadastro público (`POST /api/auth/signup`):** Remover opção "Cadastre-se" como `admin` em `src/pages/Login.tsx` e bloquear `POST /api/auth/signup` no backend (ou permitir apenas se não existir nenhum usuário na tabela `users` — bootstrap inicial).
  2. **Remover `POST /api/audit-logs` público:** Logs devem ser criados apenas internamente pelo servidor.
  3. **Nunca retornar `password_hash`:** Em todas as queries da tabela `users`, usar `.select('id, email, full_name, role, is_active, created_at')`.
  4. **Troca de própria senha (`POST /api/auth/change-password`):** Exigir `currentPassword` + `newPassword`, validar `bcrypt.compare` com a senha atual e atualizar apenas `req.authUser.id`. Atualizar modal em `src/components/Sidebar.tsx`.
  5. **Validação Zod no Backend (anti Mass Assignment):** Validar `req.body` de `transactions`, `categories` e `users` com schemas Zod e montar payloads explícitos (nunca `insert([req.body])` ou `update(req.body)`).
  6. **Corrigir `/configuracoes` no Frontend (`P1-04`):** Em `src/pages/Settings.tsx`, trocar `if (!canEdit)` por `if (profile?.role !== 'admin')`.

---

## Critérios de Aceitação da Sprint 1
- [ ] `GET /api/transactions`, `GET /api/users`, `GET /api/audit-logs` sem token retornam `401`.
- [ ] `POST/PUT/DELETE /api/transactions`, `/api/categories`, `/api/settings` com token de `viewer` retornam `403`.
- [ ] `POST /api/users` com token de `treasurer` ou `viewer` retorna `403`.
- [ ] Respostas de `/api/users` não contêm `password_hash`.
- [ ] `POST /api/auth/signup` não permite criar contas `admin` livremente.
- [ ] `npm run lint` e `npm run build` passam com código `0`.
