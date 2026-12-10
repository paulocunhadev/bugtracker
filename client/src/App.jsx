import { useEffect, useState } from 'react';
import Dashboard from './components/Dashboard.jsx';
import SearchBox from './components/SearchBox.jsx';
import SprintManage from './components/SprintManage.jsx';
import Modal from './components/Modal.jsx';
import TaskChecklist from './components/TaskChecklist.jsx';
import { md } from './md.js';
import api, { apiFormData, clearToken, getToken, imgSrc, setToken } from './api.js';

const STATUS = [
  { key: 'open', label: 'Aberto', color: 'var(--status-open)' },
  { key: 'in_progress', label: 'Em andamento', color: 'var(--status-progress)' },
  { key: 'resolved', label: 'Resolvido', color: 'var(--status-resolved)' },
  { key: 'closed', label: 'Fechado', color: 'var(--status-closed)' },
];
const SEV = [
  { key: 'low', label: 'Baixa', color: 'var(--sev-low)' },
  { key: 'medium', label: 'Média', color: 'var(--sev-medium)' },
  { key: 'high', label: 'Alta', color: 'var(--sev-high)' },
  { key: 'critical', label: 'Crítica', color: 'var(--sev-critical)' },
];
const PALETTE = ['#e8501a', '#3d5a80', '#4e7d43', '#a8791a', '#8c2416', '#6b6556'];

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

