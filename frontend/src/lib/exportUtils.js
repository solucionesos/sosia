import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarController,
  LineController,
  PieController,
  DoughnutController,
  BarElement,
  LineElement,
  PointElement,
  ArcElement,
  Title,
  SubTitle,
  Tooltip,
  Legend,
  Filler,
} from 'chart.js';

ChartJS.register(
  CategoryScale,
  LinearScale,
  BarController,
  LineController,
  PieController,
  DoughnutController,
  BarElement,
  LineElement,
  PointElement,
  ArcElement,
  Title,
  SubTitle,
  Tooltip,
  Legend,
  Filler
);

const VIZ_BLOCK_REGEX = /```(sos-chart|sos-map|json)[^\n{]*[\r\n\s]*([\s\S]*?)```/gi;

const KNOWN_MAP_PLACES = {
  bogota: [4.711, -74.0721],
  medellin: [6.2442, -75.5812],
  cali: [3.4516, -76.532],
  barranquilla: [10.9685, -74.7813],
  cartagena: [10.391, -75.4794],
  'cartagena de indias': [10.391, -75.4794],
  bucaramanga: [7.1193, -73.1227],
  pereira: [4.8087, -75.6906],
  manizales: [5.0689, -75.5174],
  'santa marta': [11.2408, -74.199],
  cucuta: [7.8891, -72.4967],
  ibague: [4.4389, -75.2322],
  villavicencio: [4.142, -73.6266],
  pasto: [1.2136, -77.2811],
  monteria: [8.7479, -75.8814],
  neiva: [2.9273, -75.2819],
  armenia: [4.5339, -75.6811],
  popayan: [2.4448, -76.6147],
  tunja: [5.5353, -73.3678],
  valledupar: [10.4631, -73.2532],
  sincelejo: [9.3047, -75.3978],
  envigado: [6.1759, -75.5917],
  itagui: [6.1846, -75.5991],
  sabaneta: [6.1515, -75.6166],
  yumbo: [3.5823, -76.4915],
  garzon: [2.1959, -75.6278],
  espinal: [4.1492, -74.8843],
  chia: [4.8588, -74.0587],
  soacha: [4.5794, -74.2168],
  floridablanca: [7.0622, -73.0864],
  palmira: [3.5394, -76.3036],
  colombia: [4.5709, -74.2973],
  mexico: [19.4326, -99.1332],
  madrid: [40.4168, -3.7038],
  miami: [25.7617, -80.1918],
  lima: [-12.0464, -77.0428],
  quito: [-0.1807, -78.4678],
  panama: [8.9824, -79.5199],
};

function normalizeMapPlace(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(d\.?\s*c\.?)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function latLngToWorldPx(lat, lng, zoom) {
  const clampedLat = Math.max(-85, Math.min(85, lat));
  const latRad = (clampedLat * Math.PI) / 180;
  const scale = 256 * Math.pow(2, zoom);
  const x = ((lng + 180) / 360) * scale;
  const y = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * scale;
  return { x, y };
}

function loadCorsImage(url, timeoutMs = 4000) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => {
      img.onload = null;
      img.onerror = null;
      resolve(null);
    }, timeoutMs);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = url;
  });
}

async function resolveMapMarkersForPdf(rawMarkers) {
  const out = [];
  for (const m of rawMarkers) {
    let lat = Number(m?.lat);
    let lng = Number(m?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) {
      const candidates = [m?.city, m?.state, m?.country];
      let found = null;
      for (const c of candidates) {
        const norm = normalizeMapPlace(c);
        if (norm && KNOWN_MAP_PLACES[norm]) {
          found = KNOWN_MAP_PLACES[norm];
          break;
        }
      }
      if (!found && m?.city) {
        try {
          const q = [m.city, m.country || 'Colombia'].filter(Boolean).join(', ');
          const ctrl = new AbortController();
          const t = setTimeout(() => ctrl.abort(), 2500);
          const res = await fetch(
            `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`,
            { headers: { Accept: 'application/json' }, signal: ctrl.signal }
          );
          clearTimeout(t);
          const data = await res.json();
          if (Array.isArray(data) && data[0]) {
            found = [parseFloat(data[0].lat), parseFloat(data[0].lon)];
          }
        } catch {
          // ignore network timeout
        }
      }
      if (!found) {
        found = KNOWN_MAP_PLACES.colombia;
      }
      const jitterLat = ((out.length % 5) - 2) * 0.008;
      const jitterLng = (((out.length * 3) % 5) - 2) * 0.008;
      lat = found[0] + jitterLat;
      lng = found[1] + jitterLng;
    }
    out.push({ ...m, lat, lng });
  }
  return out;
}

