import React, { useMemo } from 'react';
import { renderMarkdown } from '../lib/markdown.js';
import { ChartBlock } from './ChartBlock.jsx';
import { MapBlock } from './MapBlock.jsx';

const VIZ_BLOCK_REGEX = /```(sos-chart|sos-map)\s*\r?\n([\s\S]*?)```/g;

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

      const blockType = match[1];
      const rawJson = match[2].trim();
      try {
        const spec = JSON.parse(rawJson);
        parts.push({ kind: blockType, spec });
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
