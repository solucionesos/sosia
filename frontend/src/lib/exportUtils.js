function getFileSafeDate() {
  return new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
}

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.style.display = 'none';
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    if (a.parentNode) a.parentNode.removeChild(a);
    URL.revokeObjectURL(url);
  }, 1500);
}

export function downloadChatTxt(session, history) {
  if (!session || history.length === 0) return;
  const lines = [
    '======================================================================',
    '  SOLUCIONES OPEN SOURCE — REPORTE DE CONVERSACIÓN ASISTENTE ODOO IA',
    '======================================================================',
    `Empresa       : ${session.company_name}`,
    `Usuario       : ${session.username}`,
    `Instancia Odoo: Odoo ${session.odoo_version || '18'} (${session.odoo_url || 'N/A'})`,
    `Fecha Export. : ${new Date().toLocaleString('es-CO')}`,
    `ID de Sesión  : ${session.sessionId}`,
    `Tokens Mes    : ${Number(session.total_tokens || 0).toLocaleString('es-CO')}`,
    '======================================================================',
    '',
  ];

  for (const item of history) {
    lines.push(`[${item.time}] ${item.roleLabel.toUpperCase()}:`);
    lines.push(item.text);
    if (item.meta) lines.push(`  -> ${item.meta}`);
    lines.push('----------------------------------------------------------------------');
  }

  const blob = new Blob([lines.join('\r\n')], { type: 'text/plain;charset=utf-8' });
  const safeCompany = (session.company_name || 'Odoo').replace(/[^a-zA-Z0-9_-]/g, '_');
  triggerBlobDownload(blob, `Chat_Odoo_SOS_${safeCompany}_${getFileSafeDate()}.txt`);
}

/**
 * Native client-side vector PDF generator (zero external dependencies, supports Markdown tables).
 */
