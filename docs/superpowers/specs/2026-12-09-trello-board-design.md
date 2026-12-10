# Design — Board estilo Trello + checklist de tasks por bug

Data: 2026-12-09 · Status: aguardando aprovação · Escopo: client + server (BugTrack)

## Intent and why

O usuário quer que o board do projeto tenha a **aparência e o fluxo de um board Trello/Planner** (imagem de referência dele: listas brancas arredondadas, cards com barra de cor no topo e checklist com progresso `0/4` no rosto, "+ Adicionar um cartão" no pé de cada lista), mantendo a semântica que o BugTrack já tem: backlog = bugs sem sprint, colunas = status, abas BOARD/BACKLOG/SPRINT. A palavra "tasks" no pedido = **sub-itens de checklist dentro de cada card**, com progresso visível no rosto do card.

## Goals

1. Colunas do board com visual de lista Trello: cantos arredondados, cabeçalho (nome + contagem), pé com quick-add.
2. Card com rosto estilo Trello: barra de cor no topo (severidade), título, badge de checklist `concluídos/total`, chips de labels, meta (responsável/comentários/capturas/pontos).
3. Entidade `tasks`: checklist por bug (criar/concluir/renomear/apagar), expandida inline no card ao clicar no badge.
4. Quick-add por coluna: "+ Adicionar um cartão" cria bug já com o status daquela coluna.
5. Drag-and-drop entre colunas continua funcionando como hoje (move `status`).

## Non-goals

- Lists customizadas / "+ Adicionar outra lista" (colunas são fixas pelos status; a decisão A pinou isso).
- Reordenação de cards dentro da coluna (drag horizontal/vertical intra-coluna) e reorder de tasks — posição = ordem de criação.
- Assignee, prazo ou pontos em tasks.
- Mudar a semântica de sprints, backlog, burndown ou as abas.
- Clonar a barra de navegação inferior do Planner (Caixa de entrada/Planejador).

## Anti-goals

- Não reconstruir as colunas como listas exclusivas misturando backlog+status (a alternativa B, descartada).
- Não trocar a identidade visual base (BRUTAL LEDGER: Space Grotesk/IBM Plex, tokens `--bg/--surface-2/--line/--text/--muted/--primary/--danger`); o "Trello" entra como estrutura e geometria, não como paleta azul nova.

## Constraints

- Server: Express + `node:sqlite` (Node ≥22), JWT, roles admin/editor/viewer. Rotas novas vivem em `server/src/features.js` no router `r` montado em `app.use('/api', r)` — **paths sem prefixo `/api`**.
- Migrações idempotentes: `CREATE TABLE IF NOT EXISTS` + índice; `tasks` nasce no `init()` de features.js, junto de `sprints` (padrão já usado).
- Guardas: `writeGuard` em toda escrita; posse do projeto via padrão `ownProject`/lookup do bug já existente.
- Client: React 18 + Vite, sem router; convenções de erro `<p className="error">`; drag-and-drop HTML5 já implementado nas colunas (`onDragOver/onDrop` + `dataTransfer`).
- Suíte de teste: `server/test/smoke.mjs` (HTTP real contra servidor+DB temporários); verificação visual via Playwright-core headless Edge (harness em `%TEMP%\pwtest`).
- Viewer não escreve: tasks e quick-add ficam ocultos/desabilitados para viewer.

## Approaches

- **A — Manter dimensões, trazer o visual (ESCOLHIDA pelo usuário):** abas e colunas de status continuam; visual Trello (geometria, rosto do card, checklist, quick-add) entra por cima; `tasks` é a entidade nova. Trade-off: o board não vira cópia literal dos 5 listas do print (backlog continua sendo aba, não lista); ganho: zero mudança na semântica de sprints/burndown já entregues e testados.
- **B — Copiar a imagem literalmente (5 listas exclusivas):** descarta a dualidade backlog/status; arrastar entre listas movimenta sprint+status juntos; reconstrói a lógica de sprints recém-entregue. Rejeitado pelo usuário.
- **C — Redesign só visual, sem tasks:** mais barato, mas deixa fora exatamente o "tasks etc" do pedido e o badge 0/4, que é o centro da imagem. Rejeitado.

