// Renderizador Markdown minimalista para comentarios (escapa HTML antes de formatar).
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (m) => ESC[m]);

function inline(text) {
  return text
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/@(\w[\w.-]{0,29})/g, '<span class="mention">@$1</span>');
}

export function md(text) {
  const lines = esc(text).split('\n');
  let html = '', listOpen = false;
  for (const raw of lines) {
    const line = inline(raw);
    if (/^-\s+/.test(line)) {
      if (!listOpen) { html += '<ul>'; listOpen = true; }
      html += '<li>' + line.replace(/^-\s+/, '') + '</li>';
    } else {
      if (listOpen) { html += '</ul>'; listOpen = false; }
      html += (line ? '<p>' : '') + line + (line ? '</p>' : '');
    }
  }
  if (listOpen) html += '</ul>';
  return html;
}
