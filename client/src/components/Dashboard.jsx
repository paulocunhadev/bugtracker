import { useEffect, useState } from 'react';
import api from '../api.js';

const STATUS_PT = { open: 'Aberto', in_progress: 'Em andamento', resolved: 'Resolvido', closed: 'Fechado' };
const STATUS_COLOR = { open: '#f59e0b', in_progress: '#3b82f6', resolved: '#10b981', closed: '#8b8fa3' };
const SEV_PT = { low: 'Baixa', medium: 'Média', high: 'Alta', critical: 'Crítica' };
const SEV_COLOR = { low: '#10b981', medium: '#f59e0b', high: '#ef4444', critical: '#b91c1c' };

export default function Dashboard({ onOpenProject }) {
  const [bugs, setBugs] = useState(null);
  useEffect(() => { api('/bugs/all').then(setBugs).catch(() => setBugs([])); }, []);
  if (!bugs) return <div className="dash-wrap"><p className="hint">Carregando painel…</p></div>;

  const total = bugs.length;
  const today = new Date().toISOString().slice(0, 10);
  const cutoff7 = new Date(Date.now() - 7 * 86400e3).toISOString();
  const countBy = (fn) => bugs.filter(fn).length;
  const n = {
    open: countBy((b) => b.status === 'open'),
    in_progress: countBy((b) => b.status === 'in_progress'),
    resolved: countBy((b) => b.status === 'resolved'),
    closed: countBy((b) => b.status === 'closed'),
  };
  const abertos = n.open + n.in_progress;
  const resolvidos = n.resolved + n.closed;
  const atrasados = countBy((b) => b.due_date && b.due_date < today && !['closed'].includes(b.status));
  const novos7 = countBy((b) => b.created_at >= cutoff7);
  const resolvidos7 = countBy((b) => ['resolved', 'closed'].includes(b.status) && b.updated_at >= cutoff7);
  const done = bugs.filter((b) => n[b.status] !== undefined && ['resolved', 'closed'].includes(b.status));
  const mediaDias = done.length ? Math.round(done.reduce((t, b) => t + (new Date(b.updated_at) - new Date(b.created_at)), 0) / (done.length * 86400e3)) : null;

  const metricas = [
    { label: 'Abertos', valor: abertos, icon: '📌', tone: abertos > 0 ? 'info' : '' },
    { label: 'Atrasados (vencidos)', valor: atrasados, icon: '⏰', tone: atrasados > 0 ? 'warn' : '' },
    { label: 'Novos nos últimos 7 dias', valor: novos7, icon: '✨', tone: novos7 > 0 ? 'info' : '' },
    { label: 'Resolvidos nos últimos 7 dias', valor: resolvidos7, icon: '✅', tone: resolvidos7 > 0 ? 'ok' : '' },
    { label: 'Resolvidos + fechados', valor: resolvidos, icon: '🏁', tone: '' },
    { label: 'Tempo médio até resolver (dias)', valor: mediaDias ?? '—', icon: '⏱️', tone: '' },
  ];

  const projMap = {};
  for (const b of bugs) {
    if (!projMap[b.project_id]) projMap[b.project_id] = { nome: b.project_name, abertos: 0, resolvidos: 0 };
    if (['open', 'in_progress'].includes(b.status)) projMap[b.project_id].abertos++;
    else if (['resolved', 'closed'].includes(b.status)) projMap[b.project_id].resolvidos++;
  }

  const recentes = [...bugs].sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || '')).slice(0, 6);
  const saude = total ? Math.round((resolvidos / total) * 100) : 0;
  return (
    <div className="dash-wrap">
      <header className="p-head"><h1>📊 Painel geral</h1><p className="p-desc">Métricas de todos os seus projetos, calculadas ao vivo.</p></header>

      {total === 0 ? (
        <div className="empty">
          <div className="empty-emoji">🪲</div>
          <p>Nenhum bug registrado ainda — crie um projeto e comece a rastrear!</p>
        </div>
      ) : (<>
        <div className="dash-grid">
          {metricas.map((m) => (
            <div key={m.label} className={'metric' + (m.tone ? ' metric-' + m.tone : '')}>
              <span className="metric-icon">{m.icon}</span>
              <strong>{m.valor}</strong>
              <span>{m.label}</span>
            </div>
          ))}
        </div>

        <section className="health-card">
          <h3 className="dash-h3">Saúde geral</h3>
          <div className="health"><div className="health-fill" style={{ width: saude + '%' }} /></div>
          <p className="hint" style={{ margin: '6px 0 0' }}>{saude}% dos bugs estão resolvidos ou fechados ({resolvidos} de {total}).</p>
        </section>

        <section className="dist-card">
          <h3 className="dash-h3">Distribuição por status</h3>
          <div className="dist-bar">
            {Object.keys(n).map((s) => (n[s] ? <div key={s} title={STATUS_PT[s] + ': ' + n[s]} style={{ width: (n[s] / total) * 100 + '%', background: STATUS_COLOR[s] }} /> : null))}
          </div>
          <div className="dist-legend">
            {Object.keys(n).map((s) => (
              <span key={s}><i style={{ background: STATUS_COLOR[s] }} />{STATUS_PT[s]} <b>{n[s]}</b></span>
            ))}
          </div>
        </section>

        <section className="sev-card">
          <h3 className="dash-h3">Severidade</h3>
          {Object.keys(SEV_PT).map((s) => (
            <div key={s} className="sev-row"><span className="sev-dot-mini" style={{ background: SEV_COLOR[s] }} />{SEV_PT[s]} <b>{countBy((b) => b.severity === s)}</b></div>
          ))}
        </section>

        {Object.keys(projMap).length > 0 && (
          <section className="proj-stats">
            <h3 className="dash-h3">Por projeto</h3>
            {Object.entries(projMap).map(([pid, p]) => (
              <button key={pid} type="button" className="proj-stat-row" onClick={() => onOpenProject(Number(pid))}>
                <span><b>{p.nome}</b></span>
                <span className="dash-sub"><em>{p.abertos}</em> abertos · <em>{p.resolvidos}</em> resolvidos</span>
              </button>
            ))}
          </section>
        )}

        <section className="recent-list">
          <h3 className="dash-h3">Últimas alterações</h3>
          {recentes.map((b) => (
            <button key={b.id} type="button" className="recent-item" onClick={() => onOpenProject(b.project_id)}>
              <span><b>{b.title}</b></span>
              <span className="dash-sub">{b.project_name} · {STATUS_PT[b.status] || b.status}{b.due_date ? ' · 📅 ' + b.due_date : ''}</span>
            </button>
          ))}
        </section>
      </>)}
    </div>
  );
}
