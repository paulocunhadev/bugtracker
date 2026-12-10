# Board estilo Trello + checklist de tasks — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dar ao board do BugTrack o visual/fluxo de um Trello (colunas arredondadas, card com barra de cor da severidade e badge de checklist `▣ done/total`, quick-add "+ Adicionar um cartão" por coluna) com a entidade nova `tasks` (checklist por bug), sem mudar a semântica de sprints/backlog/abas.

**Architecture:** Backend aditivo: tabela `tasks` nasce no `init()` de `server/src/features.js`; rotas novas só em features.js (router `r`, paths sem prefixo `/api`); a única mexida em `index.js` são duas subqueries de contagem em `GET /projects/:id/bugs`. Frontend: rosto novo do card + quick-add em `App.jsx`, checklist expandida em componente novo `client/src/components/TaskChecklist.jsx`, geometria em `client/src/styles.css`.

**Tech Stack:** Node ≥22 + Express + node:sqlite (server); React 18 + Vite (client); suíte `server/test/smoke.mjs` (HTTP real, `npm test` em `server/`); verificação visual/funcional via Playwright-core headless Edge (harness descartável em `%TEMP%\pwtest`).

**Spec:** `docs/superpowers/specs/2026-12-09-trello-board-design.md` (14 rulings pinados; este plan os implementa).

## Global Constraints

- Rotas novas SOMENTE em `server/src/features.js` no router `r` (montado `app.use('/api', r)`); paths **sem** prefixo `/api`.
- `index.js`: mexer APENAS no SELECT de `GET /api/projects/:id/bugs` (duas subqueries). Nenhuma outra rota/estrutura.
- Toda escrita com `writeGuard`; posse via lookup existente (`ownProject`, `SELECT b.id FROM bugs b JOIN projects p ...`) ou helper novo `ownTask` (padrão do spec).
- Migrações idempotentes: `CREATE TABLE IF NOT EXISTS` + `CREATE INDEX IF NOT EXISTS` no `init()` de features.js, após a tabela `sprints`.
- `done` é INTEGER 0/1 no banco; a API aceita boolean OU 0/1 no PATCH.
- Erros em pt-BR no formato `{ error: '...' }`,.status codes do spec (400/403/404/201/204).
- UI: copy pt-BR; convenções existentes (`<p className="error">`, `isViewer` esconde escrita, `api(path, { method, body })` de `client/src/api.js`).
- Copy do quick-add EXATA: `+ Adicionar um cartão`. Badge EXATO: `▣ {done}/{total}`.
- Tests: adicionar checks em `server/test/smoke.mjs` (nunca criar arquivo de teste novo no server); rodar `npm test` dentro de `server/`.
- NUNCA stage/commit `server/probe-feat.db-shm` / `server/probe-feat.db-wal` (artefatos runtime trackados, deleções deliberadas no working tree).
- Contagens de tasks NÃO entram no export CSV/JSON (ruling 10).
- Mutação de task NÃO bumpa `bugs.updated_at` (ruling 12) — as rotas de tasks nunca fazem UPDATE em `bugs`.

## Review Focus

Cinco falhas prováveis que nenhum teste de UI pega e que um usuário real ia sentir; cada uma tem teste na task dona:

1. **Task em bug alheio/inexistente** — `POST /bugs/:id/tasks`, `PATCH/DELETE /tasks/:id` em id que não é do projeto do usuário deve dar 404 (não 500, não vazar task de outro projeto). → Task 1 (check 'task de bug alheio => 404' + 'task inexistente => 404').
2. **Título só de espaços** — POST com `title: '   '` deve dar 400; PATCH com `title: '   '` deve ser no-op (não apagar, não 400). Convenção já existe no `PATCH /sprints/:id`. → Task 1 (dois checks separados).
3. **`done` em formato estranho** — `done: 'yes'` ou `done: 2` → 400; boolean e 0/1 funcionam. → Task 1 (check 'PATCH done formato inválido => 400' + toggle check).
4. **Quick-add no sprint** (ruling 7) — o par POST `{title, status}` + PATCH `sprint_id` (o caminho que o quick-add usa) precisa fazer o bug aparecer no filtro `?sprint=<id>` e SUMIR do `?sprint=backlog`. Se isso quebrar, o quick-add da aba SPRINT cria bugs perdidos. → Task 2 (check 'caminho do quick-add: ... no filtro e sai do backlog').
5. **Board reordenando sozinho** (ruling 12) — qualquer mutação de task (criar/concluir/apagar) não pode mexer em `bugs.updated_at`, senão o board reordena (`ORDER BY updated_at DESC`) no meio da sessão. → Task 1 (check 'mutação de task não muda updated_at do bug').

---

### Task 1: Tabela `tasks` + CRUD de tasks em features.js