async function renderMapSpecToJpeg(spec) {
  if (typeof document === 'undefined' || !spec) return null;
  const rawMarkers = Array.isArray(spec.markers) ? spec.markers : [];
  if (rawMarkers.length === 0) return null;

  const markers = await resolveMapMarkersForPdf(rawMarkers);
  const pxWidth = 1040;
  const headerH = 54;
  const mapH = 500;
  const pxHeight = headerH + mapH;

  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const m of markers) {
    if (m.lat < minLat) minLat = m.lat;
    if (m.lat > maxLat) maxLat = m.lat;
    if (m.lng < minLng) minLng = m.lng;
    if (m.lng > maxLng) maxLng = m.lng;
  }

  const centerLat = (minLat + maxLat) / 2;
  const centerLng = (minLng + maxLng) / 2;

  let zoom = markers.length === 1 ? 11 : 6;
  if (markers.length > 1) {
    for (let z = 12; z >= 4; z--) {
      const p1 = latLngToWorldPx(maxLat, minLng, z);
      const p2 = latLngToWorldPx(minLat, maxLng, z);
      const spanX = Math.abs(p2.x - p1.x);
      const spanY = Math.abs(p2.y - p1.y);
      if (spanX <= pxWidth * 0.78 && spanY <= mapH * 0.76) {
        zoom = z;
        break;
      }
      zoom = z;
    }
  }

  const centerPx = latLngToWorldPx(centerLat, centerLng, zoom);
  const topLeftX = centerPx.x - pxWidth / 2;
  const topLeftY = centerPx.y - mapH / 2;

  const minTileX = Math.floor(topLeftX / 256);
  const maxTileX = Math.floor((topLeftX + pxWidth) / 256);
  const minTileY = Math.floor(topLeftY / 256);
  const maxTileY = Math.floor((topLeftY + mapH) / 256);
  const maxTileIndex = Math.pow(2, zoom);

  const tileJobs = [];
  for (let tx = minTileX; tx <= maxTileX; tx++) {
    for (let ty = minTileY; ty <= maxTileY; ty++) {
      if (ty < 0 || ty >= maxTileIndex) continue;
      const wrappedTx = ((tx % maxTileIndex) + maxTileIndex) % maxTileIndex;
      const url = `https://tile.openstreetmap.org/${zoom}/${wrappedTx}/${ty}.png`;
      tileJobs.push(
        loadCorsImage(url, 4000).then((img) => ({
          img,
          dx: tx * 256 - topLeftX,
          dy: headerH + (ty * 256 - topLeftY),
        }))
      );
    }
  }
  const tiles = await Promise.all(tileJobs);

  const canvas = document.createElement('canvas');
  canvas.width = pxWidth;
  canvas.height = pxHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Background + subtle fallback ocean/land tint
  ctx.fillStyle = '#e8f0f7';
  ctx.fillRect(0, 0, pxWidth, pxHeight);

  // Clip map region & draw OSM tiles
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, headerH, pxWidth, mapH);
  ctx.clip();

  for (const t of tiles) {
    if (t.img) {
      try {
        ctx.drawImage(t.img, t.dx, t.dy, 256, 256);
      } catch {
        // ignore tainted tile
      }
    }
  }

  // Draw numbered SOS markers on top of map
  markers.forEach((m, idx) => {
    const pt = latLngToWorldPx(m.lat, m.lng, zoom);
    const sx = pt.x - topLeftX;
    const sy = headerH + (pt.y - topLeftY);

    ctx.save();
    ctx.beginPath();
    ctx.arc(sx, sy + 2, 14, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(sx, sy, 13, 0, Math.PI * 2);
    ctx.fillStyle = '#E17726';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 12px Helvetica, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(idx + 1), sx, sy + 0.5);
    ctx.restore();
  });

  // Attribution badge
  ctx.fillStyle = 'rgba(255, 255, 255, 0.86)';
  ctx.fillRect(pxWidth - 210, pxHeight - 22, 206, 18);
  ctx.fillStyle = '#475569';
  ctx.font = '11px Helvetica, Arial, sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText('© OpenStreetMap contributors', pxWidth - 8, pxHeight - 13);
  ctx.restore();

  // Header bar
  ctx.fillStyle = '#51344d';
  ctx.fillRect(0, 0, pxWidth, headerH);
  ctx.fillStyle = '#E17726';
  ctx.fillRect(0, headerH - 3, pxWidth, 3);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 19px Helvetica, Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(spec.title || 'Mapa Geográfico', 18, 22);
  ctx.fillStyle = '#dfd6dd';
  ctx.font = '12px Helvetica, Arial, sans-serif';
  ctx.fillText(`${markers.length} ubicación(es) mapeada(s)`, 18, 41);

  // Outer border
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, pxWidth - 2, pxHeight - 2);

  try {
    const dataUrl = canvas.toDataURL('image/jpeg', 0.93);
    const base64 = dataUrl.split(',')[1];
    if (!base64) return null;
    return {
      bytes: base64ToUint8Array(base64),
      width: pxWidth,
      height: pxHeight,
    };
  } catch {
    return null;
  }
}

