import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import multer from 'multer';
import db from './db.js';
import installFeatures, { installRoleGuard } from './features.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
// Troque por um segredo forte (variavel de ambiente) antes de publicar.
const JWT_SECRET = process.env.JWT_SECRET || 'troque-este-segredo-jwt-em-producao';

// Seed opcional via env (útil no Docker): cria o usuário inicial se o banco estiver vazio.
if (process.env.SEED_EMAIL && process.env.SEED_PASSWORD) {
  if (!db.prepare('SELECT id FROM users LIMIT 1').get()) {
    db.prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)').run(
      process.env.SEED_NAME || 'Administrador',
      String(process.env.SEED_EMAIL).toLowerCase(),
      bcrypt.hashSync(process.env.SEED_PASSWORD, 12)
    );
    console.log(`Usuário inicial criado: ${process.env.SEED_EMAIL}`);
  }
}

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));

// Guarda de papel: visitantes so leem; admin se recupera sozinho no proximo acesso com token
installRoleGuard(app);


// Healthcheck simples — usado pelo Docker e pela suíte de testes (npm test)
app.get('/api/health', (req, res) => res.json({ ok: true }));

// ---------- uploads de screenshots (multer) ----------
const UPLOADS_DIR = path.join(__dirname, '..', 'uploads');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOADS_DIR),
    filename: (req, file, cb) => {
      const bugId = Number(req.params.id);
      const ext = path.extname(file.originalname).toLowerCase();
      const safeExt = ['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext) ? ext : '.png';
      cb(null, `${bugId}_${Date.now()}-${Math.random().toString(36).slice(2, 8)}${safeExt}`);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB por imagem
  fileFilter: (req, file, cb) => {
    if (/^image\/(png|jpeg|jpg|webp|gif)/.test(file.mimetype)) return cb(null, true);
    cb(new Error('Apenas imagens PNG, JPG, WEBP ou GIF'));
  },
});

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SEVERITIES = ['low', 'medium', 'high', 'critical'];
const STATUSES = ['open', 'in_progress', 'resolved', 'closed'];

function signToken(user) {
  return jwt.sign({ id: user.id, name: user.name }, JWT_SECRET, { expiresIn: '12h' });
}

// middleware de autenticacao (JWT)
function auth(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Nao autenticado' });
  }
  let payload;
  try {
    payload = jwt.verify(header.slice(7), JWT_SECRET);
  } catch {
    return res.status(401).json({ error: 'Sessao invalida ou expirada' });
  }

  // O token só vale se o usuário ainda existir no banco — contas excluídas ou
  // bancos recriados revogam sessões antigas (evita inserts com user_id fantasma).
  const row = db.prepare('SELECT id, name, email, role FROM users WHERE id = ?').get(Number(payload.id));
  if (!row) return res.status(401).json({ error: 'Sessao invalida' });

  req.user = row;
  next();
}

// ---------- auth ----------
app.post('/api/auth/register', (req, res) => {
  const { name = '', email = '', password = '' } = req.body || {};
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'E-mail invalido' });
  if (!password || password.length < 8) {
    return res.status(400).json({ error: 'A senha precisa ter pelo menos 8 caracteres' });
  }
  const hash = bcrypt.hashSync(password, 12); // custo 12 + salt aleatorio por usuario
  let id;
  try {
    id = Number(db.prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)')
      .run(name || 'Usuario', email.toLowerCase(), hash).lastInsertRowid);
  } catch {
    return res.status(409).json({ error: 'E-mail ja cadastrado' });
  }
  const user = db.prepare('SELECT id, name, email, role FROM users WHERE id = ?').get(id);
  res.status(201).json({ token: signToken(user), user });
});

app.post('/api/auth/login', (req, res) => {
  const { email = '', password = '' } = req.body || {};
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(String(email).toLowerCase());
  // bcrypt.compare em tempo constante — nao vaza se o e-mail nao existir
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: 'Email ou senha incorretos' });
  }
  delete user.password_hash; // nunca devolve o hash
  return res.json({ token: signToken(user), user });
});

app.get('/api/auth/me', auth, (req, res) => {
  const user = db.prepare('SELECT id, name, email, role FROM users WHERE id = ?').get(req.user.id);
  res.json(user);
});

