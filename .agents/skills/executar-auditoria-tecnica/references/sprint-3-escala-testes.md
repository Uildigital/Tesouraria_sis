# 🟡 Runbook — Sprint 3: Modularização, Performance, Testes e Polimento

**Objetivo:** Reduzir complexidade de manutenção, cortar o tamanho do bundle inicial, implantar testes automatizados para regras financeiras e concluir ajustes de polimento.

---

## Tarefa 3.1 — Code-Splitting e Redução do Bundle Inicial (`P2-03` Frontend)
- **Arquivos:** `src/App.tsx`, `src/pages/Reports.tsx`, `vite.config.ts`.
- **Ação:**
  1. Em `src/App.tsx`, converter imports estáticos das páginas (`Dashboard`, `Transactions`, `Reports`, `Reconciliation`, `Users`, `Settings`) para `React.lazy()` com `<Suspense fallback={...}>`.
  2. Carregar `jspdf` e `jspdf-autotable` via `await import('jspdf')` / `await import('jspdf-autotable')` sob demanda apenas quando o usuário clicar em "Exportar PDF".
  3. Configurar `build.rollupOptions.output.manualChunks` no `vite.config.ts` separando vendors (`react-vendor`, `charts-vendor`, `pdf-vendor`).
- **Meta:** Reduzir o chunk principal inicial de **1.790 kB** para **< 450 kB**.

---

## Tarefa 3.2 — Modularizar `Reports.tsx` (2.900 linhas) (`P2-02`)
- **Ação:** Extrair responsabilidades de `src/pages/Reports.tsx` sem alterar nenhuma regra ou layout aprovado:
  - `src/domain/reportsCalculator.ts`: funções puras de apuração fiscal (dez–nov / jan–dez), comparativo YoY, variação percentual segura (divisão por zero + base assimétrica) e totais líquidos abatendo repasses de terceiros.
  - `src/services/pdfExportService.ts`: geração dos PDFs (Mensal, Anual e Comparativo).
  - `src/components/reports/ComparativeCards.tsx`: os 3 cards executivos balanceados (Entradas, Saídas, Saldo).
  - `src/components/reports/ThirdPartyDeductionsSection.tsx`: tabela e formulário de recursos de terceiros + sincronização de Ofertas Destino Específico.
  - `src/components/reports/MonthlyView.tsx` e `AnnualView.tsx`.

---

## Tarefa 3.3 — Limpeza de Dependências e Tipagem (`P2-04`)
- **Arquivos:** `package.json`, `src/services/apiService.ts`.
- **Ação:**
  1. Remover dependências não utilizadas: `@google/genai`, `googleapis`, `google-auth-library`, `motion` (manter apenas `framer-motion`).
  2. Mover `vite`, `@vitejs/plugin-react`, `@tailwindcss/vite` e `concurrently` para `devDependencies`.
  3. Atualizar `"name"` em `package.json` de `"react-example"` para `"sistema-tesouraria"`.
  4. Reduzir progressivamente os 129 usos de `any`, começando por `apiService.ts`, `server/app.ts` e `src/domain/`.

---

## Tarefa 3.4 — Suíte de Testes Automatizados com Vitest (`P3-06`)
- **Dependências:** Instalar `vitest` como `devDependency` e adicionar `"test": "vitest run"` no `package.json`.
- **Testes Mínimos Obrigatórios:**
  1. `src/lib/utils.test.ts`: `parseAmount` (formato BR `1.234,56`, US, vazio, negativo), `formatDate`, `formatCurrency`.
  2. `src/domain/finance.test.ts`: `isInternalTransfer`, `isOpeningBalance`, `getFiscalYearRange` (dezembro do ano anterior a novembro do ano vigente), comparação de centavos/tolerância.
  3. `src/domain/reportsCalculator.test.ts`: variação percentual com base `0` (retorna `null`), proteção de base assimétrica, abatimento de recursos de terceiros (bruto vs líquido igreja).
  4. `server/auth.test.ts`: validação de RBAC (`admin`, `treasurer`, `viewer`) garantindo `401` sem token e `403` para `viewer` em rotas de escrita.

---

## Tarefa 3.5 — Exportação CSV Segura e Polimento Final (`P2-06`, `P3-01` a `P3-05`)
- **Ação:**
  1. **CSV em `src/pages/Settings.tsx`:** Adicionar BOM UTF-8 (`\uFEFF`), usar separador `;`, formatar decimais no padrão BR e sanitizar células que iniciem com `=`, `+`, `-`, `@` prefixando com `'` (proteção contra CSV Injection).
  2. **`index.html`:** Alterar `<html lang="pt-BR">` e `<title>ChurchFinance — Gestão de Tesouraria</title>`.
  3. **`.env.example`:** Atualizar com todas as variáveis reais (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `JWT_SECRET`, `CRON_SECRET`).
  4. **`src/components/Sidebar.tsx`:** Traduzir a exibição de `profile?.role` (`admin` → `Administrador`, `treasurer` → `Tesoureiro`, `viewer` → `Conferente`).
  5. **`src/pages/Settings.tsx`:** Remover fallback `https://via.placeholder.com/...` e usar ícone local/estado de erro elegante caso a URL da logo falhe.

---

## Critérios de Aceitação da Sprint 3
- [ ] Chunk principal do Vite `< 450 kB` (com lazy loading verificado no output de `npm run build`).
- [ ] `Reports.tsx` reduzido para `< 500` linhas (orquestrador limpo).
- [ ] `npm test` executa todos os testes unitários com 100% de aprovação.
- [ ] `npm run lint` e `npm run build` passam com código `0`.
- [ ] CSV abre no Excel brasileiro com acentuação correta e sem execução de fórmulas.
