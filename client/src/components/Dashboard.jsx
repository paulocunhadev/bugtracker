import { useEffect, useState } from 'react';
import api from '../api.js';

const STATUS_PT = { open: 'Aberto', in_progress: 'Em andamento', resolved: 'Resolvido', closed: 'Fechado' };
const SEV_PT = { low: 'Baixa', medium: 'Média', high: 'Alta', critical: 'Crítica' };

export default function Dashboard({ onOpenProject }) {
  const [bugs, setBugs] = useState(null);
  useEffect(() => { api('/bugs/all').then(setBugs).catch(() => setBugs([])); }, []);
  if (!bugs) return <p className="hint dash-loading">Carregando painel…</p>;

  const today = new Date().toISOString().slice(0, 10);
  const cutoff7 = new Date(Date.now() - 7 * 86400e3).toISOString();
  const statusCount = Object.keys(STATUS_PT).map((s) => ({ s, n: bugs.filter((b) => b.status === s).length }));
  const sevCount = Object.keys(SEV_PT).map((s) => ({ s, n: bugs.filter((b) => b.severity === s).length }));
  const aberto = statusCount.find((x) => x.s === 'open')?.n + statusCount.find((x) => x.s === 'in_progress')?.n;
  const resolvidos = statusCount.reduce((t, x) => t + (['resolved', 'closed'].includes(x.s) ? x.n : 0), 0);
  const atrasados = bugs.filter((b) => b.due_date && b.due_date < today && !['closed'].includes(b.status)).length;
  const resolvidos7 = bugs.filter((b) => ['resolved', 'closed'].includes(b.status) && b.updated_at >= cutoff7).length;
  const novos7 = bugs.filter((b) => b.created_at >= cutoff7).length;
  const done = bugs.filter((b) => ['resolved', 'closed'].includes(b.status));
  const mediaDias = done.length ? Math.round(done.reduce((t, b) => t + (new Date(b.updated_at) - new Date(b.created_at)), 0) / (done.length * 86400e3)) : 0;

  const projMap = {};
  for (const b of bugs) {
    if (!projMap[b.project_id]) projMap[b.project_id] = { nome: b.project_name, abertos: 0, resolvidos: 0 };
    if (['open', 'in_progress'].includes(b.status)) projMap[b.project_id].abertos++;
    else if (['resolved', 'closed'].includes(b.status)) projMap[b.project_id].resolvidos++;
  }

  const recentes = [...bugs].sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || '')).slice(0, 6);
  const metricas = [
    { label: 'Abertos', valor: aberto },
    { label: 'Resolvidos + fechados', valor: resolvidos },
    { label: 'Atrasados (vencidos)', valor: atrasados, alerta: atrasados > 0 },
    { label: 'Novos nos últimos 7 dias', valor: novos7 },
    { label: 'Resolvidos nos últimos 7 dias', valor: resolvidos7 },
    { label: 'Tempo médio até resolver (dias)', valor: mediaDias },
  ];

  return (
    <div className="dash">
      <h1>📊 Painel geral</h1>
      <p className="p-desc">Métricas de todos os seus projetos, calculadas ao vivo.</p>

      <div className="dash-grid">
        {metricas.map((m) => (
          <div key={m.label} className={'metric' + (m.alerta ? ' metric-alerta' : '')}>
            <strong>{m.valor}</strong>
            <span>{m.label}</span>
          </div>
        ))}
      </div>

      <div className="dash-sections">
        <section className="dash-card">
          <h3>Status</h3>
          {statusCount.map(({ s, n }) => (
            <div key={s} className="dash-row"><span>{STATUS_PT[s]}</span><strong>{n}</strong></div>
          ))}
        </section>
        <section className="dash-card">
          <h3>Severidade</h3>
          {sevCount.map(({ s, n }) => (
            <div key={s} className="dash-row"><span>{SEV_PT[s]}</span><strong>{n}</strong></div>
          ))}
        </section>
      </div>

      {Object.keys(projMap).length > 0 && (
        <section className="dash-card dash-projetos">
          <h3>Por projeto</h3>
          {Object.entries(projMap).map(([pid, p]) => (
            <button key={pid} type="button" className="dash-row proj-link" onClick={() => onOpenProject(pid)}>
              <span>{p.nome}</span>
              <span className="dash-sub"><em>{p.abertos}</em> abertos · <em>{p.resolvidos}</em> resolvidos</span>
            </button>
          ))}
        </section>
      )}

      {recentes.length > 0 && (
        <section className="dash-card">
          <h3>Últimas alterações</h3>
          {recentes.map((b) => (
            <button key={b.id} type="button" className="dash-row recent-link" onClick={() => onOpenProject(b.project_id)}>
              <span className="recent-title">{b.title}</span>
              <span className="dash-sub">{b.project_name} · {STATUS_PT[b.status] || b.status}{b.due_date ? ` · 📅 ${b.due_date}` : ''}</span>
            </button>
          ))}
        </section>
      )}
    </div>
  );
}