// ---------- projetos ----------
app.get('/api/projects', auth, (req, res) => {
  const rows = db.prepare(`
    SELECT p.id, p.name, p.description, p.color, COUNT(b.id) AS bug_count
    FROM projects p LEFT JOIN bugs b ON b.project_id = p.id
    WHERE p.user_id = ? GROUP BY p.id ORDER BY p.created_at DESC
  `).all(req.user.id);
  res.json(rows);
});

app.post('/api/projects', auth, (req, res) => {
  const { name, description = '', color = '#6366f1' } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: 'Informe o nome do projeto' });
  const id = Number(db.prepare('INSERT INTO projects (user_id, name, description, color) VALUES (?, ?, ?, ?)')
    .run(req.user.id, String(name).trim(), description, color).lastInsertRowid);
  res.status(201).json(db.prepare('SELECT * FROM projects WHERE id = ?').get(id));
});

function ownProject(res, projectId, userId) {
  const p = db.prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?').get(projectId, userId);
  if (!p) { res.status(404).json({ error: 'Projeto nao encontrado' }); return null; }
  return p;
}

app.patch('/api/projects/:id', auth, (req, res) => {
  const id = Number(req.params.id);
  if (!ownProject(res, id, req.user.id)) return null;
  const { name, description, color } = req.body || {};
  db.prepare('UPDATE projects SET name = ?, description = ?, color = ? WHERE id = ?')
    .run(name ?? '', description ?? '', color ?? '#6366f1', id);
  res.json(db.prepare('SELECT * FROM projects WHERE id = ?').get(id));
});

app.delete('/api/projects/:id', auth, (req, res) => {
  const id = Number(req.params.id);
  if (!ownProject(res, id, req.user.id)) return null;
  db.prepare('DELETE FROM projects WHERE id = ?').run(id); // bugs cascateiam via FK
  res.status(204).end();
});

// ---------- bugs ----------
// Normaliza a lista de labels do corpo (null = campo não enviado; máx. 12, cada uma <= 40 chars)
function parseLabels(raw) {
  if (!Array.isArray(raw)) return null;
  const out = [];
  for (const l of raw) {
    const name = String(l ?? '').trim().toLowerCase().slice(0, 40);
    if (name && !out.includes(name)) out.push(name);
  }
  return out.slice(0, 12);
}

// Substitui o conjunto de labels do bug e devolve os nomes anteriores (p/ histórico)
function setBugLabels(bugId, names) {
  const oldNames = db.prepare('SELECT json_group_array(l.name) AS names FROM bug_labels bl JOIN labels l ON l.id = bl.label_id WHERE bl.bug_id = ?').get(bugId)?.names ?? '[]';
  db.prepare('DELETE FROM bug_labels WHERE bug_id = ?').run(bugId);
  const insLabel = db.prepare('INSERT INTO labels (name) VALUES (?)');
  const selLabel = db.prepare('SELECT id FROM labels WHERE name = ?');
  const link = db.prepare('INSERT OR IGNORE INTO bug_labels (bug_id, label_id) VALUES (?, ?)');
  for (const name of names) {
    let row = selLabel.get(name);
    if (!row) { insLabel.run(name); row = selLabel.get(name); }
    link.run(bugId, row.id);
  }
  return oldNames;
}

// Nomes das labels de um bug (para incluir nas respostas POST/PATCH)
function labelsOf(bugId) {
  const row = db.prepare('SELECT json_group_array(l.name) AS names FROM bug_labels bl JOIN labels l ON l.id = bl.label_id WHERE bl.bug_id = ?').get(bugId);
  return JSON.parse(row?.names ?? '[]');
}