// Modal vive em components/Modal.jsx — ver import acima.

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
function BugForm({ editing, onClose, sprints = [] }) {
  const isEdit = !!editing;
  const [title, setTitle] = useState((editing && editing.title) || '');
  const [description, setDescription] = useState(editing ? (editing.description || '') : '');
  const [severity, setSeverity] = useState(editing ? (editing.severity || 'medium') : 'medium');
  const [status, setStatus] = useState(editing ? (editing.status || 'open') : 'open');
  const [assignee, setAssignee] = useState(editing ? (editing.assignee || '') : '');
  const [selectedLabels, setSelectedLabels] = useState(() => (editing?.labels ?? []).slice(0, 12));
  const [labelInput, setLabelInput] = useState('');
  const [dueDate, setDueDate] = useState(editing ? (editing.due_date || '') : '');
  const [envOs, setEnvOs] = useState(editing ? (editing.environment_os || '') : '');
  const [envBr, setEnvBr] = useState(editing ? (editing.environment_browser || '') : '');
  const [envV, setEnvV] = useState(editing ? (editing.environment_version || '') : '');
  const [points, setPoints] = useState(editing ? (editing.points ?? 0) : 0);
  const sprintOpts = sprints; // select mostra todos os sprints do projeto (decisão pinada no plano)
  const [sprintId, setSprintId] = useState(() => (editing && editing.sprint_id != null ? String(editing.sprint_id) : '__backlog__'));
  const [rels, setRels] = useState([]);
  const [relTarget, setRelTarget] = useState('');
  const [relKind, setRelKind] = useState('blocked');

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
      const [c, h, f, r] = await Promise.all([
        api(`/bugs/${editing.id}/comments`),
        api(`/bugs/${editing.id}/history`),
        api(`/bugs/${editing.id}/files`),
        api(`/bugs/${editing.id}/relations`),
      ]);
      setComments(c);
      setRels(Array.isArray(r) ? r : []);
      setHistory(h);
      setFiles(f);
    } catch (err) {
      console.error(err);
    }
  }

  async function submit(e) {
    e.preventDefault();
    const body = { title, description, severity, status, assignee: assignee.trim(), labels: selectedLabels, due_date: dueDate || '', environment_os: envOs.trim(), environment_browser: envBr.trim(), environment_version: envV.trim(), points: Math.min(999, Math.max(0, Number(points) || 0)), sprint_id: sprintId === '__backlog__' ? null : Number(sprintId) };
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

  async function linkRel() {
    const target = Number(relTarget.trim());
    if (!target || !isEdit) return;
    try {
      await api(`/bugs/${editing.id}/relations`, { method: 'POST', body: { target_bug_id: target, kind: relKind } });
      setRelTarget('');
      loadAll();
    } catch (err) { alert(err.message); }
  }

  function unlinkRel(id) {
    if (!window.confirm('Desvincular esta relacao?')) return;
    api(`/bugs/${editing.id}/relations/${id}`, { method: 'DELETE' }).then(loadAll).catch((err) => alert(err.message));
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
          <div className="row">
            <label>
              Pontos (estimativa, opcional)
              <input type="number" min="0" max="999" value={points} onChange={(e) => setPoints(e.target.value)} placeholder="Ex.: 3" />
            </label>
            <label>
              Sprint
              <select value={sprintId} onChange={(e) => setSprintId(e.target.value)}>
                <option value="__backlog__">Backlog</option>
                {sprintOpts.map((s) => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
              </select>
            </label>
          </div>
          <div className="row">
            <label>
              Prazo (opcional)
              <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </label>
            <label>
              Sistema operacional
              <input value={envOs} onChange={(e) => setEnvOs(e.target.value)} placeholder="Windows 11, Ubuntu 24.04…" />
            </label>
          </div>
          <div className="row">
            <label>
              Navegador / app
              <input value={envBr} onChange={(e) => setEnvBr(e.target.value)} placeholder="Chrome 126…" />
            </label>
            <label>
              Versão (opcional)
              <input value={envV} onChange={(e) => setEnvV(e.target.value)} placeholder="v2.1.0 / build 347" />
            </label>
          </div>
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
              <h3 className="section-title"><span className="sec-mark" />Comentários</h3>
              {comments.length === 0 ? (
                <p className="hint">Nada por aqui. Anote coisas como "só reprovo no Firefox" ou "fixado na v2.1".</p>
              ) : comments.map((c) => (
                <div key={c.id} className="comment">
                  <div className="comment-head"><strong>{c.user_name}</strong><span>{c.created_at}</span></div>
                  <p className="comment-text" dangerouslySetInnerHTML={{ __html: md(c.text) }} />
                </div>
              ))}
              <div className="add-comment">
                <textarea rows={2} placeholder="Escreva um comentário… — **negrito**, *itálico*, `código`, [link](url), @usuário" value={newComment} onChange={(e) => setNewComment(e.target.value)} />
                <button type="button" className="btn btn-outline" onClick={addComment} disabled={!newComment.trim()}>Comentar</button>
              </div>

              <h3 className="section-title"><span className="sec-mark" />Relações</h3>
              {rels.length === 0 ? (
                <p className="hint">Sem relações — vincule bugs bloqueados, duplicados ou o bug pai.</p>
              ) : rels.map((r) => (
                <div key={r.id} className="rel-row">
                  <span><em>{r.kind === 'blocked' ? 'Bloqueado por' : r.kind === 'duplicate' ? 'Duplicata de' : 'Filho de'}</em> #{r.target_id}{r.target_title ? ` — ${truncate(r.target_title, 42)}` : ''} </span>
                  <button type="button" title="Desvincular" onClick={() => unlinkRel(r.id)}>×</button>
                </div>
              ))}
              <div className="rel-form">
                <input placeholder="ID do bug alvo (ex.: 12)" value={relTarget} onChange={(e) => setRelTarget(e.target.value)} />
                <select value={relKind} onChange={(e) => setRelKind(e.target.value)}>
                  <option value="blocked">Bloqueado por</option>
                  <option value="duplicate">Duplicata de</option>
                  <option value="parent">Bug pai</option>
                </select>
                <button type="button" className="btn btn-outline" onClick={linkRel} disabled={!relTarget.trim()}>Vincular</button>
              </div>

              <h3 className="section-title"><span className="sec-mark" />Histórico</h3>
              {history.length === 0 ? (
                <p className="hint">Sem alterações registradas ainda.</p>
              ) : history.map((h, i) => (
                <div key={i} className="history-item">
                  <strong>{h.user_name}</strong> alterou <em>{FIELD_LABEL[h.field] || h.field}</em>
                  {' '}de <em>{h.old_value || '—'}</em> para <em>{h.new_value || '—'}</em>
                  <span className="muted">{h.created_at}</span>
                </div>
              ))}

              <h3 className="section-title"><span className="sec-mark" />Capturas de tela</h3>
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

// Quick-add estilo Trello: "+ Adicionar um cartão" no pé de cada coluna (ruling 8: existe em todas as abas).
// Na aba SPRINT anexa ao sprint ativo; nas demais o bug nasce no backlog (ruling 7).
function QuickAdd({ projectId, status, sprintId, onCreated }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [err, setErr] = useState('');
  const submit = async () => {
    const t = title.trim();
    if (!t) { setOpen(false); setTitle(''); return; } // vazio: cancela silencioso
    let b;
    try {
      setErr('');
      b = await api(`/projects/${projectId}/bugs`, { method: 'POST', body: { title: t, status } });
    } catch (e) { setErr(e.message); return; }
    // POST succeeded — card is created; clear form and reload regardless of PATCH outcome
    setTitle(''); setOpen(false); onCreated();
    if (sprintId) {
      try { await api(`/bugs/${b.id}`, { method: 'PATCH', body: { sprint_id: sprintId } }); }
      catch { /* PATCH failed (sprint deleted/closed/network) — card exists in backlog; onCreated already reloaded */ }
    }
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

// ---------- Kanban ----------
function ProjectView({ project, role }) {
  const isViewer = role === 'viewer';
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
  const [expanded, setExpanded] = useState({}); // { [bugId]: true } — card com checklist aberta (ruling 9)
  const toggleExpanded = (id) => setExpanded((m) => ({ ...m, [id]: !m[id] }));
  const [views, setViews] = useState([]);
  const [viewId, setViewId] = useState('');
  const [boardTab, setBoardTab] = useState('board'); // 'board' | 'backlog' | 'sprint'
  const [sprints, setSprints] = useState([]);
  const [manageSprints, setManageSprints] = useState(false);
  const activeSprint = sprints.find((s) => s.status === 'ativo') || null;

  function load() {
    setLoading(true);
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (statusFilter) params.set('status', statusFilter);
    if (severityFilter) params.set('severity', severityFilter);
    if (assigneeFilter.trim()) params.set('assignee', assigneeFilter.trim());
    if (labelFilter) params.set('labels', labelFilter);
    if (boardTab === 'backlog') params.set('sprint', 'backlog');
    else if (boardTab === 'sprint' && activeSprint) params.set('sprint', String(activeSprint.id));
    api(`/projects/${project.id}/bugs?${params.toString()}`)
      .then(setBugs)
      .catch((err) => console.error(err))
      .finally(() => setLoading(false));
    // labels usadas no projeto (para o select de filtro)
    api(`/projects/${project.id}/labels`).then(setProjectLabels).catch(() => setProjectLabels([]));
    api(`/projects/${project.id}/views`).then(setViews).catch(() => setViews([]));
    api(`/projects/${project.id}/sprints`).then(setSprints).catch(() => setSprints([]));
  }

  useEffect(load, [project.id, q, statusFilter, severityFilter, assigneeFilter, labelFilter, boardTab, activeSprint ? activeSprint.id : '']);

  // Atalhos: n = novo bug (fora do painel), / = foca a busca. Ignora quando digitando.
  useEffect(() => {
    function onKey(ev) {
      const tag = ev.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (ev.key === 'n' && !editing && !isViewer) setEditing({ projectId: project.id, id: null });
      if (ev.key === '/') document.querySelector('.toolbar .search')?.focus();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editing, isViewer]);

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

  function applyView(v) {
    const f = v.filters || {};
    setQ(f.q || '');
    setStatusFilter(f.status || '');
    setSeverityFilter(f.severity || '');
    setAssigneeFilter(f.assignee || '');
    setLabelFilter(f.label || '');
  }

  async function saveView() {
    const name = window.prompt('Nome da view:', 'Minha view');
    if (!name) return;
    try {
      await api(`/projects/${project.id}/views`, { method: 'POST', body: { name, filters: { q, statusFilter, severityFilter, assigneeFilter, labelFilter } } });
      api(`/projects/${project.id}/views`).then(setViews).catch(() => {});
    } catch (err) { alert(err.message); }
  }

  // Importa bugs de CSV ou JSON (cabecalhos pt/en; severidade/status invalidos sao pulados pelo servidor).
  function importFile(ev) {
    const input = ev.target;
    const file = input.files?.[0];
    if (!file) return;
    input.value = '';
    const reader = new FileReader();
    reader.onload = () => {
      try {
        let items = [];
        const txt = String(reader.result);
        if (file.name.toLowerCase().endsWith('.json')) {
          items = JSON.parse(txt);
        } else {
            const rows = txt.split('\n').filter((l) => l.trim());
          if (rows.length < 2) throw new Error('CSV sem dados');
          const cell = (s) => s.replace(/""/g, '"').trim();
          const header = rows[0].split(',').map(cell);
          const norm = header.map((h) => h.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
          items = rows.slice(1).map((line) => {
            const vals = line.split(',').map(cell);
            const obj = {};
            for (let i = 0; i < norm.length && i < vals.length; i++) obj[norm[i]] = vals[i];
            return obj;
          });
        }
        if (!Array.isArray(items) || !items.length) throw new Error('arquivo sem itens');
        const mapItem = (o) => ({
          title: String(o.title ?? o.titulo ?? '').trim(),
          description: String(o.description ?? o.descricao ?? ''),
          severity: String(o.severity ?? o.severidade ?? 'medium'),
          status: String(o.status ?? 'open'),
          assignee: String(o.assignee ?? o.responsavel ?? ''),
          due_date: String(o.due_date ?? o.prazo ?? ''),
        });
        api(`/projects/${project.id}/import`, { method: 'POST', body: { items: items.slice(0, 500).map(mapItem) } })
          .then((r) => { load(); alert(`Importados ${r.created} bugs (${r.skipped?.length ?? 0} pulados)`); })
          .catch((err) => alert(err.message));
      } catch (err) { alert('Falha ao ler o arquivo: ' + err.message); }
    };
    reader.readAsText(file, 'UTF-8');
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
      sprint: b.sprint_id ? (sprints.find((s) => s.id === b.sprint_id)?.name || '') : 'backlog',
      points: b.points ?? 0,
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
      const header = ['ID', 'Título', 'Descrição', 'Severidade', 'Status', 'Sprint', 'Pontos', 'Responsável', 'Labels', 'Comentários', 'Capturas', 'Criado em', 'Atualizado em'].map(cell).join(',');
      const body = rows.map((r) => [r.id, r.titulo, r.descricao, r.severidade, r.status, r.sprint, r.points, r.responsavel, r.labels, r.comentarios, r.capturas, r.criado_em, r.atualizado_em].map(cell).join(','));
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

      <div className="sprint-bar">
        {activeSprint ? (<>
          <span className="sprint-label">SPRINT ATUAL</span>
          <strong>{activeSprint.name}</strong>
          {activeSprint.end_date && <span className="sprint-dates">termina {activeSprint.end_date.slice(5).split('-').reverse().join('/')}</span>}
        </>) : null}
        <button type="button" className="btn btn-outline sel" style={{ marginLeft: 'auto' }} onClick={() => setManageSprints(true)}>Gestão de sprints</button>
      </div>

      {sprints.length > 0 && (
        <div className="board-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={boardTab === 'board'} className={boardTab === 'board' ? 'board-tab active' : 'board-tab'} onClick={() => setBoardTab('board')}>BOARD</button>
          <button type="button" role="tab" aria-selected={boardTab === 'backlog'} className={boardTab === 'backlog' ? 'board-tab active' : 'board-tab'} onClick={() => setBoardTab('backlog')}>BACKLOG</button>
          {activeSprint && (
            <button type="button" role="tab" aria-selected={boardTab === 'sprint'} className={boardTab === 'sprint' ? 'board-tab active' : 'board-tab'} onClick={() => setBoardTab('sprint')}>SPRINT</button>
          )}
        </div>
      )}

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
        <button type="button" className="btn btn-outline sel" onClick={() => exportBugs('csv')} title="Baixar CSV da lista filtrada">CSV</button>
        <button type="button" className="btn btn-outline sel" onClick={() => exportBugs('json')} title="Baixar JSON da lista filtrada">JSON</button>
        <select className="sel" value={viewId} onChange={(e) => { setViewId(e.target.value); const v = views.find((x) => String(x.id) === e.target.value); if (v) applyView(v); }} title="Views salvas deste projeto">
          <option value="">Views</option>
          {views.map((v) => <option key={v.id} value={String(v.id)}>{v.name}</option>)}
        </select>
        <button type="button" className="btn btn-outline sel" onClick={saveView} title="Salvar filtros atuais como view">View</button>
        <label className="btn btn-outline sel" title="Importar bugs de CSV ou JSON">Importar<input type="file" accept=".csv,.json" onChange={importFile} hidden /></label>
        {!isViewer && <button type="button" className="btn btn-primary" onClick={() => setEditing({ projectId: project.id, id: null })}>+ Novo bug</button>}
      </div>

      {loading ? (
        <p className="hint">Carregando…</p>
      ) : bugs.length === 0 && !q && !statusFilter && !severityFilter && !assigneeFilter.trim() && !labelFilter ? (
        <div className="empty">
          <div className="empty-mark" />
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
                    draggable={!expanded[b.id]}
                    onDragStart={(ev) => ev.dataTransfer.setData('text/plain', String(b.id))}
                    onClick={() => setEditing({ ...b, projectId: project.id })}
                  >
                    <span className="kbar" style={{ background: SEV_COLOR[b.severity] }} title={SEV_LABEL_SAFE(b.severity)} />
                    <strong>{b.title}</strong>
                    {b.description && <p className="kdesc">{truncate(b.description, 120)}</p>}
                    {b.due_date && ["open", "in_progress"].includes(b.status) ? (
                      <span className={'due' + ((b.due_date < new Date().toISOString().slice(0, 10)) ? ' due-overdue' : '' )}>{b.due_date}</span>
                    ) : null}
                    {(b.assignee || b.environment_os || b.environment_browser) && (
                      <div className="kmeta muted"><span title="responsável">{b.assignee}</span>{(b.environment_os || b.environment_browser) && <span title="ambiente">{[b.environment_os, b.environment_browser].filter(Boolean).join(' · ')}</span>}</div>
                    )}
                    {(b.labels?.length ?? 0) > 0 && (
                      <div className="chip-row">
                        {b.labels.slice(0, 4).map((l) => <span key={l} className="chip mini">{l}</span>)}
                        {b.labels.length > 4 && <span className="chip mini more">+{b.labels.length - 4}</span>}
                      </div>
                    )}
                    {(b.comment_count > 0 || b.file_count > 0 || (b.points ?? 0) > 0) && (
                      <div className="kmeta muted">
                        {b.comment_count > 0 && <span className="tick com" title="comentários">{b.comment_count}</span>}
                        {b.file_count > 0 && <span className="tick shot" title="capturas de tela">{b.file_count}</span>}
                        {(b.points ?? 0) > 0 && <span className="pts-chip" title="Pontos de história">PT {b.points}</span>}
                      </div>
                    )}
                    <button type="button" className="kbadge" title="Checklist"
                      onClick={(ev) => { ev.stopPropagation(); toggleExpanded(b.id); }}>
                      ▣ {b.tasks_done ?? 0}/{b.task_count}
                    </button>
                    {expanded[b.id] && <TaskChecklist bugId={b.id} isViewer={isViewer} onTasksChanged={load} />}
                  </article>
                ))}

                {!isViewer && (
                  <QuickAdd projectId={project.id} status={col.key}
                    sprintId={boardTab === 'sprint' && activeSprint ? activeSprint.id : null}
                    onCreated={load} />
                )}
              </section>
            );
          })}
        </div>
      )}

      {editing && (
        <BugForm
          editing={editing.id != null ? editing : { ...editing, projectId: project.id }}
          onClose={() => setEditing(null)}
          sprints={sprints}
        />
      )}

      {manageSprints && (
        <SprintManage
          project={project}
          onClose={() => setManageSprints(false)}
          onReload={load}
          isViewer={isViewer}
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
  const [dash, setDash] = useState(false);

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
      <input id="bugdrawer" type="checkbox" className="drawer-state" aria-label="Abrir ou fechar o menu de projetos" />
      <label htmlFor="bugdrawer" className="drawer-toggle" title="Projetos"></label>
      <aside className="sidebar">
        <div className="side-header">
          <span className="logo-dot" />
          BugTrack
          <button type="button" className="theme-btn" onClick={() => setDark((d) => !d)} title={dark ? 'Tema claro' : 'Tema escuro'}>
            {dark ? 'CLARO' : 'ESCURO'}
          </button>
        </div>

        {error && <p className="error side-error">{error}</p>}

        <SearchBox onOpen={(bug) => { setSelectedId(bug.project_id); setDash(false); }} />
        <button type="button" className={'panel-btn' + (dash ? ' panel-active' : '')} onClick={() => { setSelectedId(null); setDash((d) => !d); }}>Painel geral</button>

        <ul className="proj-list">
          {projects.map((p) => (
            <li key={p.id}>
              <button type="button" className={selectedId === p.id ? 'proj active' : 'proj'} onClick={() => { setSelectedId(p.id); setDash(false); }}>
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
        {dash ? <Dashboard onOpenProject={(pid) => { setDash(false); setSelectedId(pid); }} /> : selected ? <ProjectView project={selected} role={user.role} /> : (
          <div className="empty">
            <div className="empty-mark" />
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
