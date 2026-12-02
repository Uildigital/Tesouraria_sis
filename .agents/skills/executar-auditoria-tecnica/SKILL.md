---
name: executar-auditoria-tecnica
description: >-
  Executa o plano de remediação da auditoria técnica do sistema de tesouraria
  (Sprints 1, 2 e 3: segurança/JWT, unificação do backend, integridade financeira,
  performance, modularização e testes). Acione esta skill sempre que o usuário
  pedir para executar a auditoria técnica, iniciar ou continuar uma sprint do
  plano de auditoria, ou corrigir achados P0/P1/P2/P3.
---

# Executar Plano de Auditoria Técnica (`sistema_tesouraria_v5`)

Esta skill guia a execução disciplinada, segura e incremental do plano de remediação da auditoria técnica do sistema de tesouraria, dividido em 3 Sprints.

## Regras Obrigatórias de Execução

1. **Sempre consultar o progresso antes de agir:** Leia [PROGRESSO.md](./PROGRESSO.md) para identificar qual Sprint/item está pendente ou em andamento.
2. **Execução incremental (1 bloco lógico por vez):** Nunca tente refatorar as 3 sprints em um único commit gigante. Conclua, valide e faça commits pequenos e rastreáveis por item ou grupo coeso.
3. **Preservar compatibilidade Dual-Runtime:** O projeto roda localmente via `npm run dev` (`server.ts` + Vite) e em produção na Vercel (`api/index.ts` via `vercel.json`). Toda alteração no backend deve manter ambos os ambientes funcionando perfeitamente (e na Sprint 1 unificá-los via `server/app.ts`).
4. **Zero perda de dados:** Nunca execute migrações destrutivas no Supabase sem preservar dados existentes (especialmente `settings.reconciliations_data`, `settings.historical_totals` e `settings.comparative_deductions`).
5. **Confirmar decisões de produto quando necessário:** Antes de executar a Sprint 1, se o usuário ainda não tiver escolhido entre **JWT próprio (na tabela `users`)** vs **Supabase Auth**, confirme com ele. O padrão recomendado neste plano é **JWT próprio com `jsonwebtoken`**, preservando a tabela `users` atual sem exigir recadastro de senhas.

---

## Fluxo de Trabalho (Passo a Passo)

1. **Identificar o escopo solicitado**
   - Leia [PROGRESSO.md](./PROGRESSO.md).
   - Se o usuário pedir "executar a auditoria" sem especificar a sprint, inicie pela **Sprint 1** (ou retome o próximo item `[ ]` em aberto).
2. **Carregar apenas o runbook da Sprint ativa** *(Progressive Disclosure)*:
   - Sprint 1 (Segurança Crítica, Backend Único & Build): [sprint-1-seguranca.md](./references/sprint-1-seguranca.md)
   - Sprint 2 (Integridade Financeira, Limite 1.000 linhas & Dados): [sprint-2-integridade.md](./references/sprint-2-integridade.md)
   - Sprint 3 (Modularização, Performance, Testes & Polimento): [sprint-3-escala-testes.md](./references/sprint-3-escala-testes.md)
3. **Implementar item por item** seguindo rigorosamente os critérios de aceitação descritos no runbook da Sprint.
4. **Executar Gate de Validação Obrigatório** antes de marcar qualquer item como concluído:
   - `npm run lint` (`tsc --noEmit` — obrigatório após corrigir `tsconfig.json` na Sprint 1)
   - `npm run build` (build de produção Vite sem erros)
   - `npm test` (obrigatório após instalar Vitest na Sprint 3)
   - Teste funcional dos endpoints alterados (validar status `401`/`403` para não autenticados e perfil `viewer`, e `200` para `admin`).
5. **Atualizar [PROGRESSO.md](./PROGRESSO.md)** marcando os itens concluídos com `[x]`, data e hash do commit.
6. **Commit e Push (quando autorizado pelo usuário):**
   - Usar Conventional Commits (`fix(security): ...`, `refactor(backend): ...`, `perf(frontend): ...`, `test(finance): ...`).
   - Lembrar: no Windows com sandbox, `git push` exige permissão de rede; verificar `.git/index.lock` se houver erro de lock.

---

## Resumo das Sprints

| Sprint | Foco | Itens Cobertos | Runbook |
| :--- | :--- | :--- | :--- |
| **Sprint 1** | Blindagem de Segurança & Build | `P0-01` a `P0-05`, `P1-01`, `P1-03`, `P1-04`, `P1-05` | [sprint-1-seguranca.md](./references/sprint-1-seguranca.md) |
| **Sprint 2** | Integridade Financeira & Escala de Dados | `P1-02`, `P2-01`, `P2-03` (DB), `P2-05` | [sprint-2-integridade.md](./references/sprint-2-integridade.md) |
| **Sprint 3** | Refatoração, Bundle, Testes & Polimento | `P2-02`, `P2-03` (Bundle), `P2-04`, `P2-06`, `P3-01` a `P3-06` | [sprint-3-escala-testes.md](./references/sprint-3-escala-testes.md) |
