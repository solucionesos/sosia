import React, { useMemo } from 'react';
import { renderMarkdown } from '../lib/markdown.js';
import { ChartBlock } from './ChartBlock.jsx';
import { MapBlock } from './MapBlock.jsx';

const VIZ_BLOCK_REGEX = /```(sos-chart|sos-map|json)[^\n{]*[\r\n\s]*([\s\S]*?)```/gi;

function sanitizeVizJson(rawBody) {
  const start = rawBody.indexOf('{');
  const end = rawBody.lastIndexOf('}');
  let candidate = start !== -1 && end > start ? rawBody.slice(start, end + 1) : rawBody;
  // Recover gracefully if an LLM added trailing ellipsis like `}, ...]`
  candidate = candidate.replace(/,\s*\.\.\.\s*([\]}])/g, '$1');
  // Recover gracefully if an LLM wrote unquoted currency values like `"value":$1.178.871`
  candidate = candidate.replace(/([:[,]\s*)\$\s*([0-9][0-9.,_]*)/g, (_m, prefix, numStr) => {
    let cleaned = numStr.replace(/_/g, '');
    if ((cleaned.match(/\./g) || []).length > 1 || (cleaned.includes('.') && cleaned.includes(','))) {
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else if (cleaned.includes(',')) {
      cleaned = cleaned.replace(',', '.');
    }
    const parsed = Number(cleaned);
    return `${prefix}${Number.isFinite(parsed) ? parsed : 0}`;
  });
  // Recover gracefully if an LLM used Python/JS underscore numeric separators like `4_615_000`
  candidate = candidate.replace(/([:[,]\s*)(-?\d+(?:_\d+)+(?:\.\d+)?)/g, (_m, prefix, numStr) => {
    return `${prefix}${numStr.replace(/_/g, '')}`;
  });
  // Strip trailing commas before ] or }
  candidate = candidate.replace(/,\s*([\]}])/g, '$1');
  return candidate;
}

export function RichMessageRenderer({ content }) {
  const segments = useMemo(() => {
    const text = String(content || '');
    const parts = [];
    let lastIndex = 0;
    let match;

    VIZ_BLOCK_REGEX.lastIndex = 0;
    while ((match = VIZ_BLOCK_REGEX.exec(text)) !== null) {
      if (match.index > lastIndex) {
        parts.push({ kind: 'markdown', text: text.slice(lastIndex, match.index) });
      }

      const rawTag = match[1].toLowerCase();
      const rawJson = sanitizeVizJson(match[2].trim());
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

    if (lastIndex < text.length) {
      parts.push({ kind: 'markdown', text: text.slice(lastIndex) });
    }

    return parts;
  }, [content]);

  return (
    <>
      {segments.map((seg, idx) => {
        if (seg.kind === 'sos-chart') {
          return <ChartBlock key={`c_${idx}`} spec={seg.spec} />;
        }
        if (seg.kind === 'sos-map') {
          return <MapBlock key={`m_${idx}`} spec={seg.spec} />;
        }
        return (
          <div
            key={`md_${idx}`}
            dangerouslySetInnerHTML={{ __html: renderMarkdown(seg.text) }}
          />
        );
      })}
    </>
  );
}
