# 🟠 Runbook — Sprint 2: Integridade Financeira, Limite de 1.000 Linhas e Dados

**Objetivo:** Eliminar bugs silenciosos de cálculo/data, remover o teto de 1.000 lançamentos do Supabase e garantir persistência concorrente segura.

---

## Tarefa 2.1 — Resolver Limite Silencioso de 1.000 Linhas do Supabase (`P2-03` DB)
- **Problema:** `supabase.from('transactions').select('*, category:categories(*)')` sem paginação é truncado em 1.000 registros pelo `max_rows` padrão do PostgREST.
- **Ação:**
  1. No backend (`GET /api/transactions`), aceitar filtros opcionais de query string (`startDate`, `endDate`, `account`, `type`) **e** implementar busca paginada interna em lotes (`.range(from, to)` de 1.000 em 1.000) quando for solicitada a série completa, garantindo que 100% das transações sejam retornadas sem truncamento silencioso.
  2. *(Opcional recomendado)* Criar endpoint `GET /api/dashboard/summary?month=M&year=Y` que calcula saldos acumulados e últimos 6 meses no servidor, evitando trafegar todo o histórico para a tela inicial.
- **Validação:** Verificar com contagem total (`count: 'exact'`) que `transactions.length === totalCount` no banco.

---

## Tarefa 2.2 — Centralizar Domínio Financeiro e Corrigir Bugs de Data/Cálculo (`P1-02`, `P2-05`)
- **Arquivo Novo:** `src/domain/finance.ts`
- **Ação:**
  1. Consolidar funções puras reutilizadas por `Dashboard.tsx`, `Transactions.tsx`, `Reconciliation.tsx` e `Reports.tsx`:
     - `toCents(val: number | string): number` e `fromCents(cents: number): number` (ou `isZeroDiff(a, b)` com tolerância `< 0.005`) para eliminar erros de ponto flutuante IEEE 754 (ex: `diffCorrente === 0` em `Reconciliation.tsx`).
     - `isInternalTransfer(t: Transaction): boolean` baseado em **nome da categoria** (ex: `'transferência interna'`, `'transferencia'`, além de manter fallback para os IDs antigos `inc_3_2`/`exp_7`) para funcionar também com categorias UUID.
     - `isOpeningBalance(t: Transaction): boolean` (unificando a regra de `'saldo anterior'` / `'saldo inicial'` no Dashboard e nos Relatórios).
     - `getMonthRange(year, month)` e `getFiscalYearRange(year, fiscalStart)` usando formatação explícita `YYYY-MM-DD` sem `toISOString()` (eliminando riscos de timezone).
  2. Em `src/pages/Dashboard.tsx`:
     - Substituir `new Date(t.date).toLocaleDateString('pt-BR')` (linha ~406, bug de `-1 dia` no Brasil UTC-3) por `formatDate(t.date)`.
     - Aplicar `isInternalTransfer` e `isOpeningBalance` consistentemente tanto nos KPIs quanto no gráfico dos últimos 6 meses.
  3. Em `src/pages/Reconciliation.tsx`:
     - Substituir `startOfNextMonth.toISOString().split('T')[0]` por formatação explícita `YYYY-MM-DD`.
     - Usar `Math.abs(diffCorrente) < 0.005` e `Math.abs(diffPoupanca) < 0.005` para o status visual verde/vermelho.

---

## Tarefa 2.3 — Upload Seguro de Comprovantes e Extratos (`P1-05` Storage)
- **Arquivos:** `src/services/apiService.ts`, `server/app.ts` (ou endpoint de upload / signed URL).
- **Ação:**
  1. Validar no cliente e no servidor:
     - Tipos permitidos: `application/pdf`, `image/jpeg`, `image/png`, `image/webp`.
     - Tamanho máximo: `5 MB` (ou `10 MB` para extratos PDF).
  2. Mover upload ou geração de URL assinada para rota autenticada no backend (usando `SUPABASE_SERVICE_ROLE_KEY`), permitindo futuramente tornar o bucket `attachments` privado no Supabase Storage sem quebrar a visualização.
  3. Remover o cliente Supabase duplicado de `src/services/apiService.ts` (reutilizando `src/lib/supabase.ts` se ainda necessário).

---

## Tarefa 2.4 — Migração dos JSON Blobs de `settings` para Tabelas Relacionais (`P2-01`)
- **Escopo:** `reconciliations_data`, `historical_totals` e `comparative_deductions`.
- **Ação (sem perda de dados):**
  1. Criar script SQL de migração (ex: `scripts/migrations/001_structured_tables.sql`) criando as tabelas:
     - `monthly_reconciliations (year int, month int, corrente_value numeric, poupanca_value numeric, corrente_url text, poupanca_url text, updated_at timestamptz, PRIMARY KEY (year, month))`
     - `historical_monthly_totals (year int, month int, income numeric, expense numeric, updated_at timestamptz, PRIMARY KEY (year, month))`
     - `third_party_deductions (id uuid primary key, fiscal_year int, description text, income numeric, expense numeric, created_at timestamptz)`
  2. Criar script de migração de dados (idempotente) que lê os JSONs atuais de `settings` e popula as novas tabelas preservando 100% dos registros de 2025 e 2026.
  3. Criar endpoints REST dedicados (`/api/reconciliations`, `/api/historical-totals`, `/api/deductions`) com `requireAuth` e `requireRole('admin', 'treasurer')` para escrita.
  4. Atualizar `Reconciliation.tsx`, `HistoricalTotalsModal.tsx` e `Reports.tsx` para consumir os novos endpoints.

---

## Critérios de Aceitação da Sprint 2
- [ ] Datas no Dashboard exibem o dia exato sem deslocamento de `-1 dia`.
- [ ] Gráfico e KPIs do Dashboard batem exatamente com os Relatórios (sem transferências internas nem saldo anterior).
- [ ] Diferença `0,00` na Conferência nunca aparece vermelha por imprecisão de float.
- [ ] Queries de transações não truncam em 1.000 registros.
- [ ] Edições concorrentes de deduções/conciliações não sobrescrevem registros de outros meses/anos.
- [ ] `npm run lint` e `npm run build` passam com código `0`.