const PDF_CHART_PALETTE = [
  '#E17726', // Naranja SOS
  '#10b981', // Verde esmeralda
  '#3b82f6', // Azul
  '#f59e0b', // Ámbar
  '#a855f7', // Violeta
  '#ec4899', // Rosa
  '#14b8a6', // Turquesa
  '#f97316', // Naranja claro
  '#6366f1', // Índigo
  '#84cc16', // Lima
];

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

function splitRichSegments(text) {
  const source = String(text || '');
  const parts = [];
  let lastIndex = 0;
  let match;

  VIZ_BLOCK_REGEX.lastIndex = 0;
  while ((match = VIZ_BLOCK_REGEX.exec(source)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ kind: 'markdown', text: source.slice(lastIndex, match.index) });
    }
    const rawTag = match[1].toLowerCase();
    const rawBody = match[2].trim();
    const start = rawBody.indexOf('{');
    const end = rawBody.lastIndexOf('}');
    let rawJson = start !== -1 && end > start ? rawBody.slice(start, end + 1) : rawBody;
    rawJson = rawJson.replace(/,\s*\.\.\.\s*([\]}])/g, '$1');
    rawJson = rawJson.replace(/([:[,]\s*)\$\s*([0-9][0-9.,_]*)/g, (_m, prefix, numStr) => {
      let cleaned = numStr.replace(/_/g, '');
      if ((cleaned.match(/\./g) || []).length > 1 || (cleaned.includes('.') && cleaned.includes(','))) {
        cleaned = cleaned.replace(/\./g, '').replace(',', '.');
      } else if (cleaned.includes(',')) {
        cleaned = cleaned.replace(',', '.');
      }
      const parsed = Number(cleaned);
      return `${prefix}${Number.isFinite(parsed) ? parsed : 0}`;
    });
    rawJson = rawJson.replace(/([:[,]\s*)(-?\d+(?:_\d+)+(?:\.\d+)?)/g, (_m, prefix, numStr) => {
      return `${prefix}${numStr.replace(/_/g, '')}`;
    });
    rawJson = rawJson.replace(/,\s*([\]}])/g, '$1');
    try {
      const spec = JSON.parse(rawJson);
      if (rawTag === 'sos-chart' || (rawTag === 'json' && Array.isArray(spec?.labels) && Array.isArray(spec?.datasets))) {
        parts.push({ kind: 'sos-chart', spec });
      } else if (rawTag === 'sos-map' || (rawTag === 'json' && Array.isArray(spec?.markers))) {
        parts.push({ kind: 'sos-map', spec });
      } else {
        parts.push({ kind: 'markdown', text: match[0] });
      }
    } catch {
      parts.push({ kind: 'markdown', text: match[0] });
    }
    lastIndex = VIZ_BLOCK_REGEX.lastIndex;
  }

  if (lastIndex < source.length) {
    parts.push({ kind: 'markdown', text: source.slice(lastIndex) });
  }
  return parts;
}

