import { useEffect, useState } from 'react';
import api, { apiFormData, clearToken, getToken, imgSrc, setToken } from './api.js';

const STATUS = [
  { key: 'open', label: 'Aberto', color: '#f59e0b' },
  { key: 'in_progress', label: 'Em andamento', color: '#3b82f6' },
  { key: 'resolved', label: 'Resolvido', color: '#10b981' },
  { key: 'closed', label: 'Fechado', color: '#64748b' },
];
const SEV = [
  { key: 'low', label: 'Baixa', color: '#64748b' },
  { key: 'medium', label: 'Média', color: '#3b82f6' },
  { key: 'high', label: 'Alta', color: '#ea580c' },
  { key: 'critical', label: 'Crítica', color: '#dc2626' },
];
const PALETTE = ['#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#ec4899'];

const STATUS_LABEL = Object.fromEntries(STATUS.map((s) => [s.key, s.label]));
const SEV_COLOR = Object.fromEntries(SEV.map((s) => [s.key, s.color]));
const FIELD_LABEL = { title: 'Título', description: 'Descrição', severity: 'Severidade', status: 'Status', assignee: 'Responsável', labels: 'Labels' };

const truncate = (s, n) => (s && s.length > n ? s.slice(0, n) + '…' : s);

// ---------- Tela de login ----------
function Login({ onAuth }) {
  const [mode, setMode] = useState('login'); // login | register
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (mode === 'register') {
        const res = await api('/auth/register', { method: 'POST', body: { name, email, password } });
        setToken(res.token);
        onAuth(res.user);
      } else {
        const res = await api('/auth/login', { method: 'POST', body: { email, password } });
        setToken(res.token);
        onAuth(res.user);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-screen">
      <div className="login-card">
        <div className="login-head">
          <span className="logo-dot" />
          <h1>BugTrack</h1>
          <p>{mode === 'register' ? 'Crie sua conta para começar' : 'Entre para rastrear seus bugs'}</p>
        </div>

        <div className="tabs">
          <button type="button" className={mode === 'login' ? 'tab active' : 'tab'} onClick={() => { setMode('login'); setError(''); }}>Entrar</button>
          <button type="button" className={mode === 'register' ? 'tab active' : 'tab'} onClick={() => { setMode('register'); setError(''); }}>Criar conta</button>
        </div>

        <form onSubmit={submit}>
          {mode === 'register' && (
            <label>
              Nome
              <input value={name} onChange={(e) => setName(e.target.value)} required />
            </label>
          )}
          <label>
            E-mail
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
          </label>
          <label>
            Senha
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} required />
          </label>

          {error && <p className="error">{error}</p>}

          <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
            {busy ? '…' : mode === 'register' ? 'Criar conta' : 'Entrar'}
          </button>
        </form>
      </div>
    </div>
  );
}