app.get('/api/projects/:id/bugs', auth, (req, res) => {
  const projectId = Number(req.params.id);
  if (!ownProject(res, projectId, req.user.id)) return null;

  const { status, severity, q, assignee, labels, sprint } = req.query;
  const where = ['project_id = ?'];
  const params = [projectId];
  if (status && STATUSES.includes(status)) { where.push('status = ?'); params.push(status); }
  if (severity && SEVERITIES.includes(severity)) { where.push('severity = ?'); params.push(severity); }
  if (q) { where.push('(title LIKE ? OR description LIKE ?)'); params.push(`%${q}%`, `%${q}%`); }
  if (assignee) { where.push("LOWER(assignee) LIKE LOWER(?)"); params.push(`%${String(assignee).trim()}%`); }
  // atribuição Scrum: backlog = sem sprint; número = igual ao sprint pedido
  if (sprint === 'backlog') { where.push('sprint_id IS NULL'); }
  else if (/^\d+$/.test(String(sprint))) { where.push('sprint_id = ?'); params.push(Number(sprint)); }

  const sql = `
    SELECT b.*, b.updated_at AS bug_updated,
      (SELECT COUNT(*) FROM bug_comments c WHERE c.bug_id = b.id) AS comment_count,
      (SELECT COUNT(*) FROM bug_files f WHERE f.bug_id = b.id) AS file_count,
      (SELECT COUNT(*) FROM tasks t WHERE t.bug_id = b.id) AS task_count,
      (SELECT COUNT(*) FROM tasks t WHERE t.bug_id = b.id AND t.done = 1) AS tasks_done,
      (SELECT json_group_array(l.name)
         FROM bug_labels bl JOIN labels l ON l.id = bl.label_id
         WHERE bl.bug_id = b.id) AS labels_json
    FROM bugs b WHERE ${where.join(' AND ')} ORDER BY b.updated_at DESC
  `;
  let rows = db.prepare(sql).all(...params);

  // filtro por labels (separadas por vírgula): só bugs que têm pelo menos uma delas
  if (labels) {
    const wanted = String(labels).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean).slice(0, 12);
    if (wanted.length) {
      rows = rows.filter((b) => JSON.parse(b.labels_json ?? '[]').some((name) => wanted.includes(name)));
    }
  }

  res.json(rows.map(({ labels_json, ...b }) => ({ ...b, labels: JSON.parse(labels_json ?? '[]') })));
});

app.get('/api/projects/:id/labels', auth, (req, res) => {
  const projectId = Number(req.params.id);
  if (!ownProject(res, projectId, req.user.id)) return null;
  // labels já usadas no projeto + quantos bugs carregam cada uma (toolbar de filtro)
  const rows = db.prepare(`
    SELECT l.name, COUNT(bl.bug_id) AS count FROM labels l
    JOIN bug_labels bl ON bl.label_id = l.id
    JOIN bugs b ON b.id = bl.bug_id AND b.project_id = ?
    GROUP BY l.name ORDER BY l.name
  `).all(projectId);
  res.json(rows);
});