**Files:**
- Modify: `server/src/features.js` — `init()` (após o `CREATE TABLE ... sprints`, antes do array `adds`) e novo bloco de rotas após o fim da rota `/sprints/:id/burndown` (linha ~332, antes do comentário `// Webhook de entrada`)
- Test: `server/test/smoke.mjs` — novo bloco `── tasks (board Trello) ──` inserido logo antes do `} catch (err) {` final (depois do último check do R2)

**Interfaces:**
- Consumes: `writeGuard`, `ownProject`, `db` (já existem); padrão de posse de bug `SELECT b.id FROM bugs b JOIN projects p ON b.project_id=p.id WHERE b.id=? AND p.user_id=?`.
- Produces (o Task 2/3/4 e o Playwright dependem destes nomes exatos):
  - `GET /bugs/:id/tasks` → 200 `[{id, bug_id, title, done, position, created_at, updated_at}]` ordenado por `position, id`; 404 `{error:'Bug não encontrado'}` se bug inexistente/sem posse.
  - `POST /bugs/:id/tasks` body `{title}` → 201 a task criada (mesmas chaves); 400 se title ausente/vazio/trim/slice>200.
  - `PATCH /tasks/:id` body `{title?, done?}` → 200 task atualizada; 404 se task inexistente/sem posse; 400 se title inválido (>200), `done` em formato inválido, ou body sem nenhum dos dois campos; title só de espaços = no-op (demais campos aplicados).
  - `DELETE /tasks/:id` → 204; 404 se inexistente/sem posse.
  - Helper interno `ownTask(tid, uid)`: `SELECT t.id FROM tasks t JOIN bugs b ON t.bug_id=b.id JOIN projects p ON b.project_id=p.id WHERE t.id=? AND p.user_id=?`.
  - `position` na criação: `(SELECT COALESCE(MAX(position)+1, 0) FROM tasks WHERE bug_id=?)`.
  - Colunas do card vindas do Task 2: `task_count`, `tasks_done` (INTEGER).

- [ ] **Step 1: Escrever os checks que falham no smoke**

Inserir em `server/test/smoke.mjs`, logo antes do `} catch (err) {` (depois do check 'bug fechado dentro da janela decrementa o restante'), bloco auto-contido (cria projeto próprio, mesmo padrão dos blocos de sprints):