## Data model

```sql
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bug_id INTEGER NOT NULL REFERENCES bugs(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tasks_bug ON tasks(bug_id);
```

- `done` 0/1; `position` = ordem de criação (INSERT usa `MAX(position)+1` ou `COUNT(*)`; builder decide, desde que determinístico).
- Apagar bug apaga tasks (CASCADE, igual comentários/capturas).
- Sem histórico de auditoria de tasks no `bug_history` (histórico é por bug; tasks são detalhe operacional) — decisão minha, registrada aqui.

## API

Tudo sob posse do projeto do bug; `writeGuard` nas escritas.

| Rota | Método | Regras |
|---|---|---|
| `/bugs/:id/tasks` | GET | 200 lista ordenada por `position, id`; 404 se bug não encontrado/sem posse |
| `/bugs/:id/tasks` | POST | `{title}` obrigatório, trim, ≤200 chars → senão 400; 201 task criada |
| `/tasks/:id` | PATCH | `{title?, done?}`; title trim ≤200; **title só de espaços = no-op** (convenção já comentada em `PATCH /sprints/:id`); `done` aceita boolean **ou** 0/1; 400 só para outro formato; 200; 404 se task inexistente/sem posse |
| `/tasks/:id` | DELETE | 204; 404 se task inexistente/sem posse |

Viewer: POST/PATCH/DELETE → 403 (writeGuard global já cobre).

### Contagens no rosto dos cards (sem N+1)

`GET /projects/:id/bugs` (rota existente em `index.js`) ganha duas colunas de subquery: `task_count` e `tasks_done` (LEFT JOIN agregado por bug). É a única mexida em `index.js` — rotas **novas** continuam só em features.js. Nada de `GET /bugs/:id/tasks` por card (N+1 a cada keystroke da busca, que não tem debounce). Contagens **não** entram no export CSV/JSON (fora do pedido; ruling 10).

## UI

### Coluna ( BOARD tab )

- Geometria: cantos ~10px, fundo um degrau acima do `--bg` (`--surface-2` ou equivalente por tema), header com ponto de status + nome + contagem (como hoje), corpo com scroll vertical independente.
- **Pé:** botão "+ Adicionar um cartão" (viewer: oculto). Click → input inline no pé; Enter cria `POST /projects/:pid/bugs {title, status: <coluna>}` e re-render; Esc/blur vazio cancela; erro aparece como `<p className="error">` no pé.
- **Sprint do quick-add (ruling 7):** payload inclui `sprint_id` = sprint ativo quando a aba é SPRINT; nos demais casos `sprint_id` ausente (bug nasce no backlog). Intuitivo e preserva a semântica existente; testado no smoke.
- **Sem** menu "⋯" e **sem** "+ Adicionar outra lista" (UI morta/fora de escopo).

### Card (rosto)

- **Barra de topo 4px** na cor da severidade (substitui a linha dot+texto de severidade; severidade continua acessível via tooltip da barra, chip no form de edição e export). Decisão minha: o rosto da imagem é limpo, e a cor já codifica severidade.
- Título (como hoje), descrição truncada (como hoje), due date (como hoje).
- **Badge de checklist** no rodapé do card: `▣ 2/4` quando `total > 0` (escondido quando 0). Click (com `stopPropagation`, pois o card abre o editor no click) alterna a expansão inline.
- Chips de labels e meta muted (responsável/ambiente, comentários, capturas, `PT n`) continuam como hoje.

### Checklist expandida (inline no card)