function Modal({ title, onClose, children }) {
  return (
    <div className="modal-back" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

function NewProjectModal({ onClose, onSaved }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [color, setColor] = useState(PALETTE[0]);
  const [error, setError] = useState('');

  async function submit(e) {
    e.preventDefault();
    try {
      await api('/projects', { method: 'POST', body: { name, description, color } });
      onSaved();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <Modal title="Novo projeto" onClose={onClose}>
      <form onSubmit={submit}>
        <label>
          Nome
          <input value={name} onChange={(e) => setName(e.target.value)} autoFocus required />
        </label>
        <label>
          Descrição (opcional)
          <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <div className="field-label">Cor</div>
        <div className="swatches">
          {PALETTE.map((c) => (
            <button type="button" key={c} className={c === color ? 'swatch active' : 'swatch'} style={{ background: c }} onClick={() => setColor(c)} aria-label={c} />
          ))}
        </div>
        {error && <p className="error">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="btn btn-outline" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn btn-primary" disabled={!name.trim()}>Salvar</button>
        </div>
      </form>
    </Modal>
  );
}

// ---------- Formulário de bug (com comentários, histórico e capturas) ----------
function BugForm({ editing, onClose }) {
  const isEdit = !!editing;
  const [title, setTitle] = useState(editing ? editing.title : '');
  const [description, setDescription] = useState(editing ? (editing.description || '') : '');
  const [severity, setSeverity] = useState(editing ? (editing.severity || 'medium') : 'medium');
  const [status, setStatus] = useState(editing ? (editing.status || 'open') : 'open');
  const [assignee, setAssignee] = useState(editing ? (editing.assignee || '') : '');
  const [selectedLabels, setSelectedLabels] = useState(() => (editing?.labels ?? []).slice(0, 12));
  const [labelInput, setLabelInput] = useState('');

  const [comments, setComments] = useState([]);
  const [history, setHistory] = useState([]);
  const [files, setFiles] = useState([]);
  const [newComment, setNewComment] = useState('');
  const [light, setLight] = useState(null); // imagem em tela cheia

  useEffect(() => {
    if (isEdit) loadAll();
  }, [editing?.id]);

  async function loadAll() {
    try {
      const [c, h, f] = await Promise.all([
        api(`/bugs/${editing.id}/comments`),
        api(`/bugs/${editing.id}/history`),
        api(`/bugs/${editing.id}/files`),
      ]);
      setComments(c);
      setHistory(h);
      setFiles(f);
    } catch (err) {
      console.error(err);
    }
  }

  async function submit(e) {
    e.preventDefault();
    const body = { title, description, severity, status, assignee: assignee.trim(), labels: selectedLabels };
    try {
      if (isEdit) await api(`/bugs/${editing.id}`, { method: 'PATCH', body });
      else await api(`/projects/${editing.projectId}/bugs`, { method: 'POST', body });
      onClose();
    } catch (err) {
      alert('Erro ao salvar o bug: ' + err.message);
    }
  }

  async function addComment() {
    try {
      await api(`/bugs/${editing.id}/comments`, { method: 'POST', body: { text: newComment } });
      setNewComment('');
      loadAll();
    } catch (err) {
      alert(err.message);
    }
  }

  function upload(ev) {
    const input = ev.target;
    const file = input.files?.[0];
    if (!file) return;
    input.value = ''; // permite escolher o mesmo arquivo outra vez
    apiFormData(`/bugs/${editing.id}/screenshots`, (() => { const fd = new FormData(); fd.append('image', file); return fd; })())
      .then(loadAll)
      .catch((err) => alert(err.message));
  }

  function addLabel() {
    const name = labelInput.trim().toLowerCase().slice(0, 40);
    if (!name || selectedLabels.includes(name) || selectedLabels.length >= 12) return;
    setSelectedLabels((prev) => [...prev, name]);
    setLabelInput('');
  }

  function removeFile(id) {
    if (!window.confirm('Excluir esta imagem?')) return;
    api(`/files/${id}`, { method: 'DELETE' }).then(loadAll).catch(() => {});
  }

  return (
    <>
      <Modal title={isEdit ? 'Editar bug' : 'Novo bug'} onClose={onClose}>
        <form onSubmit={submit}>
          <label>
            Título *
            <input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus required />
          </label>
          <div className="row">
            <label>
              Severidade
              <select value={severity} onChange={(e) => setSeverity(e.target.value)}>
                {SEV.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
              </select>
            </label>
            <label>
              Status
              <select value={status} onChange={(e) => setStatus(e.target.value)}>
                {STATUS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
              </select>
            </label>
          </div>
          <label>
            Responsável (opcional)
            <input value={assignee} onChange={(e) => setAssignee(e.target.value)} placeholder="Quem vai cuidar deste bug" />
          </label>
          <div className="labels-field">
            <div className="chips">
              {selectedLabels.map((l) => (
                <span key={l} className="chip">
                  {l}
                  <button type="button" title="Remover label" onClick={() => setSelectedLabels((prev) => prev.filter((x) => x !== l))}>×</button>
                </span>
              ))}
            </div>
            <input
              value={labelInput}
              onChange={(e) => setLabelInput(e.target.value)}
              onKeyDown={(ev) => { if (ev.key === 'Enter') { ev.preventDefault(); addLabel(); } }}
              placeholder="Tags — Enter para adicionar (máx. 12 por bug)"
            />
          </div>
          <label>
            Descrição
            <textarea rows={4} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Passos para reproduzir, resultado esperado…" />
          </label>

          {isEdit ? (
            <div className="detail">
              <h3 className="section-title">💬 Comentários</h3>
              {comments.length === 0 ? (
                <p className="hint">Nada por aqui. Anote coisas como "só reprovo no Firefox" ou "fixado na v2.1".</p>
              ) : comments.map((c) => (
                <div key={c.id} className="comment">
                  <div className="comment-head"><strong>{c.user_name}</strong><span>{c.created_at}</span></div>
                  <p>{c.text}</p>
                </div>
              ))}
              <div className="add-comment">
                <textarea rows={2} placeholder="Escreva um comentário…" value={newComment} onChange={(e) => setNewComment(e.target.value)} />
                <button type="button" className="btn btn-outline" onClick={addComment} disabled={!newComment.trim()}>Comentar</button>
              </div>

              <h3 className="section-title">🕘 Histórico</h3>
              {history.length === 0 ? (
                <p className="hint">Sem alterações registradas ainda.</p>
              ) : history.map((h, i) => (
                <div key={i} className="history-item">
                  <strong>{h.user_name}</strong> alterou <em>{FIELD_LABEL[h.field] || h.field}</em>
                  {' '}de <em>{h.old_value || '—'}</em> para <em>{h.new_value || '—'}</em>
                  <span className="muted">{h.created_at}</span>
                </div>
              ))}

              <h3 className="section-title">📷 Capturas de tela</h3>
              {files.length === 0 ? (
                <p className="hint">Nenhuma imagem anexada.</p>
              ) : (
                <div className="shots">
                  {files.map((f) => (
                    <div key={f.id} className="shot-wrap">
                      <button type="button" className="shot" title={f.original_name || 'Clique para ampliar'} onClick={() => setLight(imgSrc(f.url))}>
                        <img src={imgSrc(f.url)} alt="" />
                      </button>
                      <button type="button" className="shot-x" title="Excluir imagem" onClick={() => removeFile(f.id)}>×</button>
                    </div>
                  ))}
                </div>
              )}

              <label className="btn btn-outline upload-btn">
                + Adicionar captura
                <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={upload} hidden />
              </label>
            </div>
          ) : (
            <p className="hint modal-note">Salve o bug primeiro para poder anexar comentários e capturas de tela.</p>
          )}

          <div className="modal-actions">
            <button type="button" className="btn btn-outline" onClick={onClose}>Cancelar</button>
            <button type="submit" className="btn btn-primary" disabled={!title.trim()}>Salvar</button>
          </div>
        </form>
      </Modal>

      {light && (
        <div className="lightbox" onClick={() => setLight(null)}>
          <img src={light} alt="" />
        </div>
      )}
    </>
  );
}

// ---------- Kanban ----------
function ProjectView({ project }) {
  const [bugs, setBugs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [severityFilter, setSeverityFilter] = useState('');
  const [assigneeFilter, setAssigneeFilter] = useState('');
  const [projectLabels, setProjectLabels] = useState([]);
  const [labelFilter, setLabelFilter] = useState('');
  const [editing, setEditing] = useState(null); // null | bug
  const [dragOver, setDragOver] = useState(null); // status da coluna sob o mouse durante o drag

  function load() {
    setLoading(true);
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (statusFilter) params.set('status', statusFilter);
    if (severityFilter) params.set('severity', severityFilter);
    if (assigneeFilter.trim()) params.set('assignee', assigneeFilter.trim());
    if (labelFilter) params.set('labels', labelFilter);
    api(`/projects/${project.id}/bugs?${params.toString()}`)
      .then(setBugs)
      .catch((err) => console.error(err))
      .finally(() => setLoading(false));
    // labels usadas no projeto (para o select de filtro)
    api(`/projects/${project.id}/labels`).then(setProjectLabels).catch(() => setProjectLabels([]));
  }

  useEffect(load, [project.id, q, statusFilter, severityFilter, assigneeFilter, labelFilter]);

  function onDrop(ev, newStatus) {
    ev.preventDefault();
    setDragOver(null);
    const id = Number(ev.dataTransfer.getData('text/plain'));
    const bug = bugs.find((b) => b.id === id);
    if (!bug || bug.status === newStatus) return;
    // movimento otimista: o card salta de coluna na hora; se der erro, recarrega
    setBugs((prev) => prev.map((b) => (b.id === id ? { ...b, status: newStatus } : b)));
    api(`/bugs/${bug.id}`, { method: 'PATCH', body: { status: newStatus } }).catch(() => load());
  }

  // Exporta a lista atual (com os filtros ativos) em CSV ou JSON, client-side.
  function exportBugs(fmt) {
    if (!bugs.length) return alert('Nada para exportar — a lista está vazia.');
    const rows = bugs.map((b) => ({
      id: b.id,
      titulo: b.title,
      descricao: (b.description || '').replace(/\r?\n/g, ' | '),
      severidade: SEV_LABEL_SAFE(b.severity),
      status: STATUS_LABEL[b.status] || b.status,
      responsavel: b.assignee || '',
      labels: (b.labels ?? []).join(', '),
      comentarios: b.comment_count ?? 0,
      capturas: b.file_count ?? 0,
      criado_em: b.created_at,
      atualizado_em: b.updated_at,
    }));

    let text;
    if (fmt === 'json') {
      text = JSON.stringify(rows, null, 2);
    } else {
      const cell = (v) => `"${String(v ?? '').replace(/"/g, '""').replace(/[\r\n]/g, ' | ')}"`;
      const header = ['ID', 'Título', 'Descrição', 'Severidade', 'Status', 'Responsável', 'Labels', 'Comentários', 'Capturas', 'Criado em', 'Atualizado em'].map(cell).join(',');
      const body = rows.map((r) => [r.id, r.titulo, r.descricao, r.severidade, r.status, r.responsavel, r.labels, r.comentarios, r.capturas, r.criado_em, r.atualizado_em].map(cell).join(','));
      text = '\ufeff' + [header, ...body].join('\n'); // BOM para o Excel abrir UTF-8 corretamente
    }

    const safeName = project.name.replace(/[^\w-_]+/g, '-').replace(/-+/g, '-').toLowerCase() || 'bugs';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: fmt === 'json' ? 'application/json' : 'text/csv;charset=utf-8' }));
    a.download = `bugs-${safeName}.${fmt}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(a.href);
  }

  return (
    <>
      <div className="p-head">
        <h1>{project.name}</h1>
        {project.description && <p className="p-desc">{project.description}</p>}
      </div>

      <div className="toolbar">
        <input className="search" placeholder="Buscar bugs…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="sel" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="">Todos os status</option>
          {STATUS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
        </select>
        <select className="sel" value={severityFilter} onChange={(e) => setSeverityFilter(e.target.value)}>
          <option value="">Todas as severidades</option>
          {SEV.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
        </select>
        <input className="search" placeholder="Responsável…" value={assigneeFilter} onChange={(e) => setAssigneeFilter(e.target.value)} />
        <select className="sel" value={labelFilter} onChange={(e) => setLabelFilter(e.target.value)}>
          <option value="">Todas as labels</option>
          {projectLabels.map((l) => <option key={l.name} value={l.name}>{l.name} ({l.count})</option>)}
        </select>
        <button type="button" className="btn btn-outline sel" onClick={() => exportBugs('csv')} title="Baixar CSV da lista filtrada">⬇ CSV</button>
        <button type="button" className="btn btn-outline sel" onClick={() => exportBugs('json')} title="Baixar JSON da lista filtrada">⬇ JSON</button>
        <button type="button" className="btn btn-primary" onClick={() => setEditing({ projectId: project.id, id: null })}>+ Novo bug</button>
      </div>

      {loading ? (
        <p className="hint">Carregando…</p>
      ) : bugs.length === 0 && !q && !statusFilter && !severityFilter && !assigneeFilter.trim() && !labelFilter ? (
        <div className="empty">
          <div className="empty-emoji">🪲</div>
          <p>Nenhum bug neste projeto ainda.</p>
          <button type="button" className="btn btn-primary" onClick={() => setEditing({ projectId: project.id, id: null })}>Registrar o primeiro bug</button>
        </div>
      ) : (
        <div className="kanban">
          {STATUS.map((col) => {
            const items = bugs.filter((b) => b.status === col.key);
            return (
              <section
                key={col.key}
                className={dragOver === col.key ? 'kanban-col over' : 'kanban-col'}
                onDragOver={(ev) => { ev.preventDefault(); setDragOver(col.key); }}
                onDragLeave={() => setDragOver(null)}
                onDrop={(ev) => onDrop(ev, col.key)}
              >
                <header className="kanban-head">
                  <span className="kanban-dot" style={{ background: col.color }} />
                  <strong>{col.label}</strong>
                  <span className="count">{items.length}</span>
                </header>

                {items.length === 0 && <p className="kanban-empty">Sem bugs aqui</p>}

                {items.map((b) => (
                  <article
                    key={b.id}
                    className="kcard"
                    draggable
                    onDragStart={(ev) => ev.dataTransfer.setData('text/plain', String(b.id))}
                    onClick={() => setEditing({ ...b, projectId: project.id })}
                  >
                    <div className="kmeta">
                      <span className="sev-dot" style={{ background: SEV_COLOR[b.severity] }} title={SEV_LABEL_SAFE(b.severity)} />
                      <span className="sev-text">{SEV_LABEL_SAFE(b.severity)}</span>
                    </div>
                    <strong>{b.title}</strong>
                    {b.description && <p className="kdesc">{truncate(b.description, 120)}</p>}
                    {b.assignee && (
                      <div className="kmeta muted"><span title="responsável">👤 {b.assignee}</span></div>
                    )}
                    {(b.labels?.length ?? 0) > 0 && (
                      <div className="chip-row">
                        {b.labels.slice(0, 4).map((l) => <span key={l} className="chip mini">{l}</span>)}
                        {b.labels.length > 4 && <span className="chip mini more">+{b.labels.length - 4}</span>}
                      </div>
                    )}
                    {(b.comment_count > 0 || b.file_count > 0) && (
                      <div className="kmeta muted">
                        {b.comment_count > 0 && <span title="comentários">💬 {b.comment_count}</span>}
                        {b.file_count > 0 && <span title="capturas">📷 {b.file_count}</span>}
                      </div>
                    )}
                  </article>
                ))}
              </section>
            );
          })}
        </div>
      )}

      {editing && (
        <BugForm
          editing={editing.id != null ? editing : { ...editing, projectId: project.id }}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

function SEV_LABEL_SAFE(key) {
  return Object.fromEntries(SEV.map((s) => [s.key, s.label]))[key] || key;
}

// ---------- App ----------
export default function App() {
  const [user, setUser] = useState(null); // null até /auth/me confirmar o token
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    if (getToken()) api('/auth/me').then(setUser).catch(() => {}).finally(() => setChecking(false));
    else setChecking(false);
  }, []);

  if (checking) return <div className="loading">Carregando…</div>;
  if (!user) return <Login onAuth={setUser} />;

  return <Shell user={user} />;
}

function Shell({ user }) {
  const [projects, setProjects] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [newOpen, setNewOpen] = useState(false);
  const [error, setError] = useState('');
  const [dark, setDark] = useState(() => document.body.classList.contains('dark'));

  useEffect(() => {
    document.body.classList.toggle('dark', dark);
    localStorage.setItem('bugtracker_theme', dark ? 'dark' : 'light');
  }, [dark]);

  function load() {
    api('/projects').then(setProjects).catch((err) => setError(err.message));
  }
  useEffect(load, []);

  const selected = projects.find((p) => p.id === selectedId) || null;

  function logout() {
    clearToken();
    setUser(null);
  }

  async function deleteProject(p) {
    if (!window.confirm(`Excluir o projeto "${p.name}" e todos os seus bugs?`)) return;
    try {
      await api(`/projects/${p.id}`, { method: 'DELETE' });
      setProjects((prev) => prev.filter((x) => x.id !== p.id));
      if (selectedId === p.id) setSelectedId(null);
    } catch (err) {
      setError(err.message);
    }
  }

  async function afterNewProject() {
    setNewOpen(false);
    try {
      const ps = await api('/projects');
      setProjects(ps);
      if (ps.length && selectedId == null) setSelectedId(ps[0].id); // abre o primeiro projeto
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="side-header">
          <span className="logo-dot" />
          BugTrack
          <button type="button" className="theme-btn" onClick={() => setDark((d) => !d)} title={dark ? 'Tema claro' : 'Tema escuro'}>
            {dark ? '☀️' : '🌙'}
          </button>
        </div>

        {error && <p className="error side-error">{error}</p>}

        <ul className="proj-list">
          {projects.map((p) => (
            <li key={p.id}>
              <button type="button" className={selectedId === p.id ? 'proj active' : 'proj'} onClick={() => setSelectedId(p.id)}>
                <span className="pdot" style={{ background: p.color }} />
                <span className="pname">{p.name}</span>
                <span className="count">{p.bug_count ?? 0}</span>
              </button>
            </li>
          ))}
        </ul>

        <div className="side-foot">
          <button type="button" className="btn btn-outline side-new" onClick={() => setNewOpen(true)}>+ Novo projeto</button>
          <button type="button" className="link-btn" onClick={logout}>Sair ({user.name})</button>
        </div>
      </aside>

      <main className="main">
        {selected ? <ProjectView project={selected} /> : (
          <div className="empty">
            <div className="empty-emoji">🪲</div>
            <p>{projects.length === 0 ? 'Nenhum projeto ainda — crie um na barra lateral.' : 'Escolha um projeto para ver seus bugs.'}</p>
          </div>
        )}
      </main>

      {newOpen && (
        <NewProjectModal onClose={() => setNewOpen(false)} onSaved={afterNewProject} />
      )}
    </div>
  );
}