```js
  // ── tasks (board Trello) ──
  const pt = await fetch(`http://127.0.0.1:${PORT}/api/projects`, { method: 'POST', headers: jsonH, body: JSON.stringify({ name: 'Tasks Test' }) });
  const pT = pt.ok ? await pt.json() : {};
  const bT = await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${pT.id ?? 0}/bugs`, { method: 'POST', headers: jsonH, body: JSON.stringify({ title: 'Bug com checklist' }) })).json();

  const t1 = await fetch(`http://127.0.0.1:${PORT}/api/bugs/${bT.id ?? 0}/tasks`, { method: 'POST', headers: jsonH, body: JSON.stringify({ title: '  reproduzir  ' }) });
  const t1j = t1.ok ? await t1.json() : {};
  check('POST task cria (201) e trim o título', t1.status === 201 && t1j.title === 'reproduzir');
  const t2 = await fetch(`http://127.0.0.1:${PORT}/api/bugs/${bT.id ?? 0}/tasks`, { method: 'POST', headers: jsonH, body: JSON.stringify({ title: 'corrigir' }) });
  const t2j = t2.ok ? await t2.json() : {};
  check('POST segunda task (201)', t2.status === 201);
  const tEmpty = await fetch(`http://127.0.0.1:${PORT}/api/bugs/${bT.id ?? 0}/tasks`, { method: 'POST', headers: jsonH, body: JSON.stringify({ title: '   ' }) });
  check('POST task título só espaços => 400', tEmpty.status === 400);
  const tLong = await fetch(`http://127.0.0.1:${PORT}/api/bugs/${bT.id ?? 0}/tasks`, { method: 'POST', headers: jsonH, body: JSON.stringify({ title: 'x'.repeat(201) }) });
  check('POST task título > 200 => 400', tLong.status === 400);
  const tList = await fetch(`http://127.0.0.1:${PORT}/api/bugs/${bT.id ?? 0}/tasks`, { headers: spAuth });
  const tListJ = tList.ok ? await tList.json() : [];
  check('GET tasks ordenado por position,id', Array.isArray(tListJ) && tListJ.length === 2 && tListJ[0].title === 'reproduzir' && tListJ[1].title === 'corrigir');

  const dBool = await fetch(`http://127.0.0.1:${PORT}/api/tasks/${t1j.id ?? 0}`, { method: 'PATCH', headers: jsonH, body: JSON.stringify({ done: true }) });
  check('PATCH done boolean => 200 e done=1', dBool.status === 200 && (await dBool.json()).done === 1);
  const dNum = await fetch(`http://127.0.0.1:${PORT}/api/tasks/${t1j.id ?? 0}`, { method: 'PATCH', headers: jsonH, body: JSON.stringify({ done: 0 }) });
  check('PATCH done 0/1 => 200 e done=0', dNum.status === 200 && (await dNum.json()).done === 0);
  const dBad = await fetch(`http://127.0.0.1:${PORT}/api/tasks/${t1j.id ?? 0}`, { method: 'PATCH', headers: jsonH, body: JSON.stringify({ done: 'yes' }) });
  check('PATCH done formato inválido => 400', dBad.status === 400);
  const tWs = await fetch(`http://127.0.0.1:${PORT}/api/tasks/${t1j.id ?? 0}`, { method: 'PATCH', headers: jsonH, body: JSON.stringify({ title: '   ' }) });
  check('PATCH title só espaços => no-op (título intacto)', tWs.status === 200 && (await tWs.json()).title === 'reproduzir');
  const tMiss = await fetch(`http://127.0.0.1:${PORT}/api/tasks/999999`, { method: 'PATCH', headers: jsonH, body: JSON.stringify({ done: 1 }) });
  check('PATCH task inexistente => 404', tMiss.status === 404);

  // ruling 12: task não pode bumpar updated_at do bug (board não pode reordenar)
  const bBefore = await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${pT.id ?? 0}/bugs`, { headers: spAuth })).json();
  const upBefore = bBefore.find((b) => b.id === bT.id)?.updated_at;
  await fetch(`http://127.0.0.1:${PORT}/api/tasks/${t2j.id ?? 0}`, { method: 'PATCH', headers: jsonH, body: JSON.stringify({ done: 1 }) });
  const bAfter = await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${pT.id ?? 0}/bugs`, { headers: spAuth })).json();
  check('mutação de task não muda updated_at do bug (ruling 12)', bAfter.find((b) => b.id === bT.id)?.updated_at === upBefore);

  // posse: usuário de outro projeto não enxerga/edita tasks
  const otherEmail = `other-${crypto.randomBytes(4).toString('hex')}@x.com`;
  await fetch(`${base}/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Other', email: otherEmail, password: 'senha12345' }) });
  const otherAuth = { Authorization: 'Bearer ' + (await (await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: otherEmail, password: 'senha12345' })) })).json().token };
  const steal = await fetch(`http://127.0.0.1:${PORT}/api/bugs/${bT.id ?? 0}/tasks`, { method: 'POST', headers: { ...otherAuth, 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'roubar' }) });
  check('task de bug alheio => 404', steal.status === 404);
  const stealPatch = await fetch(`http://127.0.0.1:${PORT}/api/tasks/${t1j.id ?? 0}`, { method: 'PATCH', headers: { ...otherAuth, 'Content-Type': 'application/json' }, body: JSON.stringify({ done: 1 }) });
  check('PATCH task de bug alheio => 404', stealPatch.status === 404);

  // viewer não escreve
  const vEmail2 = `view2-${crypto.randomBytes(4).toString('hex')}@x.com`;
  await fetch(`${base}/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'V2', email: vEmail2, password: 'senha12345' }) });
  const v2 = await (await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: vEmail2, password: 'senha12345' })) })).json();
  await fetch(`${base}/users/me/role`, { method: 'PATCH', headers: { Authorization: `Bearer ${v2.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ role: 'viewer' }) });
  const vPost = await fetch(`http://127.0.0.1:${PORT}/api/bugs/${bT.id ?? 0}/tasks`, { method: 'POST', headers: { Authorization: `Bearer ${v2.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'x' }) });
  check('viewer POST task => 403', vPost.status === 403);

  // DELETE + CASCADE
  const del = await fetch(`http://127.0.0.1:${PORT}/api/tasks/${t2j.id ?? 0}`, { method: 'DELETE', headers: spAuth });
  check('DELETE task => 204', del.status === 204);
  const tList2res = await fetch(`http://127.0.0.1:${PORT}/api/bugs/${bT.id ?? 0}/tasks`, { headers: spAuth });
  const tList2 = tList2res.ok ? await tList2res.json() : [];
  check('task apagada some da lista', Array.isArray(tList2) && tList2.length === 1);
  const delBug = await fetch(`http://127.0.0.1:${PORT}/api/bugs/${bT.id ?? 0}`, { method: 'DELETE', headers: spAuth });
  const tAfterBug = await fetch(`http://127.0.0.1:${PORT}/api/bugs/${bT.id ?? 0}/tasks`, { headers: spAuth });
  check('deletar bug => tasks caem (GET 404, sem erro no servidor)', delBug.ok && tAfterBug.status === 404);
```

Os blocos acima são verbose de propósito para ficar self-contained (cada `check` é uma asserção do spec); pode compactar com variáveis sem mudar o comportamento exigido.

- [ ] **Step 2: Rodar e ver o RED**

Run: `cd "D:/Project/Bug Tracker/server" && npm test`
Expected: os novos checks FAIL (rotas 404/500 — `tasks` não existe), resto da suite PASS. Se o servidor nem subir (erro de SQL no init), o RED é o próprio boot — consertar só o `CREATE TABLE` primeiro.

- [ ] **Step 3: Criar a tabela no `init()` de features.js**

Após o `db.exec` da tabela `sprints` e antes do `const adds = [`, inserir (SQL exato do spec):

```js
  db.exec(`CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bug_id INTEGER NOT NULL REFERENCES bugs(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0,
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')));`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_tasks_bug ON tasks(bug_id);');
```

- [ ] **Step 4: Implementar as rotas de tasks**

Após o fim de `r.get('/sprints/:id/burndown', ...)` (linha ~332) e antes do comentário `// Webhook de entrada`, adicionar o helper `ownTask` e as quatro rotas, seguindo exatamente os padrões do arquivo (`writeGuard` nas escritas, `res.status(404).json({ error: ... })` com as mensagens do spec):

```js
const ownTask = (tid, uid) => db.prepare(`
  SELECT t.id FROM tasks t JOIN bugs b ON t.bug_id = b.id JOIN projects p ON b.project_id = p.id
  WHERE t.id = ? AND p.user_id = ?`).get(tid, uid);
const ownBug = (bid, uid) => db.prepare(`
  SELECT b.id FROM bugs b JOIN projects p ON b.project_id = p.id
  WHERE b.id = ? AND p.user_id = ?`).get(bid, uid);

r.get('/bugs/:id/tasks', (req, res) => {
  if (!ownBug(Number(req.params.id), req.user.id)) { res.status(404).json({ error: 'Bug não encontrado' }); return; }
  res.json(db.prepare('SELECT * FROM tasks WHERE bug_id=? ORDER BY position, id').all(Number(req.params.id)));
});

r.post('/bugs/:id/tasks', writeGuard, (req, res) => {
  if (!ownBug(Number(req.params.id), req.user.id)) { res.status(404).json({ error: 'Bug não encontrado' }); return; }
  const title = String((req.body || {}).title || '').trim().slice(0, 200);
  if (!title) { res.status(400).json({ error: 'title é obrigatório (máx. 200)' }); return; }
  const pos = db.prepare('SELECT COALESCE(MAX(position)+1, 0) AS p FROM tasks WHERE bug_id=?').get(Number(req.params.id)).p;
  const r2 = db.prepare('INSERT INTO tasks(bug_id,title,position) VALUES(?,?,?)').run(Number(req.params.id), title, pos);
  res.status(201).json(db.prepare('SELECT * FROM tasks WHERE id=?').get(Number(r2.lastInsertRowid)));
});

r.patch('/tasks/:id', writeGuard, (req, res) => {
  const tid = Number(req.params.id);
  if (!ownTask(tid, req.user.id)) { res.status(404).json({ error: 'Task não encontrada' }); return; }
  const body = req.body || {};
  if (!('title' in body) && !('done' in body)) { res.status(400).json({ error: 'Informe title ou done' }); return; }
  if ('done' in body) {
    const d = body.done;
    if (typeof d === 'boolean' || (Number.isInteger(d) && (d === 0 || d === 1))) {
      db.prepare("UPDATE tasks SET done=?, updated_at=datetime('now') WHERE id=?").run(d ? 1 : 0, tid);
    } else { res.status(400).json({ error: 'done deve ser boolean ou 0/1' }); return; }
  }
  if ('title' in body && typeof body.title === 'string' && body.title.trim()) {
    const t = body.title.trim().slice(0, 200);
    if (!t) { /* só espaços: no-op */ } else {
      db.prepare("UPDATE tasks SET title=?, updated_at=datetime('now') WHERE id=?").run(t, tid);
    }
  } else if ('title' in body && typeof body.title === 'string' && body.title.trim() === '' ) {
    // title só de espaços = no-op (convenção do PATCH /sprints/:id)
  } else if ('title' in body) {
    res.status(400).json({ error: 'title inválido' }); return;
  }
  res.json(db.prepare('SELECT * FROM tasks WHERE id=?').get(tid));
});

r.delete('/tasks/:id', writeGuard, (req, res) => {
  const tid = Number(req.params.id);
  if (!ownTask(tid, req.user.id)) { res.status(404).json({ error: 'Task não encontrada' }); return; }
  db.prepare('DELETE FROM tasks WHERE id=?').run(tid);
  res.status(204).end();
});
```

Atenção à ordem dos guards: `ownBug`/`ownTask` ANTES de gravar (um 404 nunca vaza escrita). O `PATCH` acima tem a cadeia de title um pouco verbosa — simplifique para: title presente e string → trim; vazio após trim → no-op; >200 → 400; não-string → 400. O que os checks pinam é o comportamento, não a forma.

- [ ] **Step 5: Rodar e ver o GREEN**

Run: `cd "D:/Project/Bug Tracker/server" && npm test`
Expected: todos os checks PASS (52 antigos + os novos), saída `✅ Todos os testes passaram`.

- [ ] **Step 6: Commit**

```bash
git add server/src/features.js server/test/smoke.mjs
git commit -m "feat(api): entidade tasks — CRUD de checklist por bug (board Trello)"
```

---

### Task 2: Contagens `task_count`/`tasks_done` no GET de bugs

**Files:**
- Modify: `server/src/index.js` — SELECT de `GET /api/projects/:id/bugs` (bloco `const sql = \`` ~linha 211): adicionar duas subqueries após `file_count`
- Test: `server/test/smoke.mjs` — dois checks no bloco de tasks do Task 1 (ou bloco novo logo depois, reusando `pT`/`bT` — mas `bT` já foi deletado no fim do bloco do Task 1; crie bug novo no mesmo bloco ANTES do DELETE final, ou bloco próprio curto)

**Interfaces:**
- Consumes: tabela `tasks` (Task 1).
- Produces: cada bug em `GET /projects/:id/bugs` (e filtros `?sprint=`, `?status=`, etc.) ganha `task_count: Integer` e `tasks_done: Integer`. O map final `rows.map(({ labels_json, ...b }) => ({ ...b, labels }))` já espalha — nada mais a fazer no response. Tasks 3/4 leem `b.task_count`/`b.tasks_done`.

- [ ] **Step 1: Escrever os checks que falham**

No bloco de tasks do Task 1, ANTES do `DELETE` final do bug (ou em bloco novo após o bloco do Task 1, criando projeto+bug próprios — escolha uma e mantenha a suite legível), adicionar:

```js
  // contagens no rosto dos cards (ruling 14: sem N+1, vêm na listagem)
  const cntB = await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${pT.id ?? 0}/bugs`, { method: 'POST', headers: jsonH, body: JSON.stringify({ title: 'Bug com contagem' }) })).json();
  await fetch(`http://127.0.0.1:${PORT}/api/bugs/${cntB.id ?? 0}/tasks`, { method: 'POST', headers: jsonH, body: JSON.stringify({ title: 'a' }) });
  await fetch(`http://127.0.0.1:${PORT}/api/bugs/${cntB.id ?? 0}/tasks`, { method: 'POST', headers: jsonH, body: JSON.stringify({ title: 'b' }) });
  await fetch(`http://127.0.0.1:${PORT}/api/bugs/${cntB.id ?? 0}/tasks`, { method: 'POST', headers: jsonH, body: JSON.stringify({ title: 'c' }) });
  await fetch(`http://127.0.0.1:${PORT}/api/tasks/${(await (await fetch(`http://127.0.0.1:${PORT}/api/bugs/${cntB.id ?? 0}/tasks`, { headers: spAuth })).json())[1].id}`, { method: 'PATCH', headers: jsonH, body: JSON.stringify({ done: 1 }) });
  const listCnt = (await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${pT.id ?? 0}/bugs`, { headers: spAuth })).json()).find((b) => b.id === cntB.id);
  check('listagem traz task_count/tasks_done (ruling 14)', listCnt?.task_count === 3 && listCnt?.tasks_done === 1);
  const listBug = (await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${pT.id ?? 0}/bugs`, { headers: spAuth })).json()).find((b) => b.id === (await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${pT.id ?? 0}/bugs`, { method: 'POST', headers: jsonH, body: JSON.stringify({ title: 'Sem tasks' }) })).json()).id);
  check('bug sem tasks conta 0/0', listBug?.task_count === 0 && listBug?.tasks_done === 0);

  // ruling 7: o caminho do quick-add (POST com status + PATCH sprint_id) cai no filtro do sprint
  const qaP = await (await fetch(`http://127.0.0.1:${PORT}/api/projects`, { method: 'POST', headers: jsonH, body: JSON.stringify({ name: 'QuickAdd Path' }) })).json();
  const qaS = await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${qaP.id ?? 0}/sprints`, { method: 'POST', headers: jsonH, body: JSON.stringify({ name: 'Sprint QA' }) })).json();
  const qaB = await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${qaP.id ?? 0}/bugs`, { method: 'POST', headers: jsonH, body: JSON.stringify({ title: 'QA card', status: 'in_progress' }) })).json();
  await fetch(`http://127.0.0.1:${PORT}/api/bugs/${qaB.id ?? 0}`, { method: 'PATCH', headers: jsonH, body: JSON.stringify({ sprint_id: qaS.id ?? 0 }) });
  const qaIn = await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${qaP.id ?? 0}/bugs?sprint=${qaS.id}`, { headers: spAuth })).json();
  const qaBack = await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${qaP.id ?? 0}/bugs?sprint=backlog`, { headers: spAuth })).json();
  check('caminho do quick-add: bug com status no sprint aparece no filtro e sai do backlog', Array.isArray(qaIn) && qaIn.some((b) => b.id === qaB.id && b.status === 'in_progress') && Array.isArray(qaBack) && !qaBack.some((b) => b.id === qaB.id));