export function downloadChatPdf(session, history) {
  if (!session || history.length === 0) return;

  function toPdfText(str) {
    const clean = String(str || '')
      .replace(/⚡/g, '[Tokens] ')
      .replace(/👤/g, '')
      .replace(/🤖/g, '')
      .replace(/⚠️/g, '[!] ')
      .replace(/🚫/g, '[X] ')
      .replace(/•/g, '-')
      .replace(/[“”]/g, '"')
      .replace(/[‘’]/g, "'")
      .replace(/—/g, '-')
      .replace(/–/g, '-');

    let out = '(';
    for (let i = 0; i < clean.length; i++) {
      const code = clean.charCodeAt(i);
      if (code === 40 || code === 41 || code === 92) {
        out += '\\' + clean[i];
      } else if (code >= 32 && code <= 126) {
        out += clean[i];
      } else if (code >= 160 && code <= 255) {
        out += '\\' + code.toString(8).padStart(3, '0');
      } else {
        out += ' ';
      }
    }
    return out + ')';
  }

  function wrapLines(text, maxWidth, fontSize) {
    const maxChars = Math.max(12, Math.floor(maxWidth / (fontSize * 0.52)));
    const rawLines = String(text || '').split(/\r?\n/);
    const result = [];
    for (const raw of rawLines) {
      const trimmed = raw.trimEnd();
      if (!trimmed) {
        result.push('');
        continue;
      }
      const words = trimmed.split(/\s+/);
      let current = '';
      for (const word of words) {
        if (!current) {
          current = word;
        } else if (current.length + 1 + word.length <= maxChars) {
          current += ' ' + word;
        } else {
          result.push(current);
          current = word;
        }
      }
      if (current) result.push(current);
    }
    return result;
  }

  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const margin = 36;
  const contentWidth = pageWidth - margin * 2;
  const pages = [];
  let cmds = [];
  let y = pageHeight - margin;

  function startNewPage(isFirst) {
    if (cmds.length > 0) pages.push(cmds.join('\n'));
    cmds = [];
    y = pageHeight - margin;

    if (isFirst) {
      const hHeight = 68;
      const hY = y - hHeight;
      cmds.push(`0.318 0.204 0.302 rg ${margin} ${hY.toFixed(2)} ${contentWidth.toFixed(2)} ${hHeight} re f`);
      cmds.push(`0.882 0.467 0.149 rg ${margin} ${hY.toFixed(2)} ${contentWidth.toFixed(2)} 4 re f`);

      cmds.push(`BT /F2 15 Tf 1 1 1 rg ${(margin + 14).toFixed(2)} ${(y - 24).toFixed(2)} Td ${toPdfText('Soluciones Open Source')} Tj ET`);
      cmds.push(`BT /F1 9.5 Tf 0.96 0.95 0.94 rg ${(margin + 14).toFixed(2)} ${(y - 40).toFixed(2)} Td ${toPdfText(`Reporte de Consultas - SoSIA para Odoo ${session.odoo_version || '18'}`)} Tj ET`);
      cmds.push(`BT /F1 8.5 Tf 0.882 0.467 0.149 rg ${(margin + 14).toFixed(2)} ${(y - 54).toFixed(2)} Td ${toPdfText('Odoo URL: ' + (session.odoo_url || ''))} Tj ET`);

      const rightX = margin + contentWidth - 195;
      cmds.push(`BT /F2 8.5 Tf 1 1 1 rg ${rightX.toFixed(2)} ${(y - 22).toFixed(2)} Td ${toPdfText('Empresa: ' + (session.company_name || ''))} Tj ET`);
      cmds.push(`BT /F1 8.5 Tf 0.96 0.95 0.94 rg ${rightX.toFixed(2)} ${(y - 36).toFixed(2)} Td ${toPdfText('Usuario: ' + (session.username || ''))} Tj ET`);
      cmds.push(`BT /F1 8.5 Tf 0.96 0.95 0.94 rg ${rightX.toFixed(2)} ${(y - 50).toFixed(2)} Td ${toPdfText('Fecha: ' + new Date().toLocaleString('es-CO'))} Tj ET`);

      y = hY - 18;
    } else {
      cmds.push(`BT /F2 9 Tf 0.318 0.204 0.302 rg ${margin} ${(y - 10).toFixed(2)} Td ${toPdfText('Soluciones Open Source - Reporte IA Odoo (' + (session.company_name || '') + ')')} Tj ET`);
      cmds.push(`0.882 0.467 0.149 RG 1 w ${margin} ${(y - 15).toFixed(2)} m ${(margin + contentWidth).toFixed(2)} ${(y - 15).toFixed(2)} l S`);
      y -= 28;
    }
  }

  function ensureSpace(needed) {
    if (y - needed < margin + 28) startNewPage(false);
  }

  startNewPage(true);

  for (const item of history) {
    const isUser = item.role === 'user';
    const roleHeader = `${item.roleLabel}  (${item.time})`;

    ensureSpace(36);
    if (isUser) {
      cmds.push(`0.882 0.467 0.149 rg ${margin} ${(y - 14).toFixed(2)} 4 14 re f`);
      cmds.push(`BT /F2 9.5 Tf 0.882 0.467 0.149 rg ${(margin + 8).toFixed(2)} ${(y - 11).toFixed(2)} Td ${toPdfText(roleHeader)} Tj ET`);
    } else {
      cmds.push(`0.318 0.204 0.302 rg ${margin} ${(y - 14).toFixed(2)} 4 14 re f`);
      cmds.push(`BT /F2 9.5 Tf 0.318 0.204 0.302 rg ${(margin + 8).toFixed(2)} ${(y - 11).toFixed(2)} Td ${toPdfText(roleHeader)} Tj ET`);
    }
    y -= 19;

    const rawLines = String(item.text || '').split(/\r?\n/);
    let tableBuffer = [];

    function flushTableBuffer() {
      if (tableBuffer.length === 0) return;
      const parsedRows = [];
      for (let rIdx = 0; rIdx < tableBuffer.length; rIdx++) {
        const cells = tableBuffer[rIdx]
          .split('|')
          .slice(1, -1)
          .map((c) => c.trim().replace(/\*\*/g, ''));
        if (rIdx === 1 && cells.every((c) => /^[:\-]+$/.test(c))) continue;
        parsedRows.push(cells);
      }
      tableBuffer = [];
      if (parsedRows.length === 0) return;

      const colCount = Math.max(1, ...parsedRows.map((r) => r.length));
      const colWidth = (contentWidth - 8) / colCount;
      const fontSize = colCount > 5 ? 7.5 : 8.2;
      const lineHeight = fontSize + 3.5;

      for (let r = 0; r < parsedRows.length; r++) {
        const row = parsedRows[r];
        const isHeader = r === 0;
        const wrappedCells = [];
        let maxLines = 1;
        for (let c = 0; c < colCount; c++) {
          const wLines = wrapLines(row[c] || '', colWidth - 8, fontSize);
          wrappedCells.push(wLines);
          if (wLines.length > maxLines) maxLines = wLines.length;
        }
        const rowHeight = maxLines * lineHeight + 6;
        ensureSpace(rowHeight + 4);

        const rowTop = y;
        const rowBottom = y - rowHeight;

        if (isHeader) {
          cmds.push(`0.318 0.204 0.302 rg ${(margin + 4).toFixed(2)} ${rowBottom.toFixed(2)} ${(contentWidth - 8).toFixed(2)} ${rowHeight.toFixed(2)} re f`);
        } else if (r % 2 === 0) {
          cmds.push(`0.96 0.95 0.96 rg ${(margin + 4).toFixed(2)} ${rowBottom.toFixed(2)} ${(contentWidth - 8).toFixed(2)} ${rowHeight.toFixed(2)} re f`);
        } else {
          cmds.push(`0.99 0.99 0.99 rg ${(margin + 4).toFixed(2)} ${rowBottom.toFixed(2)} ${(contentWidth - 8).toFixed(2)} ${rowHeight.toFixed(2)} re f`);
        }
        cmds.push(`0.82 0.84 0.87 RG 0.5 w ${(margin + 4).toFixed(2)} ${rowBottom.toFixed(2)} ${(contentWidth - 8).toFixed(2)} ${rowHeight.toFixed(2)} re S`);

        for (let c = 0; c < colCount; c++) {
          const cellX = margin + 4 + c * colWidth + 4;
          const cellLines = wrappedCells[c];
          for (let l = 0; l < cellLines.length; l++) {
            const textY = rowTop - 4 - (l + 1) * (fontSize + 1.5);
            if (isHeader) {
              cmds.push(`BT /F2 ${fontSize} Tf 1 1 1 rg ${cellX.toFixed(2)} ${textY.toFixed(2)} Td ${toPdfText(cellLines[l])} Tj ET`);
            } else {
              cmds.push(`BT /F1 ${fontSize} Tf 0.12 0.16 0.23 rg ${cellX.toFixed(2)} ${textY.toFixed(2)} Td ${toPdfText(cellLines[l])} Tj ET`);
            }
          }
        }
        y = rowBottom;
      }
      y -= 6;
    }

    for (const rawLine of rawLines) {
      const tLine = rawLine.trim();
      if (tLine.startsWith('|') && tLine.endsWith('|')) {
        tableBuffer.push(tLine);
      } else {
        flushTableBuffer();
        const cleanLine = rawLine.replace(/\*\*(.+?)\*\*/g, '$1');
        const wrapped = wrapLines(cleanLine, contentWidth - 16, 9.2);
        for (const wLine of wrapped) {
          ensureSpace(14);
          if (wLine !== '') {
            cmds.push(`BT /F1 9.2 Tf 0.12 0.16 0.23 rg ${(margin + 10).toFixed(2)} ${(y - 10).toFixed(2)} Td ${toPdfText(wLine)} Tj ET`);
          }
          y -= 13;
        }
      }
    }
    flushTableBuffer();

    if (item.meta) {
      ensureSpace(14);
      cmds.push(`BT /F1 7.5 Tf 0.45 0.50 0.58 rg ${(margin + 10).toFixed(2)} ${(y - 9).toFixed(2)} Td ${toPdfText(item.meta)} Tj ET`);
      y -= 13;
    }

    ensureSpace(10);
    cmds.push(`0.88 0.88 0.90 RG 0.5 w ${margin} ${(y - 4).toFixed(2)} m ${(margin + contentWidth).toFixed(2)} ${(y - 4).toFixed(2)} l S`);
    y -= 12;
  }

  if (cmds.length > 0) pages.push(cmds.join('\n'));

  const totalPages = pages.length;
  for (let p = 0; p < totalPages; p++) {
    const fY = 20;
    const footerLeft = 'Soluciones Open Source - Expertos en Odoo 18 Community & IA | WhatsApp: +57 305 316 2229';
    const footerRight = `Pagina ${p + 1} de ${totalPages}`;
    pages[p] += `\n0.82 0.84 0.87 RG 0.5 w ${margin} ${(fY + 10).toFixed(2)} m ${(margin + contentWidth).toFixed(2)} ${(fY + 10).toFixed(2)} l S`;
    pages[p] += `\nBT /F1 7.5 Tf 0.40 0.45 0.52 rg ${margin} ${fY} Td ${toPdfText(footerLeft)} Tj ET`;
    pages[p] += `\nBT /F1 7.5 Tf 0.40 0.45 0.52 rg ${(margin + contentWidth - 65).toFixed(2)} ${fY} Td ${toPdfText(footerRight)} Tj ET`;
  }

  const objects = [];
  const addObj = (content) => {
    objects.push(content);
    return objects.length;
  };

  const font1Id = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const font2Id = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const pageIds = [];
  const pagesTreeId = 3 + pages.length * 2;

  for (let p = 0; p < pages.length; p++) {
    const stream = pages[p];
    const contentId = addObj(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesTreeId} 0 R /MediaBox [0 0 ${pageWidth.toFixed(2)} ${pageHeight.toFixed(2)}] /Resources << /Font << /F1 ${font1Id} 0 R /F2 ${font2Id} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  }

  const kidsRef = pageIds.map((id) => `${id} 0 R`).join(' ');
  const actualPagesTreeId = addObj(`<< /Type /Pages /Kids [ ${kidsRef} ] /Count ${pageIds.length} >>`);
  const catalogId = addObj(`<< /Type /Catalog /Pages ${actualPagesTreeId} 0 R >>`);

  let pdf = '%PDF-1.4\n';
  const offsets = [];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }

  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    pdf += `${String(off).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;

  const bytes = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) {
    bytes[i] = pdf.charCodeAt(i) & 0xff;
  }

  const blob = new Blob([bytes], { type: 'application/pdf' });
  const safeCompany = (session.company_name || 'Odoo').replace(/[^a-zA-Z0-9_-]/g, '_');
  triggerBlobDownload(blob, `Reporte_Odoo_SOS_${safeCompany}_${getFileSafeDate()}.pdf`);
}
