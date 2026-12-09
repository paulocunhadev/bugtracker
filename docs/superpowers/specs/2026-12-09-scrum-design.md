# Design — Sprints, Backlog e Burndown no BugTrack

Data: 2026-12-09 · Status: aguardando aprovação do dono do projeto

## Intent (por que)

O BugTrack é hoje um rastreador de bugs orientado a status. Uma equipe pequena usando Scrum precisa responder três perguntas que o app não responde: *o que está no sprint atual?*, *quanto trabalho existe fora dele?* e *estamos dentro da curva do burndown?*. Isso transforma o tracker numa ferramenta de planejamento semanal real, sem virar uma suíte completa (Jira/trello).

## Goals

- **Sprints por projeto**: criar/renomear/editar sprint com nome e datas (início/fim); ciclo `planejado → ativo → fechado`.
- **Atribuição**: bug pertence a "Sprint atual" ou ao backlog; mover entre os dois.
- **Estimativa**: pontos de história (integer) por bug, visíveis no card e no detalhe.
- **Views**: separar o que está em sprint do que está fora — abas no board do projeto.
- **Burndown**: curva ideal vs. real do sprint (ativo ou fechado), desenhada no painel do sprint.

## Non-goals / anti-goals

- Velocity entre sprints, notas de retrospectiva, ceremonies automatizadas (sprint review/planning não viram telas).
- Multi-timeboard, capacidade por pessoa em horas.
- Recalcular pontos antigos quando alguém edita a estimativa depois (ver Limitações).

## Restrições do projeto (do código existente)

- Backend Node ≥22 com `node:sqlite`; Express; **novas rotas e lógica vivem em `server/src/features.js`** (chamado por `index.js:396`), seguindo o padrão das "funções extras".
- Migrations idempotentes já existem no padrão `db.js`/features — a coluna nova deve seguir esse mesmo mechanism.
- Frontend React + Vite, sem Router; estado em `useState`; strings de UI em **PT-BR**; design tokens **BRUTAL LEDGER** (CSS vars, micro-labels mono).
- Testes de fumaça (`server/test/smoke.mjs`) devem continuar verdes e cobrir as rotas novas.

## Decisões já tomadas (chamadas do builder — com razão)

1. **Sprint é ortogonal a status.** `status` continua sendo o eixo do kanban; `sprint_id` é outra dimensão. Nenhum refactor de board existente.
2. **Apenas um sprint ativo por projeto** (validado na API, 409 se houver outro ativo). O burndown fica ambíguo com vários ativos — Scrum clássico tem um.
3. **Backlog = `sprint_id IS NULL`**. Sem flag extra; atribuir a um sprint muda o campo; ejetar do sprint volta a nulo.
4. **Colunas novas**: `sprints(project_id, name, status, start_date, end_date)`; `bugs.sprint_id INTEGER REFERENCES sprints(id) ON DELETE SET NULL`; `bugs.points INTEGER NOT NULL DEFAULT 0`. Migration idempotente (ALTER + guard).
5. **Burndown retroativo** (decisão do builder): calculado na leitura a partir de datas reais — para cada bug fechado, o timestamp da transição de status vem do histórico; ideal = linha reta dos pontos totais no início até 0 no `end_date`. Sem tabela de snapshots diários (evita cron e estado espelhado). **Limitação assumida**: usa o valor *atual* de `points`; se a estimativa mudou depois, o burndown reflete o valor novo.
6. **"Fechado" conta como done** para burndown/board do sprint (não "Resolvido"), pois é o estado terminal do modelo existente; bugs resolvidos que ainda não fecharam ficam visíveis no board mas não somam ao done.

## UI (o que o usuário verá)

No header do projeto, faixa opcional quando existe sprint:
```
┌ SPRINT ATUAL — Plataforma Web ── termina 20/12 · [Sprints ▾] [Gestão de sprints] ┐
```
- **Segunda barra acima do kanban**: `BOARD | BACKLOG | SPRINT` (a aba SPRINT só aparece se houver sprint; mostra bugs do sprint ativo, incluindo já fechados). O filtro atual da toolbar continua valendo.
- Cards ganham chip de pontos: `PT 3`; no modal do bug um campo "Pontos" (número).
- **Gestão de sprints** (modal): lista com status (`PLANEJADO/ATIVO/FECHADO`), datas, botões Ativar/Fechar; criar sprint abre formulário (nome + início + fim); botão "+ Novo sprint" quando não há nenhum.
- **Burndown**: no topo do modal de gestão/lista do sprint — linha ideal tracejada vs. real em SVG inline (~320×120px), sem dependência nova, cores da paleta existente (acento laranja para a real).

## API novas (padrão features.js)

| Método | Rota | Função |
|---|---|---|
| GET/POST | `/api/projects/:id/sprints` | listar / criar |
| PATCH | `/api/sprints/:id` | renomear, datas, Ativar/Fechar (409 se já existir ativo) |
| DELETE | `/api/sprints/:id` | ejetar bugs para backlog |
| GET | `/api/projects/:id/bugs?sprint=backlog\|<sid>` | lista filtrada por atribuição |
| GET | `/api/sprints/:id/burndown` | `{ideal:[...], actual:[{date, remaining}], total}` |

CSV/JSON export de bugs ganha as colunas `sprint` e `points`.

## Size do trabalho

Médio-contido: 1 migration idempotente + ~6 rotas + abas no board + modal de gestão + burndown SVG + extensão da smoke suite. Estimativa: 1 sessão de implementação com commits por camada (schema → API → UI → testes).

## Verificação aceita

- Smoke tests cobrindo o ciclo completo (criar sprint → ativar → pontuar bug → board mostra → fechar → burndown).
- Screenshots do browser antes/depois como já fizemos nas fases anteriores.