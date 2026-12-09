import { useEffect, useRef, useState } from 'react';
import api from '../api.js';

export default function SearchBox({ onOpen }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState([]);
  const openRef = useRef(false);
  const boxRef = useRef(null);

  useEffect(() => {
    if (q.trim().length < 2) { setResults([]); return; }
    const t = setTimeout(() => {
      api('/search?q=' + encodeURIComponent(q.trim()))
        .then((r) => setResults(Array.isArray(r) ? r.slice(0, 8) : []))
        .catch(() => setResults([]));
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  function pick(bug) {
    openRef.current = false;
    setQ('');
    boxRef.current?.blur();
    onOpen(bug);
  }

  return (
    <div className="searchbox" ref={boxRef}>
      <input
        placeholder="🔎 Busca global…"
        value={q}
        onFocus={() => { openRef.current = true; }}
        onBlur={() => setTimeout(() => { if (!openRef.current) openRef.current = false; }, 120)}
        onChange={(e) => setQ(e.target.value)}
      />
      {openRef.current && q.trim().length >= 2 && (
        <div className="search-results">
          {results.length === 0 ? (
            <p className="hint small">Nada encontrado para “{q}”…</p>
          ) : results.map((b) => (
            <button key={b.id} type="button" className="search-item" onClick={() => pick(b)} title={b.description || ''}>
              <span className="si-title">{b.title}</span>
              <span className="si-meta">{b.project_name} · {b.status}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
