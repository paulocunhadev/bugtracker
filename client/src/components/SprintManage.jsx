// Gestão de sprints — modal próprio: lista com ciclo de vida, novo sprint e burndown SVG.
import { useEffect, useState } from 'react';
import api from '../api.js';
import Modal from './Modal.jsx';

const ST = [
  { key: 'planejado', label: 'PLANEJADO' },
  { key: 'ativo', label: 'ATIVO' },
  { key: 'fechado', label: 'FECHADO' },
];

function Burndown({ bd }) {
  const W = 320, H = 120, PAD = 8;
  if (!bd || !Array.isArray(bd.ideal) || !Array.isArray(bd.actual) || bd.ideal.length === 0) {
    return <p className="hint">Sem burndown ainda.</p>;
  }
  const n = Math.max(bd.ideal.length, bd.actual.length);
  const maxY = Math.max(1, bd.total || 1, ...bd.ideal.map((p) => p.remaining), ...bd.actual.map((p) => p.remaining));
  const x = (i) => PAD + (n <= 1 ? 0 : (W - 2 * PAD) * (i / (n - 1)));
  const y = (v) => H - PAD - (H - 2 * PAD) * Math.min(1, Math.max(0, v / maxY));
  const line = (pts) => pts.map((p, i) => `${x(i).toFixed(1)},${y(p.remaining).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="burndown" role="img" aria-label="Burndown do sprint">
      <polyline points={line(bd.ideal)} fill="none" stroke="var(--muted)" strokeWidth="1" strokeDasharray="4 4" />
      <polyline points={line(bd.actual)} fill="none" stroke="var(--primary)" strokeWidth="2" />
    </svg>
  );
}

export default function SprintManage({ project, onClose, onReload, isViewer = false }) {
  const [sprints, setSprints] = useState([]);
  const [selId, setSelId] = useState(null); // sprint selecionado para o burndown
  const [bd, setBd] = useState(null);
  const [form, setForm] = useState({ name: '', start_date: '', end_date: '' });
  const [err, setErr] = useState('');

  function load() {
    api(`/projects/${project.id}/sprints`).then(setSprints).catch(() => setSprints([]));
  }

  useEffect(() => { load(); }, []);

  // burndown do sprint selecionado (carrega ao abrir ou trocar a seleção)
  useEffect(() => {
    if (!selId) { setBd(null); return; }
    api(`/sprints/${selId}/burndown`).then(setBd).catch(() => setBd(null));
  }, [selId]);

  function act(s, status) {
    setErr('');
    api(`/sprints/${s.id}`, { method: 'PATCH', body: { status } })
      .then(() => { load(); onReload && onReload(); })
      .catch((e) => setErr(e.message));
  }

  function del(s) {
    if (!window.confirm(`Excluir o sprint "${s.name}"? Os bugs voltam para o backlog.`)) return;
    api(`/sprints/${s.id}`, { method: 'DELETE' })
      .then(() => { load(); onReload && onReload(); })
      .catch((e) => setErr(e.message));
  }

  function create(e) {
    e.preventDefault();
    const name = form.name.trim();
    if (!name) return setErr('Informe o nome do sprint');
    const DRE = /^\d{4}-\d{2}-\d{2}$/;
    if ((form.start_date && !DRE.test(form.start_date)) || (form.end_date && !DRE.test(form.end_date))) return setErr('Datas no formato AAAA-MM-DD');
    if (form.start_date && form.end_date && form.end_date < form.start_date) return setErr('O fim precisa ser depois do começo');
    api(`/projects/${project.id}/sprints`, { method: 'POST', body: { name, start_date: form.start_date || undefined, end_date: form.end_date || undefined } })
      .then(() => { setForm({ name: '', start_date: '', end_date: '' }); load(); onReload && onReload(); })
      .catch((e) => setErr(e.message));
  }

  return (
    <Modal title="Gestão de sprints" onClose={onClose}>
      {err && <p className="error" style={{ margin: '0 0 12px' }}>{err}</p>}

      {sprints.length === 0 ? (
        <div className="sp-empty">
          <p>Nenhum sprint ainda. Crie o primeiro abaixo.</p>
        </div>
      ) : (
        <ul className="sp-list">
          {sprints.map((s) => (
            <li key={s.id} className={s.id === selId ? 'sp-row sel' : 'sp-row'} onClick={() => setSelId(s.id)}>
              <span className={'sp-status' + (s.status === 'ativo' ? ' at' : s.status === 'fechado' ? ' fe' : '')}>{ST.find((x) => x.key === s.status)?.label || s.status}</span>
              <strong>{s.name}</strong>
              <span className="sp-dates">{s.start_date ? `${s.start_date.slice(5)} → ` : ''}{s.end_date ? s.end_date.slice(5) : 'sem prazo'}</span>
              {!isViewer && (
                <span className="sp-actions">
                  {s.status === 'planejado' && <button type="button" onClick={(e) => { e.stopPropagation(); act(s, 'ativo'); }}>Ativar</button>}
                  {s.status !== 'fechado' && <button type="button" onClick={(e) => { e.stopPropagation(); act(s, 'fechado'); }}>Fechar</button>}
                  <button type="button" className="danger" onClick={(e) => { e.stopPropagation(); del(s); }}>Excluir</button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {!isViewer && (
        <form className="sp-form" onSubmit={create}>
          <div className="row">
            <input placeholder="Nome do sprint (ex.: Sprint 14)" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required />
            <input type="date" value={form.start_date} onChange={(e) => setForm((f) => ({ ...f, start_date: e.target.value }))} title="Início (opcional)" />
            <input type="date" value={form.end_date} onChange={(e) => setForm((f) => ({ ...f, end_date: e.target.value }))} title="Fim (opcional)" />
          </div>
          <button type="submit" className="btn btn-outline">+ Novo sprint</button>
        </form>
      )}

      {bd && selId && (
        <div className="sp-burndown">
          <p className="field-label">BURNDOWN</p>
          <Burndown bd={bd} />
        </div>
      )}
    </Modal>
  );
}