function base64ToUint8Array(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function renderChartSpecToJpeg(spec) {
  if (typeof document === 'undefined' || !spec) return null;

  const rawType = spec.type || 'bar';
  const isHorizontal = rawType === 'horizontalBar';
  const isCircular = rawType === 'pie' || rawType === 'doughnut';
  const chartJsType = isHorizontal ? 'bar' : ['bar', 'line', 'pie', 'doughnut'].includes(rawType) ? rawType : 'bar';
  const unit = spec.unit ? ` ${spec.unit}` : '';

  const rawLabels = Array.isArray(spec.labels) ? spec.labels : [];
  const labels = rawLabels.map((lbl) => {
    const s = String(lbl ?? '');
    return isHorizontal && s.length > 36 ? `${s.slice(0, 34)}…` : s;
  });

  const rawDatasets = Array.isArray(spec.datasets) ? spec.datasets : [];
  const datasets = rawDatasets.map((ds, idx) => {
    const baseColor = PDF_CHART_PALETTE[idx % PDF_CHART_PALETTE.length];
    if (isCircular || (rawDatasets.length === 1 && (rawType === 'bar' || isHorizontal))) {
      const bgColors = labels.map((_, i) => PDF_CHART_PALETTE[i % PDF_CHART_PALETTE.length]);
      return {
        label: ds.label || 'Valor',
        data: Array.isArray(ds.data) ? ds.data : [],
        backgroundColor: bgColors,
        borderColor: '#ffffff',
        borderWidth: isCircular ? 2 : 1,
        borderRadius: isCircular ? 0 : 6,
      };
    }
    return {
      label: ds.label || `Serie ${idx + 1}`,
      data: Array.isArray(ds.data) ? ds.data : [],
      backgroundColor: chartJsType === 'line' ? `${baseColor}2b` : baseColor,
      borderColor: baseColor,
      borderWidth: 2.5,
      pointBackgroundColor: baseColor,
      pointRadius: chartJsType === 'line' ? 4 : 0,
      tension: 0.3,
      fill: chartJsType === 'line',
      borderRadius: 6,
    };
  });

  const pxWidth = 1040;
  const pxHeight = isHorizontal
    ? Math.min(720, Math.max(460, labels.length * 42 + 130))
    : 520;

  const canvas = document.createElement('canvas');
  canvas.width = pxWidth;
  canvas.height = pxHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const whiteBgPlugin = {
    id: 'pdfWhiteBg',
    beforeDraw(chart) {
      const { ctx: c, width, height } = chart;
      c.save();
      c.fillStyle = '#ffffff';
      c.fillRect(0, 0, width, height);
      c.strokeStyle = '#d1d5db';
      c.lineWidth = 2;
      c.strokeRect(1, 1, width - 2, height - 2);
      c.restore();
    },
  };

  const formatNumericTick = (val) => {
    const num = Number(val);
    if (!Number.isFinite(num)) return String(val);
    return `${num.toLocaleString('es-CO', { maximumFractionDigits: 2 })}${unit}`;
  };

  const chart = new ChartJS(ctx, {
    type: chartJsType,
    data: { labels, datasets },
    plugins: [whiteBgPlugin],
    options: {
      responsive: false,
      animation: false,
      devicePixelRatio: 1,
      indexAxis: isHorizontal ? 'y' : 'x',
      layout: {
        padding: { top: 18, right: 24, bottom: 18, left: 18 },
      },
      plugins: {
        title: {
          display: Boolean(spec.title),
          text: spec.title || '',
          color: '#51344d',
          font: { family: 'Helvetica, Arial, sans-serif', size: 20, weight: 'bold' },
          padding: { top: 4, bottom: spec.subtitle ? 4 : 14 },
        },
        subtitle: {
          display: Boolean(spec.subtitle),
          text: spec.subtitle || '',
          color: '#64748b',
          font: { family: 'Helvetica, Arial, sans-serif', size: 13 },
          padding: { bottom: 14 },
        },
        legend: {
          display: isCircular || datasets.length > 1,
          position: isCircular ? 'right' : 'top',
          labels: {
            color: '#1e293b',
            font: { family: 'Helvetica, Arial, sans-serif', size: 13 },
            padding: 14,
          },
        },
        tooltip: { enabled: false },
      },
      scales: isCircular
        ? {}
        : {
            x: {
              ticks: {
                color: '#334155',
                font: { family: 'Helvetica, Arial, sans-serif', size: 12 },
                callback: isHorizontal ? formatNumericTick : undefined,
              },
              grid: { color: '#e2e8f0' },
            },
            y: {
              ticks: {
                color: '#334155',
                font: { family: 'Helvetica, Arial, sans-serif', size: 12 },
                callback: !isHorizontal ? formatNumericTick : undefined,
              },
              grid: { color: '#e2e8f0' },
            },
          },
    },
  });

  try {
    const dataUrl = canvas.toDataURL('image/jpeg', 0.94);
    const base64 = dataUrl.split(',')[1];
    if (!base64) return null;
    return {
      bytes: base64ToUint8Array(base64),
      width: pxWidth,
      height: pxHeight,
    };
  } finally {
    chart.destroy();
  }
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
export async function downloadChatPdf(session, history) {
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
  const images = [];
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

  function addImageBlock(img) {
    if (!img || !img.bytes || !img.width || !img.height) return;
    const maxW = contentWidth - 16;
    const maxH = 310;
    const scale = Math.min(maxW / img.width, maxH / img.height);
    const drawW = img.width * scale;
    const drawH = img.height * scale;

    ensureSpace(drawH + 14);
    const imgName = `Im${images.length + 1}`;
    images.push({ name: imgName, bytes: img.bytes, width: img.width, height: img.height });

    const drawX = margin + (contentWidth - drawW) / 2;
    const drawY = y - drawH;
    cmds.push(
      `q ${drawW.toFixed(2)} 0 0 ${drawH.toFixed(2)} ${drawX.toFixed(2)} ${drawY.toFixed(2)} cm /${imgName} Do Q`
    );
    y = drawY - 12;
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

    function renderMarkdownLines(mdText) {
      const rawLines = String(mdText || '').split(/\r?\n/);
      for (const rawLine of rawLines) {
        const tLine = rawLine.trim();
        if (tLine.startsWith('|') && tLine.endsWith('|')) {
          tableBuffer.push(tLine);
        } else {
          flushTableBuffer();
          const headingMatch = tLine.match(/^#{1,4}\s+(.+)$/);
          if (headingMatch) {
            const headingText = headingMatch[1].replace(/\*\*(.+?)\*\*/g, '$1').trim();
            const wrappedH = wrapLines(headingText, contentWidth - 16, 10.2);
            y -= 4;
            for (const wLine of wrappedH) {
              ensureSpace(16);
              cmds.push(`BT /F2 10.2 Tf 0.318 0.204 0.302 rg ${(margin + 10).toFixed(2)} ${(y - 11).toFixed(2)} Td ${toPdfText(wLine)} Tj ET`);
              y -= 15;
            }
            continue;
          }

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
    }

    const segments = splitRichSegments(item.text || '');
    for (const seg of segments) {
      if (seg.kind === 'sos-chart') {
        flushTableBuffer();
        try {
          const chartImg = renderChartSpecToJpeg(seg.spec);
          if (chartImg) {
            addImageBlock(chartImg);
          }
        } catch {
          // If chart rendering fails on an unexpected spec, skip raw JSON noise
        }
      } else if (seg.kind === 'sos-map') {
        flushTableBuffer();
        try {
          const mapImg = await renderMapSpecToJpeg(seg.spec);
          if (mapImg) {
            addImageBlock(mapImg);
          }
        } catch {
          // fallback to table below
        }
        const markers = Array.isArray(seg.spec?.markers) ? seg.spec.markers : [];
        if (markers.length > 0) {
          tableBuffer.push('| # | Ubicacion | Ciudad / Pais | Valor | Detalle |');
          tableBuffer.push('|---|---|---|---|---|');
          markers.forEach((m, idx) => {
            const loc = [m.city, m.country].filter(Boolean).join(', ') || '-';
            const val = m.label || (m.value != null ? String(m.value) : '-');
            tableBuffer.push(`| ${idx + 1} | ${m.name || '-'} | ${loc} | ${val} | ${m.detail || '-'} |`);
          });
          flushTableBuffer();
        }
      } else {
        renderMarkdownLines(seg.text);
      }
    }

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

  const xObjectRefs = [];
  for (const img of images) {
    const imgId = addObj({
      header: `<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.bytes.length} >>\nstream\n`,
      streamBytes: img.bytes,
      footer: '\nendstream',
    });
    xObjectRefs.push(`/${img.name} ${imgId} 0 R`);
  }
  const xObjectDict = xObjectRefs.length > 0 ? `/XObject << ${xObjectRefs.join(' ')} >>` : '';

  const pageIds = [];
  const pagesTreeId = objects.length + pages.length * 2 + 1;

  for (let p = 0; p < pages.length; p++) {
    const stream = pages[p];
    const contentId = addObj(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesTreeId} 0 R /MediaBox [0 0 ${pageWidth.toFixed(2)} ${pageHeight.toFixed(2)}] /Resources << /Font << /F1 ${font1Id} 0 R /F2 ${font2Id} 0 R >> ${xObjectDict} >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  }

  const kidsRef = pageIds.map((id) => `${id} 0 R`).join(' ');
  const actualPagesTreeId = addObj(`<< /Type /Pages /Kids [ ${kidsRef} ] /Count ${pageIds.length} >>`);
  const catalogId = addObj(`<< /Type /Catalog /Pages ${actualPagesTreeId} 0 R >>`);

  const encodeLatin1 = (str) => {
    const arr = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) {
      arr[i] = str.charCodeAt(i) & 0xff;
    }
    return arr;
  };

  const chunks = [];
  let totalBytes = 0;
  const pushStr = (s) => {
    const b = encodeLatin1(s);
    chunks.push(b);
    totalBytes += b.length;
  };
  const pushBytes = (b) => {
    chunks.push(b);
    totalBytes += b.length;
  };

  pushStr('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const offsets = [];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(totalBytes);
    const obj = objects[i];
    pushStr(`${i + 1} 0 obj\n`);
    if (typeof obj === 'string') {
      pushStr(obj);
    } else {
      pushStr(obj.header);
      pushBytes(obj.streamBytes);
      pushStr(obj.footer);
    }
    pushStr('\nendobj\n');
  }

  const xrefStart = totalBytes;
  pushStr(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`);
  for (const off of offsets) {
    pushStr(`${String(off).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefStart}\n%%EOF`);

  const bytes = new Uint8Array(totalBytes);
  let pos = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, pos);
    pos += chunk.length;
  }

  const blob = new Blob([bytes], { type: 'application/pdf' });
  const safeCompany = (session.company_name || 'Odoo').replace(/[^a-zA-Z0-9_-]/g, '_');
  triggerBlobDownload(blob, `Reporte_Odoo_SOS_${safeCompany}_${getFileSafeDate()}.pdf`);
}
