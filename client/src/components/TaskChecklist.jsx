// Checklist inline do card (board Trello): toggle done, apagar sem confirmação (ruling 2),
// Enter adiciona. Sem confirmação de delete e sem bump de updated_at do bug (server-side).
import { useEffect, useState } from 'react';
import api from '../api.js';

// onTasksChanged: opcional — chamado após cada mutação bem-sucedida (add/toggle/remove) para o
// pai recarregar a lista de bugs e atualizar a badge ▣ done/total. Nunca em falha.
export default function TaskChecklist({ bugId, isViewer, onTasksChanged }) {
  const [tasks, setTasks] = useState([]);
  const [newTitle, setNewTitle] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    api(`/bugs/${bugId}/tasks`).then(setTasks).catch((e) => setErr(e.message));
  }, [bugId]);

  const toggle = async (t) => {
    setTasks((m) => m.map((x) => (x.id === t.id ? { ...x, done: x.done ? 0 : 1 } : x))); // otimista
    try { await api(`/tasks/${t.id}`, { method: 'PATCH', body: { done: !t.done } }); onTasksChanged?.(); } catch (e) { setErr(e.message); }
  };
  const remove = async (t) => {
    setTasks((m) => m.filter((x) => x.id !== t.id));
    try { await api(`/tasks/${t.id}`, { method: 'DELETE' }); onTasksChanged?.(); } catch (e) { setErr(e.message); }
  };
  const add = async () => {
    const t = newTitle.trim();
    if (!t) return;
    try {
      setErr('');
      const made = await api(`/bugs/${bugId}/tasks`, { method: 'POST', body: { title: t } });
      setTasks((m) => [...m, made]);
      setNewTitle('');
      onTasksChanged?.();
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