- Lista de itens: checkbox (toggle `done` via PATCH), título, `×` apagar (DELETE, sem confirmação — decisão minha, item leve).
- Input "+ Adicionar item" no fim; Enter cria; lista rola se > 6 itens (max-height).
- **Drag com checklist expandida (ruling 9):** quando expandida, o card vira `draggable={false}` (você está editando, não movendo); colapsado, o card inteiro continua arrastável como hoje. Assim checkbox/input/`×` funcionam sem brigar com o DnD do Chromium.

### BACKLOG e SPRINT tabs

- São **kanbans filtrados** (mesmas 4 colunas; as abas só mudam o param `sprint` da listagem) — não há view de lista. Ganham o rosto novo do card e o quick-add das colunas (ruling 8: quick-add existe em todas as abas, com a regra de `sprint_id` acima). Nada além disso muda nessas duas abas.

## Edge cases

- Task com título só de espaços: POST → 400; PATCH → no-op (convenção já comentada em `PATCH /sprints/:id`).
- Checklist vazia → badge escondido; expandir não existe (não há badge).
- Bug deletado → tasks caem (CASCADE).
- Quick-add com título vazio → cancela silenciosamente (sem request).
- Dois cards abertos expandidos ao mesmo tempo → permitido (state por bug id, sem acordeão global).
- **Mobile (ruling 11):** escopo visual/composicional; shots de sanidade de layout. DnD touch é fora de escopo (limitação já existente do HTML5 DnD) e fica documentada como tal.
- **`updated_at` do bug (ruling 12):** mutação de task **não** bumpa `bugs.updated_at` (evita reordenar o board no meio da sessão; `ORDER BY updated_at DESC` da listagem). `tasks.updated_at` avança na própria linha.
- **BugForm (ruling 13):** checklist é card-only nesta entrega; seção de tasks no modal de detalhe é follow-up, não escopo.

## Testes

- `smoke.mjs`: CRUD de tasks (201/200/204), 400 título vazio/longo no POST, no-op de título em branco no PATCH, `done` como boolean e como 0/1, 404 em task inexistente, viewer 403 em POST, 404 em bug alheio/inexistente, CASCADE ao deletar bug, toggle done persiste, contagens `task_count`/`tasks_done` presentes no GET de bugs.
- Visual: shots Playwright do board (coluna com quick-add, card com badge, checklist expandida) em desktop + mobile.

## What's left to the builder

- Tokens CSS exatos para coluna/card por tema (light e dark) mantendo BRUTAL LEDGER; sombra vs borda hairline para separar coluna do fundo.
- Decomposição de componentes (ex.: `TaskChecklist.jsx` inline no card vs. dentro de `kcard`) e local do state de expansão.
- Ordem exata do `CREATE TABLE tasks` dentro do `init()` (após bugs).
- Detalhes de UX de foco/teclado no quick-add e na checklist (Tab/Enter/Esc).

## Rulings (decisões minhas, registradas)

1. Tasks sem auditoria em `bug_history`.
2. Apagar item de checklist sem confirmação.
3. Barra de topo substitui dot+texto de severidade no rosto do card.
4. Sem menu ⋯ na coluna e sem "+ Adicionar outra lista" (escopo A).
5. Position = ordem de criação; sem reorder.
6. BACKLOG/SPRINT são kanbans filtrados (não views de lista) e ganham rosto novo + quick-add.
7. Quick-add na aba SPRINT anexa o bug ao sprint ativo; nas demais abas nasce no backlog.
8. Quick-add existe nas colunas de todas as abas (componente único de coluna).
9. Card expandido vira `draggable={false}`; colapsado, drag inteiro como hoje.
10. Contagens de tasks não entram no export CSV/JSON.
11. Mobile é escopo visual; DnD touch fora de escopo (limitação documentada).
12. Mutação de task não bumpa `bugs.updated_at`.
13. Checklist é card-only nesta entrega (seção no BugForm = follow-up).
14. Contagens dos cards vêm de `task_count`/`tasks_done` em `GET /projects/:id/bugs` (única mexida em index.js); sem N+1.