```

(Esse bloco é verbose de propósito só para ficar self-contained; pode compactar com variáveis.)

- [ ] **Step 2: Rodar e ver o RED**

Run: `cd "D:/Project/Bug Tracker/server" && npm test`
Expected: os dois checks novos FAIL (`task_count` undefined).

- [ ] **Step 3: Adicionar as subqueries no SELECT de index.js**

No `const sql = \`` do `GET /api/projects/:id/bugs`, após a linha do `file_count`, inserir:

```sql
      (SELECT COUNT(*) FROM tasks t WHERE t.bug_id = b.id) AS task_count,
      (SELECT COUNT(*) FROM tasks t WHERE t.bug_id = b.id AND t.done = 1) AS tasks_done,
```

Nada mais muda: o `rows.map(({ labels_json, ...b }) => ({ ...b, labels: ... }))` já propaga as duas colunas.

- [ ] **Step 4: Rodar e ver o GREEN**

Run: `cd "D:/Project/Bug Tracker/server" && npm test`
Expected: suite toda PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/index.js server/test/smoke.mjs
git commit -m "feat(api): contagens task_count/tasks_done na listagem de bugs (ruling 14)"
```

---

### Task 3: Rosto do card Trello + geometria das colunas + quick-add

**Files:**
- Modify: `client/src/App.jsx` — bloco do card `<article className="kcard">` (~linhas 664-697) e o `<section className="kanban-col">` (~649-699); novo componente local `QuickAdd` definido antes do componente da view do projeto
- Modify: `client/src/styles.css` — regras `.kanban-col` (~L49), novas `.kbar`, `.kbadge`, `.quick-add`
- Test: verificação manual/Playwright no Task 5 (não há test runner no client; o contrato de API que o quick-add usa já está pinado no smoke do Task 1/2)

**Interfaces:**
- Consumes: `api(path, { method, body })` de `client/src/api.js`; `SEV_COLOR`, `SEV_LABEL_SAFE`, `STATUS`, `truncate`, `isViewer`, `boardTab`, `activeSprint`, `load` (todos existentes em App.jsx); `b.task_count`/`b.tasks_done` (Task 2).
- Produces (Task 4 consome): no estado do componente da view do projeto, `expanded` (objeto `{ [bugId]: boolean }`) e `toggleExpanded(bugId)`; no card, a badge `.kbadge` com `onClick` que chama `toggleExpanded`.

- [ ] **Step 1: Estado de expansão + toggle no componente da view do projeto**

No componente que renderiza o kanban (onde estão `boardTab`/`dragOver`), adicionar junto dos outros `useState`:

```jsx
const [expanded, setExpanded] = useState({}); // { [bugId]: true } — card com checklist aberta (ruling 9)
const toggleExpanded = (id) => setExpanded((m) => ({ ...m, [id]: !m[id] }));
```

- [ ] **Step 2: QuickAdd component**

Definir em App.jsx (antes da view do projeto, ao lado de `Login`/outros helpers locais):

```jsx
// Quick-add estilo Trello: "+ Adicionar um cartão" no pé de cada coluna (ruling 8: existe em todas as abas).
// Na aba SPRINT anexa ao sprint ativo; nas demais o bug nasce no backlog (ruling 7).
function QuickAdd({ projectId, status, sprintId, onCreated }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [err, setErr] = useState('');
  const submit = async () => {
    const t = title.trim();
    if (!t) { setOpen(false); setTitle(''); return; } // vazio: cancela silencioso
    try {
      setErr('');
      const b = await api(`/projects/${projectId}/bugs`, { method: 'POST', body: { title: t, status } });
      if (sprintId) await api(`/bugs/${b.id}`, { method: 'PATCH', body: { sprint_id: sprintId } });
      setTitle(''); setOpen(false); onCreated();
    } catch (e) { setErr(e.message); }
  };
  if (!open) return <button type="button" className="quick-add" onClick={() => setOpen(true)}>+ Adicionar um cartão</button>;
  return (
    <div className="quick-add-form">
      <input autoFocus value={title} placeholder="Título do cartão…"
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') { setOpen(false); setTitle(''); } }} />
      {err && <p className="error">{err}</p>}
    </div>
  );
}
```

`createBug` não aceita `sprint_id` — por isso o POST + PATCH (contrato já testado no smoke). Não mudar `createBug`.

- [ ] **Step 3: Renderizar o quick-add no pé de cada coluna**

No `<section className="kanban-col">`, logo após o `{items.map(...)}</article>)}` (fim do mapa de cards, antes do `</section>`):

```jsx
{!isViewer && (
  <QuickAdd projectId={project.id} status={col.key}
    sprintId={boardTab === 'sprint' && activeSprint ? activeSprint.id : null}
    onCreated={load} />
)}
```

- [ ] **Step 4: Rosto novo do card (barra de topo + badge)**

No `<article className="kcard">`:
1. Trocar o `<div className="kmeta">` atual (sev-dot + sev-text, ~linhas 672-675) pela barra de topo (ruling 3):
```jsx
<span className="kbar" style={{ background: SEV_COLOR[b.severity] }} title={SEV_LABEL_SAFE(b.severity)} />
```
2. Após o bloco final de `.kmeta muted` (comentários/capturas/pontos), adicionar a badge (escondida quando 0; stopPropagation porque o card abre o editor no click):
```jsx
{(b.task_count ?? 0) > 0 && (
  <button type="button" className="kbadge" title="Checklist"
    onClick={(ev) => { ev.stopPropagation(); toggleExpanded(b.id); }}>
    ▣ {b.tasks_done ?? 0}/{b.task_count}
  </button>
)}
```
3. `draggable` do article vira condicional (ruling 9): `draggable={!expanded[b.id]}`.
4. Ajuste mínimo do `onClick` do article: nada (a badge já faz stopPropagation; a checklist do Task 4 faz o mesmo no próprio container).

- [ ] **Step 5: CSS (styles.css)**

Substituir/augentar as regras kanban mantendo os tokens BRUTAL LEDGER (valores exatos são escolha do builder dentro do tema; o mínimo que o spec pinna é raio ~10px e barra de 4px):

```css
.kanban-col { border-radius: 10px; }               /* geometria Trello; hairline/sombra à escolha do builder */
.kcard { position: relative; overflow: hidden; }   /* a barra de topo gruda no card */
.kbar { display: block; height: 4px; border-radius: 2px; margin: -4px -12px 8px; } /* barra full-bleed no topo */
.kbadge { /* chip discreto: fonte mono menor, cor muted, hover destaque; sem borda forte */ }
.quick-add { /* botão full-width, tracejado ou fundo sutil, cursor pointer, hover visível */ }
.quick-add-form input { /* full-width, mesma altura dos inputs existentes */ }
```

O builder decide sombra vs borda hairline e os tons por tema (light/dark) — deixa registrado no spec como escolha do builder.

- [ ] **Step 6: Verificar build + commit**

Run: `cd "D:/Project/Bug Tracker/client" && npm run build` → build verde.
```bash
git add client/src/App.jsx client/src/styles.css
git commit -m "feat(ui): card estilo Trello — barra de severidade, badge de checklist e quick-add por coluna"
```

---

### Task 4: Checklist expandida inline (TaskChecklist)

**Files:**
- Create: `client/src/components/TaskChecklist.jsx` (default export, props `{ bugId, isViewer }` — padrão de `SprintManage.jsx`)
- Modify: `client/src/App.jsx` — render da checklist dentro do `<article className="kcard">` quando `expanded[b.id]`; import de TaskChecklist
- Modify: `client/src/styles.css` — `.task-list`, `.task-item`, `.task-add` (rolagem com >6 itens: `max-height`)

**Interfaces:**
- Consumes: `api` (client/src/api.js); rotas do Task 1 (`GET/POST /bugs/:id/tasks`, `PATCH/DELETE /tasks/:id`); `expanded`/`toggleExpanded` (Task 3); `isViewer`.
- Produces: nenhum nome novo para tasks posteriores — o Task 5 só interage via DOM (`data-testid` não é convenção do repo; o script usa seletores de classe/ texto).

- [ ] **Step 1: Criar TaskChecklist.jsx**

```jsx
// Checklist inline do card (board Trello): toggle done, apagar sem confirmação (ruling 2),
// Enter adiciona. Sem confirmação de delete e sem bump de updated_at do bug (server-side).
import { useEffect, useState } from 'react';
import api from '../api.js';

