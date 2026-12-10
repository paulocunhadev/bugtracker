// features.js — módulo de funcionalidades extras do BugTrack.
import express from 'express';
import jwt from 'jsonwebtoken';
import db from './db.js';

const JWT_SECRET = process.env.JWT_SECRET || 'troque-este-segredo-jwt-em-producao';
const SEVERITIES = ['low', 'medium', 'high', 'critical'];
const STATUSES = ['open', 'in_progress', 'resolved', 'closed'];
const RELATION_KINDS = ['parent', 'blocked', 'duplicate'];

function init() {
  db.exec(`CREATE TABLE IF NOT EXISTS saved_views (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, name TEXT NOT NULL,
    filters_json TEXT DEFAULT '{}', created_at TEXT DEFAULT (datetime('now')));`);
  db.exec(`CREATE TABLE IF NOT EXISTS bug_relations (
    id INTEGER PRIMARY KEY AUTOINCREMENT, bug_id INTEGER NOT NULL REFERENCES bugs(id) ON DELETE CASCADE,
    target_bug_id INTEGER NOT NULL REFERENCES bugs(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('parent','blocked','duplicate')), created_at TEXT DEFAULT (datetime('now')));`);
  db.exec(`CREATE TABLE IF NOT EXISTS sprints (
    id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'planejado' CHECK (status IN ('planejado','ativo','fechado')),
    start_date TEXT DEFAULT '', end_date TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')));`);
  db.exec(`CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bug_id INTEGER NOT NULL REFERENCES bugs(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0,
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')));`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_tasks_bug ON tasks(bug_id);');
  const adds = [
    "ALTER TABLE bugs ADD COLUMN due_date TEXT DEFAULT ''",
    "ALTER TABLE bugs ADD COLUMN environment_os TEXT DEFAULT ''",
    "ALTER TABLE bugs ADD COLUMN environment_browser TEXT DEFAULT ''",
    "ALTER TABLE bugs ADD COLUMN environment_version TEXT DEFAULT ''",
    "ALTER TABLE users ADD COLUMN role TEXT DEFAULT 'editor'",
    "ALTER TABLE bugs ADD COLUMN sprint_id INTEGER REFERENCES sprints(id) ON DELETE SET NULL",
    "ALTER TABLE bugs ADD COLUMN points INTEGER NOT NULL DEFAULT 0",
  ];
  for (const sql of adds) { try { db.exec(sql); } catch {}
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_relations_uniq ON bug_relations(bug_id,target_bug_id,kind);');
}
init();

function ensureAdmin(uid) {
  const c = db.prepare("SELECT COUNT(*) AS c FROM users WHERE role='admin'").get();
  if (!c || !c.c) db.prepare("UPDATE users SET role='admin' WHERE id=? AND role<>'admin'").run(uid);
}

const ownProject = (pid, uid) => db.prepare('SELECT id FROM projects WHERE id=? AND user_id=?').get(pid, uid);

function ensureLabels(names) {
  const ids = [];
  for (let n of (names || [])) {
    n = String(n).trim().toLowerCase().slice(0, 40);
    if (!n) continue;
    let row = db.prepare('SELECT id FROM labels WHERE name=?').get(n);
    if (!row) { const ins = db.prepare('INSERT INTO labels(name) VALUES(?)').run(n); row = { id: Number(ins.lastInsertRowid) }; }
    ids.push(row.id);
  }
  return ids;
}

function createBug(projectId, userId, item) {
  const title = String(item.title || '').trim().slice(0, 200);
  if (!title) return null;
  const sev = SEVERITIES.includes(item.severity) ? item.severity : 'medium';
  const st = STATUSES.includes(item.status) ? item.status : 'open';
  const due = /^\d{4}-\d{2}-\d{2}$/.test(String(item.due_date || '')) ? String(item.due_date) : '';
  const envos = String(item.environment_os || '').trim().slice(0, 100);
  const envbr = String(item.environment_browser || '').trim().slice(0, 100);
  const envv = String(item.environment_version || '').trim().slice(0, 100);
  const pts = Number.isInteger(item.points) && item.points >= 0 && item.points <= 999 ? item.points : 0;
  const r = db.prepare(`INSERT INTO bugs(project_id,title,description,severity,status,assignee,due_date,environment_os,environment_browser,environment_version,points) VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
    .run(projectId, title, String(item.description || ''), sev, st, String(item.assignee || ''), due, envos, envbr, envv, pts);
  const id = Number(r.lastInsertRowid);
  db.prepare('INSERT INTO bug_history(bug_id,user_id,field,new_value) VALUES(?,?,?,?)').run(id, userId, 'created', title);
  for (const lid of ensureLabels(item.labels)) {
    try { db.prepare('INSERT OR IGNORE INTO bug_labels(bug_id,label_id) VALUES(?,?)').run(id, lid); } catch {}
  }
  return id;
}

function notify(event, payload) {
  const url = process.env.WEBHOOK_URL;
  if (!url) return;
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event, at: new Date().toISOString(), payload }) }).catch(() => {});
}

function auth(req, res, next) {
  const hdr = req.headers.authorization || '';
  let token = hdr.startsWith('Bearer ') ? hdr.slice(7) : '';
  if (!token && req.query.token) token = String(req.query.token);
  if (!token) { res.status(401).json({ error: 'Sessão inválida' }); return; }
  try {
    const p = jwt.verify(token, JWT_SECRET);
    const uid = p.id ?? p.userId;
    req.user = db.prepare('SELECT id, name, email, role FROM users WHERE id=?').get(uid);
    if (!req.user) { res.status(401).json({ error: 'Sessão inválida' }); return; }
    ensureAdmin(req.user.id);
    next();
  } catch { res.status(401).json({ error: 'Sessão inválida' }); }
}

function writeGuard(req, res, next) {
  if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method) && req.user.role === 'viewer') {
    res.status(403).json({ error: 'Perfil de visualização: somente leitura' }); return;
  }
  next();
}

// roleGuard: roda ANTES de todas as rotas /api — descodifica o token e bloqueia
// escrita para visitantes. Tambem faz a promocao automatica de admin (primeiro acesso).
function roleGuard(req, res, next) {
  const hdr = req.headers.authorization || '';
  let token = hdr.startsWith('Bearer ') ? hdr.slice(7) : '';
  if (!token && req.query.token) token = String(req.query.token);
  if (token) {
    try {
      const p = jwt.verify(token, JWT_SECRET);
      const uid = p.id ?? p.userId;
      req.user = db.prepare('SELECT id, name, email, role FROM users WHERE id=?').get(uid);
      if (req.user) ensureAdmin(req.user.id);
    } catch {}
  }
  if (req.user && ['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method) && req.user.role === 'viewer') {
    res.status(403).json({ error: 'Perfil de visualização: somente leitura' }); return;
  }
  next();
}

const r = express.Router();
r.use(auth);

r.patch('/users/me/role', writeGuard, (req, res) => {
  const role = String((req.body || {}).role || '');
  if (!['editor', 'viewer', 'admin'].includes(role)) { res.status(400).json({ error: 'Papel inválido' }); return; }
  db.prepare('UPDATE users SET role=? WHERE id=?').run(role, req.user.id);
  notify('user.role_changed', { user: req.user.email, role });
  res.json({ ok: true, role });
});

r.get('/bugs/all', (req, res) => {
  const rows = db.prepare('SELECT b.*, p.name AS project_name FROM bugs b JOIN projects p ON b.project_id=p.id WHERE p.user_id=? ORDER BY b.updated_at DESC').all(req.user.id);
  for (const row of rows) row.labels = db.prepare('SELECT l.name FROM labels l JOIN bug_labels bl ON bl.label_id=l.id WHERE bl.bug_id=?').all(row.id).map(x => x.name);
  res.json(rows);
});

r.get('/search', (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q || q.length > 200) { res.status(400).json({ error: 'Termo de busca inválido' }); return; }
  try { const rows = db.prepare(`SELECT b.id, b.title, b.description, b.severity, b.status, b.due_date, b.project_id, p.name AS project_name
    FROM bugs b JOIN projects p ON b.project_id=p.id WHERE p.user_id=? AND (
      b.title LIKE ? OR b.description LIKE ? OR b.environment_os LIKE ? OR b.environment_browser LIKE ? OR
      EXISTS (SELECT 1 FROM bug_comments c WHERE c.bug_id=b.id AND c.text LIKE ?))
    ORDER BY b.updated_at DESC LIMIT 50`).all(req.user.id, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  res.json(rows); } catch (e) { res.status(500).json({ error: 'Busca falhou', detail: e.message }); }
});

r.get('/projects/:id/views', (req, res) => {
  if (!ownProject(Number(req.params.id), req.user.id)) { res.status(404).json({ error: 'Projeto não encontrado' }); return; }
  const rows = db.prepare('SELECT id, name, filters_json FROM saved_views WHERE project_id=? AND user_id=? ORDER BY created_at DESC').all(Number(req.params.id), req.user.id);
  res.json(rows.map(x => ({ id: x.id, name: x.name, filters: JSON.parse(x.filters_json || '{}') })));
});
r.post('/projects/:id/views', writeGuard, (req, res) => {
  const pid = Number(req.params.id);
  if (!ownProject(pid, req.user.id)) { res.status(404).json({ error: 'Projeto não encontrado' }); return; }
  const name = String((req.body || {}).name || '').trim().slice(0, 60);
  if (!name) { res.status(400).json({ error: 'Nome da view é obrigatório' }); return; }
  const ins = db.prepare('INSERT INTO saved_views(user_id,project_id,name,filters_json) VALUES(?,?,?,?)')
    .run(req.user.id, pid, name, JSON.stringify((req.body || {}).filters || {}));
  res.status(201).json({ id: Number(ins.lastInsertRowid), name });
});
r.delete('/projects/:id/views/:vid', writeGuard, (req, res) => {
  const d = db.prepare('DELETE FROM saved_views WHERE id=? AND project_id=? AND user_id=?').run(Number(req.params.vid), Number(req.params.id), req.user.id);
  res.json({ ok: d.changes > 0 });
});

r.post('/projects/:id/import', writeGuard, (req, res) => {
  const pid = Number(req.params.id);
  if (!ownProject(pid, req.user.id)) { res.status(404).json({ error: 'Projeto não encontrado' }); return; }
  const items = (req.body || {}).items;
  if (!Array.isArray(items) || !items.length) { res.status(400).json({ error: 'Envie um array de itens em "items"' }); return; }
  let created = 0; const skipped = [];
  for (const it of items.slice(0, 500)) {
    const id = createBug(pid, req.user.id, it);
    if (id) created++; else skipped.push({ title: String(it.title || ''), reason: 'título ausente/inválido' });
  }
  notify('projects.imported', { project_id: pid, created });
  res.json({ created, skipped });
});

r.get('/bugs/:id/relations', (req, res) => {
  const src = db.prepare('SELECT b.id FROM bugs b JOIN projects p ON b.project_id=p.id WHERE b.id=? AND p.user_id=?').get(Number(req.params.id), req.user.id);
  if (!src) { res.status(404).json({ error: 'Bug não encontrado' }); return; }
  const rows = db.prepare('SELECT br.*, t.title AS target_title, t.status AS target_status FROM bug_relations br JOIN bugs t ON t.id=br.target_bug_id WHERE br.bug_id=?').all(Number(req.params.id));
  res.json(rows.map(x => ({ id: x.id, kind: x.kind, target_bug_id: x.target_bug_id, target_title: x.target_title, target_status: x.target_status })));
});
r.post('/bugs/:id/relations', writeGuard, (req, res) => {
  const src = db.prepare('SELECT b.id FROM bugs b JOIN projects p ON b.project_id=p.id WHERE b.id=? AND p.user_id=?').get(Number(req.params.id), req.user.id);
  if (!src) { res.status(404).json({ error: 'Bug não encontrado' }); return; }
  const kind = String((req.body || {}).kind || '');
  const targetId = Number((req.body || {}).target_bug_id ?? (req.body || {}).target_id);
  if (!RELATION_KINDS.includes(kind)) { res.status(400).json({ error: 'Tipo de relação inválido' }); return; }
  if (!Number.isInteger(targetId) || targetId <= 0) { res.status(400).json({ error: 'target_bug_id inválido' }); return; }
  const tgt = db.prepare('SELECT b.id FROM bugs b JOIN projects p ON b.project_id=p.id WHERE b.id=? AND p.user_id=?').get(targetId, req.user.id);
  if (!tgt) { res.status(404).json({ error: 'Bug alvo não encontrado' }); return; }
  if (targetId === src.id) { res.status(400).json({ error: 'Um bug não pode se referir a si mesmo' }); return; }
  try { db.prepare('INSERT INTO bug_relations(bug_id,target_bug_id,kind) VALUES(?,?,?)').run(src.id, targetId, kind); } catch {
    res.status(409).json({ error: 'Relação já existe' }); return;
  }
  notify('bug.relation_added', { bug_id: src.id, target_bug_id: targetId, kind });
  const row = db.prepare('SELECT br.*, t.title AS target_title FROM bug_relations br JOIN bugs t ON t.id=br.target_bug_id WHERE br.bug_id=? AND br.target_bug_id=? AND br.kind=?').get(src.id, targetId, kind);
  res.status(201).json(row);
});
r.delete('/bugs/:id/relations/:rid', writeGuard, (req, res) => {
  const d = db.prepare('DELETE FROM bug_relations WHERE id=? AND bug_id=?').run(Number(req.params.rid), Number(req.params.id));
  res.json({ ok: d.changes > 0 });
});

// ── Sprints (ciclo planejado → ativo → fechado; um sprint ativo por projeto) ──
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SPRINT_COLS = 'id, project_id, name, status, start_date, end_date';

r.get('/projects/:id/sprints', (req, res) => {
  if (!ownProject(Number(req.params.id), req.user.id)) { res.status(404).json({ error: 'Projeto não encontrado' }); return; }
  const rows = db.prepare(`SELECT ${SPRINT_COLS} FROM sprints WHERE project_id=? ORDER BY CASE WHEN status='ativo' THEN 1 ELSE 0 END DESC, created_at ASC`).all(Number(req.params.id));
  res.json(rows);
});

r.post('/projects/:id/sprints', writeGuard, (req, res) => {
  const pid = Number(req.params.id);
  if (!ownProject(pid, req.user.id)) { res.status(404).json({ error: 'Projeto não encontrado' }); return; }
  const name = String((req.body || {}).name || '').trim().slice(0, 60);
  if (!name) { res.status(400).json({ error: 'Informe o nome do sprint' }); return; }
  const start = String((req.body || {}).start_date || '');
  const end = String((req.body || {}).end_date || '');
  if ((start && !DATE_RE.test(start)) || (end && !DATE_RE.test(end))) { res.status(400).json({ error: 'Datas no formato AAAA-MM-DD' }); return; }
  if (start && end && end < start) { res.status(400).json({ error: 'Sprint deve terminar depois de começar' }); return; }
  const ins = db.prepare('INSERT INTO sprints(project_id,name,start_date,end_date) VALUES(?,?,?,?)').run(pid, name, start, end);
  notify('sprint.created', { sprint_id: Number(ins.lastInsertRowid), project_id: pid, name });
  res.status(201).json(db.prepare(`SELECT ${SPRINT_COLS} FROM sprints WHERE id=?`).get(Number(ins.lastInsertRowid)));
});

r.patch('/sprints/:id', writeGuard, (req, res) => {
  const sid = Number(req.params.id);
  const s = db.prepare('SELECT * FROM sprints WHERE id=?').get(sid);
  if (!s || !ownProject(s.project_id, req.user.id)) { res.status(404).json({ error: 'Sprint não encontrado' }); return; }
  const b = req.body || {};
  let name = s.name, start = s.start_date, end = s.end_date, status = s.status;
  if (typeof b.name === 'string' && b.name.trim()) name = b.name.trim().slice(0, 60);
  // data malformada => 400 (espelhando o POST); string vazia é no-op, não apaga a data
  if (typeof b.start_date === 'string' && b.start_date.trim()) {
    if (!DATE_RE.test(b.start_date.trim())) { res.status(400).json({ error: 'Datas no formato AAAA-MM-DD' }); return; }
    start = b.start_date.trim();
  }
  if (typeof b.end_date === 'string' && b.end_date.trim()) {
    if (!DATE_RE.test(b.end_date.trim())) { res.status(400).json({ error: 'Datas no formato AAAA-MM-DD' }); return; }
    end = b.end_date.trim();
  }
  if (start && end && end < start) { res.status(400).json({ error: 'Sprint deve terminar depois de começar' }); return; }
  if (b.status === 'ativo' && status !== 'ativo') {
    if (status !== 'planejado') { res.status(400).json({ error: 'Só é possível ativar um sprint planejado' }); return; }
    const other = db.prepare("SELECT id FROM sprints WHERE project_id=? AND status='ativo' AND id<>?").get(s.project_id, sid);
    if (other) { res.status(409).json({ error: 'Já existe um sprint ativo neste projeto' }); return; }
    status = 'ativo';
  } else if (b.status === 'fechado' && status !== 'fechado') {
    status = 'fechado';
  }
  db.prepare('UPDATE sprints SET name=?, start_date=?, end_date=?, status=? WHERE id=?').run(name, start, end, status, sid);
  res.json(db.prepare(`SELECT ${SPRINT_COLS} FROM sprints WHERE id=?`).get(sid));
});

r.delete('/sprints/:id', writeGuard, (req, res) => {
  const sid = Number(req.params.id);
  const s = db.prepare('SELECT * FROM sprints WHERE id=?').get(sid);
  if (!s || !ownProject(s.project_id, req.user.id)) { res.status(404).json({ error: 'Sprint não encontrado' }); return; }
  // ejetar os bugs para o backlog (backlog = sprint_id IS NULL) antes de apagar a linha
  db.prepare('UPDATE bugs SET sprint_id=NULL WHERE sprint_id=?').run(sid);
  db.prepare('DELETE FROM sprints WHERE id=?').run(sid);
  notify('sprint.deleted', { sprint_id: sid, project_id: s.project_id });
  res.json({ ok: true });
});

// ── Burndown retroativo (ideal em linha reta vs. curva real via histórico de status) ──
r.get('/sprints/:id/burndown', (req, res) => {
  const sid = Number(req.params.id);
  const s = db.prepare('SELECT * FROM sprints WHERE id=?').get(sid);
  if (!s || !ownProject(s.project_id, req.user.id)) { res.status(404).json({ error: 'Sprint não encontrado' }); return; }

  // total = soma das estimativas atuais de TODOS os bugs do sprint (limitação aceita no spec)
  const bugs = db.prepare('SELECT id, points FROM bugs WHERE sprint_id=?').all(sid);
  const total = bugs.reduce((n, b) => n + (Number(b.points) || 0), 0);

  // dias: start_date até min(end_date, hoje); sem datas => um dia só; end < start => um dia só
  const iso = (dt) => String(dt).slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);
  const start = DATE_RE.test(String(s.start_date || '')) ? s.start_date : today;
  let end = DATE_RE.test(String(s.end_date || '')) ? s.end_date : today;
  if (end > today) end = today; // horizonte nunca passa de hoje

  const days = [];
  {
    let d = new Date(start + 'T00:00:00Z');
    const last = new Date(end + 'T00:00:00Z');
    while (d <= last && days.length < 400) { days.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
    if (!days.length) days.push(start); // end < start
  }

  // data de fechamento por bug: última transição status->closed no histórico;
  // fallback updated_at quando não há linha mas o bug já está fechado.
  const rows = db.prepare(`
    SELECT b.id, b.status, b.points, b.updated_at AS bug_updated, MAX(h.created_at) AS closed_at
    FROM bugs b LEFT JOIN bug_history h
      ON h.bug_id = b.id AND h.field='status' AND h.new_value='closed'
    WHERE b.sprint_id=? GROUP BY b.id
  `).all(sid);

  const closedByDay = {};
  let run = 0; // fechados antes do primeiro dia já contam como concluídos
  for (const b of rows) {
    if (b.status !== 'closed') continue; // bug reaberto não conta como concluído, mesmo com histórico de fechamento
    let ca = b.closed_at ? iso(b.closed_at) : null;
    if (!ca) ca = iso(b.bug_updated);
    const pts = Number(b.points) || 0;
    if (ca) {
      if (ca < days[0]) run += pts;
      else closedByDay[ca] = (closedByDay[ca] || 0) + pts;
    }
  }

  const ideal = days.map((date, i) => ({ date, remaining: Math.max(0, Math.round(total * (1 - i / Math.max(1, days.length - 1)))) }));
  const actual = [];
  for (const date of days) { run += closedByDay[date] || 0; actual.push({ date, remaining: Math.max(0, total - run) }); }

  res.json({ total, ideal, actual });
});

// ── Tasks (checklist por bug; board estilo Trello) ──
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
  const title = String((req.body || {}).title || '').trim();
  if (!title || title.length > 200) { res.status(400).json({ error: 'title é obrigatório (máx. 200)' }); return; }
  const pos = db.prepare('SELECT COALESCE(MAX(position)+1, 0) AS p FROM tasks WHERE bug_id=?').get(Number(req.params.id)).p;
  const ins = db.prepare('INSERT INTO tasks(bug_id,title,position) VALUES(?,?,?)').run(Number(req.params.id), title, pos);
  res.status(201).json(db.prepare('SELECT * FROM tasks WHERE id=?').get(Number(ins.lastInsertRowid)));
});

r.patch('/tasks/:id', writeGuard, (req, res) => {
  const tid = Number(req.params.id);
  if (!ownTask(tid, req.user.id)) { res.status(404).json({ error: 'Task não encontrada' }); return; }
  const b = req.body || {};
  if (!('title' in b) && !('done' in b)) { res.status(400).json({ error: 'Informe title ou done' }); return; }
  // valida tudo antes de gravar (um 400 nunca deixa escrita parcial)
  let doneVal = null;
  if ('done' in b) {
    const d = b.done;
    if (typeof d === 'boolean' || (Number.isInteger(d) && (d === 0 || d === 1))) doneVal = d ? 1 : 0;
    else { res.status(400).json({ error: 'done deve ser boolean ou 0/1' }); return; }
  }
  let titleVal = null;
  if ('title' in b) {
    if (typeof b.title !== 'string') { res.status(400).json({ error: 'title inválido' }); return; }
    const t = b.title.trim();
    if (t.length > 200) { res.status(400).json({ error: 'title inválido' }); return; }
    if (t) titleVal = t; // só espaços = no-op (convenção do PATCH /sprints/:id)
  }
  if (doneVal !== null) db.prepare("UPDATE tasks SET done=?, updated_at=datetime('now') WHERE id=?").run(doneVal, tid);
  if (titleVal) db.prepare("UPDATE tasks SET title=?, updated_at=datetime('now') WHERE id=?").run(titleVal, tid);
  res.json(db.prepare('SELECT * FROM tasks WHERE id=?').get(tid));
});

r.delete('/tasks/:id', writeGuard, (req, res) => {
  const tid = Number(req.params.id);
  if (!ownTask(tid, req.user.id)) { res.status(404).json({ error: 'Task não encontrada' }); return; }
  db.prepare('DELETE FROM tasks WHERE id=?').run(tid);
  res.status(204).end();
});

// Webhook de entrada (CI abre o bug sozinho) — sem sessão; token via header x-bugtrack-token ou ?token=
const ci = express.Router();
ci.post('/webhooks/ci', (req, res) => {
  if (!process.env.WEBHOOK_TOKEN) { res.status(503).json({ error: 'Webhook não configurado no servidor' }); return; }
  const got = req.headers['x-bugtrack-token'] || String(req.query.token || '');
  if (got !== process.env.WEBHOOK_TOKEN) { res.status(401).json({ error: 'Token inválido' }); return; }
  const body = req.body || {};
  const title = String(body.title || '').trim().slice(0, 200);
  if (!title) { res.status(400).json({ error: 'title é obrigatório' }); return; }
  const owner = db.prepare("SELECT id FROM users WHERE role='admin' ORDER BY id LIMIT 1").get();
  if (!owner) { res.status(509).json({ error: 'Nenhum usuário no banco para criar o bug' }); return; }
  let pid = Number.isInteger(body.project_id) ? body.project_id : null;
  if (!pid && typeof body.project === 'string' && body.project.trim()) {
    const p = db.prepare('SELECT id FROM projects WHERE lower(name)=lower(?)').get(String(body.project).trim());
    pid = p ? Number(p.id) : null;
  }
  if (!pid || !ownProject(pid, owner.id)) { res.status(404).json({ error: 'Projeto não encontrado' }); return; }
  const desc = [String(body.description || '').trim(), body.url ? `[run CI] ${String(body.url).slice(0, 500)}` : null].filter(Boolean).join('\n\n') + '\n\n[criado automaticamente via CI]';
  const id = createBug(pid, owner.id, { title, description: desc, severity: body.severity || 'medium', status: 'open' });
  notify('bug.created', { bug_id: id, title, source: 'ci' });
  res.status(201).json({ id });
});

export function installRoleGuard(app) {
  app.use('/api', roleGuard);
}

export default function installFeatures(app) {
  app.use('/api', ci); // webhook CI sem sessao — precisa vir antes de r (que exige token)
  app.use('/api', r);
}
