function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatInline(text) {
  return escapeHtml(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
}

/**
 * Lightweight, XSS-safe Markdown to HTML formatter for Odoo ERP tables, lists, and bold text.
 */
export function renderMarkdown(md) {
  const lines = String(md || '').split('\n');
  let html = '';
  let inTable = false;
  let tableRows = [];

  function flushTable() {
    if (!inTable || tableRows.length === 0) return;
    let t = '<div class="table-scroll"><table>';
    tableRows.forEach((r, idx) => {
      const cells = r
        .split('|')
        .slice(1, -1)
        .map((c) => c.trim());
      if (idx === 1 && cells.every((c) => /^[:\-]+$/.test(c))) return;
      const tag = idx === 0 ? 'th' : 'td';
      t +=
        '<tr>' +
        cells.map((c) => `<${tag}>${formatInline(c)}</${tag}>`).join('') +
        '</tr>';
    });
    t += '</table></div>';
    html += t;
    inTable = false;
    tableRows = [];
  }

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.startsWith('|') && line.endsWith('|')) {
      inTable = true;
      tableRows.push(line);
    } else {
      flushTable();
      if (line.startsWith('### ')) {
        html += `<div style="font-weight:700;color:#E17726;margin:0.45rem 0 0.2rem">${formatInline(line.slice(4))}</div>`;
      } else if (line.startsWith('## ')) {
        html += `<div style="font-weight:700;font-size:1.02rem;color:#E17726;margin:0.55rem 0 0.25rem">${formatInline(line.slice(3))}</div>`;
      } else if (line.startsWith('- ') || line.startsWith('* ')) {
        html += `<div>• ${formatInline(line.slice(2))}</div>`;
      } else if (line === '') {
        html += '<div style="height:0.45rem"></div>';
      } else {
        html += `<div>${formatInline(rawLine)}</div>`;
      }
    }
  }
  flushTable();
  return html;
}