export default function TaskChecklist({ bugId, isViewer }) {
  const [tasks, setTasks] = useState([]);
  const [newTitle, setNewTitle] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    api(`/bugs/${bugId}/tasks`).then(setTasks).catch((e) => setErr(e.message));
  }, [bugId]);

  const toggle = async (t) => {
    setTasks((m) => m.map((x) => (x.id === t.id ? { ...x, done: x.done ? 0 : 1 } : x))); // otimista
    try { await api(`/tasks/${t.id}`, { method: 'PATCH', body: { done: !t.done } }); } catch (e) { setErr(e.message); }
  };
  const remove = async (t) => {
    setTasks((m) => m.filter((x) => x.id !== t.id));
    try { await api(`/tasks/${t.id}`, { method: 'DELETE' }); } catch (e) { setErr(e.message); }
  };
  const add = async () => {
    const t = newTitle.trim();
    if (!t) return;
    try {
      setErr('');
      const made = await api(`/bugs/${bugId}/tasks`, { method: 'POST', body: { title: t } });
      setTasks((m) => [...m, made]);
      setNewTitle('');
    } catch (e) { setErr(e.message); }
  };

  return (
    <div className="task-wrap" onClick={(ev) => ev.stopPropagation()}> {/* não abre o editor do card */}
      <ul className="task-list">
        {tasks.map((t) => (
          <li key={t.id} className="task-item">
            {!isViewer && <input type="checkbox" checked={!!t.done} onChange={() => toggle(t)} aria-label="concluir item" />}
            <span className={t.done ? 'task-title done' : 'task-title'}>{t.title}</span>
            {!isViewer && <button type="button" className="task-x" title="Apagar item" onClick={() => remove(t)}>×</button>}
          </li>
        ))}
      </ul>
      {err && <p className="error">{err}</p>}
      {!isViewer && (
        <input className="task-add" placeholder="+ Adicionar item" value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') add(); }} />
      )}
    </div>
  );
}
```

- [ ] **Step 2: Renderizar no card quando expandida**

Em App.jsx: `import TaskChecklist from './components/TaskChecklist.jsx';` e, dentro do `<article className="kcard">` (depois da badge, antes do `</article>`):

```jsx
{expanded[b.id] && <TaskChecklist bugId={b.id} isViewer={isViewer} />}
```

O `draggable={!expanded[b.id]}` do Task 3 já garante que o card expandido não briga com o DnD (ruling 9).

- [ ] **Step 3: CSS da checklist**

```css
.task-wrap { margin-top: 8px; border-top: 1px solid var(--line); padding-top: 6px; }
.task-list { list-style: none; margin: 0; padding: 0; max-height: 180px; overflow-y: auto; } /* >6 itens rola (spec) */
.task-item { display: flex; align-items: center; gap: 6px; padding: 2px 0; font-size: 0.85rem; }
.task-title.done { text-decoration: line-through; color: var(--muted); }
.task-x { margin-left: auto; border: 0; background: none; color: var(--muted); cursor: pointer; }
.task-add { width: 100%; }
```

- [ ] **Step 4: Build + commit**

Run: `cd "D:/Project/Bug Tracker/client" && npm run build` → verde.
```bash
git add client/src/components/TaskChecklist.jsx client/src/App.jsx client/src/styles.css
git commit -m "feat(ui): checklist expandida inline no card (tasks)"
```

---

### Task 5: Verificação Playwright (shots + fluxo funcional) + README

**Files:**
- Create (descartável, fora do repo): `%TEMP%\pwtest\check-trello.mjs` — harness Playwright-core headless Edge (mesmo padrão de `check-export.mjs`: `createRequire('C:/Users/paulo/.placeholder.js')`, `login.json` com credenciais — NUNCA vazar para fora; fixtures via API; limpeza no fim)
- Modify: `README.md` — seção curta "Board estilo Trello" (o que é: colunas, barra de severidade, badge ▣, quick-add, checklist; DnD touch fora de escopo — ruling 11)

**Interfaces:**
- Consumes: tudo das Tasks 1-4 rodando (backend :3000 e Vite :5173 já sobem em background; se caírem, reiniciar antes).
- Produces: evidência visual/funcional para o review final; nada dependente depois.

- [ ] **Step 1: Script de verificação**

Criar `C:\Users\paulo\AppData\Local\Temp\pwtest\check-trello.mjs` (padrão do `check-export.mjs` do diretório): fixture via API (projeto 'Trello Check', bug com 3 tasks, 1 concluída), abrir o app com token injetado, abrir o projeto via `page.evaluate` + `dispatchEvent` (clique em `.proj` pode estar fora da viewport), então:

- Asserts funcionais (check PASS/FAIL como no check-export):
  - card tem `.kbar` e `.kbadge` com texto `▣ 1/3`;
  - clicar na badge expande: aparece `.task-list` com 3 `.task-item`;
  - adicionar item via `.task-add` + Enter → lista vai a 4, badge vira `▣ 1/4`;
  - togglar checkbox do primeiro item → badge `▣ 2/4`;
  - quick-add: clicar `+ Adicionar um cartão`, digitar título, Enter → novo `.kcard` aparece na mesma coluna (procura pelo título);
  - card expandido tem `draggable="false"`; colapsado não tem.
- Shots: `board.png` (desktop 1280x800), `board-mobile.png` (390x844), `card-checklist.png` (card expandido) em `%TEMP%\pwtest\shots\`.
- Cleanup: apagar o projeto via API no fim (try/finally).

- [ ] **Step 2: Rodar**

Run: `node "C:/Users/paulo/AppData/Local/Temp/pwtest/check-trello.mjs"`
Expected: todos PASS + 3 shots. Se um assert falhar, corrigir a feature (não o script) e rodar de novo.

- [ ] **Step 3: README**

Adicionar seção `## Board estilo Trello` ao `README.md` (perto das seções de Sprints/burndown): 4-6 linhas descrevendo quick-add, barra de severidade, badge de checklist e checklist inline; uma linha documentando a limitação: arrastar por toque (mobile) não funciona (HTML5 DnD) — ruling 11.

- [ ] **Step 4: Commit**

```bash
git add README.md
git commit -m "docs(readme): board estilo Trello — quick-add, badge de checklist, limitação de DnD touch"
```

(O script `check-trello.mjs` fica fora do repo, em `%TEMP%\pwtest`, junto dos outros harnesses descartáveis.)