app.post('/api/projects/:id/bugs', auth, (req, res) => {
  const projectId = Number(req.params.id);
  if (!ownProject(res, projectId, req.user.id)) return null;
  const { title, description = '', severity = 'medium', status = 'open', assignee = '', labels, points } = req.body || {};
  if (!title || !String(title).trim()) return res.status(400).json({ error: 'Informe o titulo do bug' });
  if (!SEVERITIES.includes(severity)) return res.status(400).json({ error: 'Severidade invalida' });
  if (!STATUSES.includes(status)) return res.status(400).json({ error: 'Status invalido' });
  let pts = 0;
  if (points !== undefined && points !== null) {
    const p = Number(points);
    if (!Number.isInteger(p) || p < 0 || p > 999) return res.status(400).json({ error: 'Pontos deve ser inteiro entre 0 e 999' });
    pts = p;
  }
  let sid = null;
  if (req.body.sprint_id !== undefined && req.body.sprint_id !== null) {
    const n = Number(req.body.sprint_id);
    if (!Number.isInteger(n) || n < 1 || !db.prepare('SELECT id FROM sprints WHERE id = ? AND project_id = ?').get(n, projectId)) {
      return res.status(400).json({ error: 'Sprint nao encontrado no projeto' });
    }
    sid = n;
  }
  const id = Number(db.prepare('INSERT INTO bugs (project_id, title, description, severity, status, assignee, points, sprint_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(projectId, String(title).trim(), description, severity, status, String(assignee).trim(), pts, sid).lastInsertRowid);
  const parsedLabels = parseLabels(labels);
  if (parsedLabels) setBugLabels(id, parsedLabels);
  res.status(201).json({ ...db.prepare('SELECT * FROM bugs WHERE id = ?').get(id), labels: labelsOf(id) });
});

function ownBug(res, bugId, userId) {
  return db.prepare(`
    SELECT b.* FROM bugs b JOIN projects p ON p.id = b.project_id
    WHERE b.id = ? AND p.user_id = ?
  `).get(bugId, userId);
}

app.patch('/api/bugs/:id', auth, (req, res) => {
  const id = Number(req.params.id);
  const before = db.prepare('SELECT b.* FROM bugs b JOIN projects p ON p.id = b.project_id WHERE b.id = ? AND p.user_id = ?')
    .get(id, req.user.id);
  if (!before) return res.status(404).json({ error: 'Bug nao encontrado' });
  const { title, description, severity, status, assignee, labels, points, sprint_id } = req.body || {};
  if (severity && !SEVERITIES.includes(severity)) return res.status(400).json({ error: 'Severidade invalida' });
  if (status && !STATUSES.includes(status)) return res.status(400).json({ error: 'Status invalido' });

  // pontos: inteiro 0–999 quando enviado; sprint_id: null (ejetar) ou id existente no projeto
  let ptsVal;
  if (points !== undefined && points !== null) {
    const p = Number(points);
    if (!Number.isInteger(p) || p < 0 || p > 999) return res.status(400).json({ error: 'Pontos deve ser inteiro entre 0 e 999' });
    ptsVal = p;
  }
  let sidVal;
  if (sprint_id !== undefined) {
    if (sprint_id === null) { sidVal = null; }
    else {
      const n = Number(sprint_id);
      if (!Number.isInteger(n) || n < 1 || !db.prepare('SELECT id FROM sprints WHERE id = ? AND project_id = ?').get(n, before.project_id)) {
        return res.status(400).json({ error: 'Sprint nao encontrado no projeto' });
      }
      sidVal = n;
    }
  }

  const sets = ['title = COALESCE(?, title)', 'description = COALESCE(?, description)', 'severity = COALESCE(?, severity)',
                'status = COALESCE(?, status)', 'assignee = COALESCE(?, assignee)'];
  const vals = [title ?? null, description ?? null, severity ?? null, status ?? null, assignee ?? null];
  if (ptsVal !== undefined) { sets.push('points = ?'); vals.push(ptsVal); }
  if (sidVal !== undefined) { sets.push('sprint_id = ?'); vals.push(sidVal); }
  db.prepare(`UPDATE bugs SET ${sets.join(', ')}, updated_at = datetime('now') WHERE id = ?`).run(...vals, id);

  const parsedLabels = parseLabels(labels);
  if (parsedLabels) {
    const oldLabelNames = setBugLabels(id, parsedLabels);
    db.prepare('INSERT INTO bug_history (bug_id, user_id, field, old_value, new_value) VALUES (?, ?, ?, ?, ?)')
      .run(id, req.user.id, 'labels', oldLabelNames, JSON.stringify(parsedLabels));
  }

  // registra no historico cada campo que mudou de fato
  const insHist = db.prepare('INSERT INTO bug_history (bug_id, user_id, field, old_value, new_value) VALUES (?, ?, ?, ?, ?)');
  for (const [field, nv] of Object.entries({ title, description, severity, status, assignee, points: ptsVal })) {
    if (nv != null && String(nv) !== String(before[field])) {
      insHist.run(id, req.user.id, field, String(before[field]), String(nv));
    }
  }

  res.json({ ...db.prepare('SELECT * FROM bugs WHERE id = ?').get(id), labels: labelsOf(id) });
});

app.delete('/api/bugs/:id', auth, (req, res) => {
  const id = Number(req.params.id);
  if (!ownBug(res, id, req.user.id)) return res.status(404).json({ error: 'Bug nao encontrado' });
  db.prepare('DELETE FROM bugs WHERE id = ?').run(id); // comentarios/historico/arquivos cascateiam
  res.status(204).end();
});

// ---------- comentarios ----------
app.get('/api/bugs/:id/comments', auth, (req, res) => {
  const bug = ownBug(res, Number(req.params.id), req.user.id);
  if (!bug) return null;
  res.json(db.prepare(`
    SELECT c.id, c.text, c.created_at, u.name AS user_name
    FROM bug_comments c JOIN users u ON u.id = c.user_id
    WHERE c.bug_id = ? ORDER BY c.created_at ASC
  `).all(bug.id));
});

app.post('/api/bugs/:id/comments', auth, (req, res) => {
  const bug = ownBug(res, Number(req.params.id), req.user.id);
  if (!bug) return null;
  const text = String((req.body || {}).text || '').trim();
  if (!text) return res.status(400).json({ error: 'Comentario vazio' });
  const id = Number(db.prepare('INSERT INTO bug_comments (bug_id, user_id, text) VALUES (?, ?, ?)')
    .run(bug.id, req.user.id, text).lastInsertRowid);
  res.status(201).json({ id });
});

// ---------- historico ----------
app.get('/api/bugs/:id/history', auth, (req, res) => {
  const bug = ownBug(res, Number(req.params.id), req.user.id);
  if (!bug) return null;
  res.json(db.prepare(`
    SELECT h.field, h.old_value, h.new_value, h.created_at, u.name AS user_name
    FROM bug_history h JOIN users u ON u.id = h.user_id
    WHERE h.bug_id = ? ORDER BY h.created_at DESC LIMIT 100
  `).all(bug.id));
});

// ---------- arquivos / screenshots ----------
function getOwnBug(bugId, userId) {
  return db.prepare('SELECT b.* FROM bugs b JOIN projects p ON p.id = b.project_id WHERE b.id = ? AND p.user_id = ?')
    .get(bugId, userId);
}

app.get('/api/bugs/:id/files', auth, (req, res) => {
  const bug = ownBug(res, Number(req.params.id), req.user.id);
  if (!bug) return null;
  res.json(db.prepare('SELECT * FROM bug_files WHERE bug_id = ? ORDER BY created_at ASC').all(bug.id)
    .map((f) => ({ ...f, url: `/uploads/${f.file_name}` })));
});

// upload exige o bug existir antes de qualquer arquivo ser gravado
app.post('/api/bugs/:id/screenshots', auth, (req, res, next) => {
  if (!getOwnBug(Number(req.params.id), req.user.id)) return res.status(404).json({ error: 'Bug nao encontrado' });
  next();
}, upload.single('image'), (req, res) => {
  const bug = getOwnBug(Number(req.params.id), req.user.id);
  if (!bug) return res.status(404).json({ error: 'Bug nao encontrado' });
  const id = Number(db.prepare('INSERT INTO bug_files (bug_id, user_id, file_name, original_name, mime_type, size) VALUES (?, ?, ?, ?, ?, ?)')
    .run(bug.id, req.user.id, req.file.filename, req.file.originalname || '', req.file.mimetype, req.file.size).lastInsertRowid);
  const f = db.prepare('SELECT * FROM bug_files WHERE id = ?').get(id);
  res.status(201).json({ ...f, url: `/uploads/${f.file_name}` });
});

app.delete('/api/files/:id', auth, (req, res) => {
  const file = db.prepare('SELECT * FROM bug_files WHERE id = ? AND user_id = ?').get(Number(req.params.id), req.user.id);
  if (!file) return res.status(404).json({ error: 'Arquivo nao encontrado' });
  try { fs.unlinkSync(path.join(UPLOADS_DIR, file.file_name)); } catch {}
  db.prepare('DELETE FROM bug_files WHERE id = ?').run(file.id);
  res.status(204).end();
});

// servir uploads autenticados: header Bearer ou ?token= (para <img>)
function authOrToken(req, res, next) {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    try { req.user = jwt.verify(header.slice(7), JWT_SECRET); return next(); } catch {}
  }
  if (req.query.token) {
    try { req.user = jwt.verify(String(req.query.token), JWT_SECRET); return next(); } catch {}
  }
  res.status(401).json({ error: 'Nao autenticado' });
}
app.use('/uploads', authOrToken, express.static(UPLOADS_DIR));

// erros do multer / gerais -> resposta JSON limpa
app.use((err, req, res, next) => {
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: 'Imagem maior que 5MB' });
  if (err.message && !err.code) return res.status(400).json({ error: err.message });
  console.error(err);
  res.status(500).json({ error: 'Erro interno do servidor' });
});

// ---------- producao: serve o build do React (dist) ----------
const DIST = path.join(__dirname, '..', '..', 'client', 'dist');
// APIs extras (papeis, busca global, views, import, relacoes, webhook CI)
installFeatures(app);

if (fs.existsSync(DIST)) {
  app.use(express.static(DIST));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(DIST, 'index.html')); // SPA fallback
  });
}

app.listen(PORT, () => {
  console.log(`API rodando em http://localhost:${PORT}`);
});
