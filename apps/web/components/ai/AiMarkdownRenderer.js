'use client';

import Link from 'next/link';

export function sanitizeMarkdownHref(rawHref) {
  const href = String(rawHref || '').trim();
  if (!href) return null;
  if (/[\u0000-\u001f\u007f]/.test(href)) return null;
  if (href.startsWith('/') && !href.startsWith('//') && !href.startsWith('/\\')) {
    return href;
  }
  try {
    const parsed = new URL(href);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

// Balance unclosed ** or ` tokens during live word-by-word streaming so raw syntax never flickers
export function normalizeStreamingInlineText(raw = '') {
  let text = String(raw || '');
  const boldCount = (text.match(/\*\*/g) || []).length;
  if (boldCount % 2 === 1) {
    text += '**';
  }
  const codeCount = (text.match(/`/g) || []).length;
  if (codeCount % 2 === 1) {
    text += '`';
  }
  return text;
}

export function renderInlineFormatting(rawText, keyPrefix = 'inline') {
  if (!rawText) return null;
  const text = normalizeStreamingInlineText(rawText);
  const pattern = /(\[[^\]]+\]\([^)]+\)|`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g;
  const parts = String(text).split(pattern);

  return parts.map((part, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (!part) return null;

    if (part.startsWith('[') && part.includes('](') && part.endsWith(')')) {
      const match = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (match) {
        const safeHref = sanitizeMarkdownHref(match[2]);
        if (!safeHref) {
          return <span key={key}>{match[1]}</span>;
        }
        const isExternal = safeHref.startsWith('http://') || safeHref.startsWith('https://');
        if (isExternal) {
          return (
            <a
              key={key}
              href={safeHref}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium underline underline-offset-2 hover:opacity-80 transition-opacity"
            >
              {match[1]}
            </a>
          );
        }
        return (
          <Link
            key={key}
            href={safeHref}
            className="font-medium underline underline-offset-2 hover:opacity-80 transition-opacity"
          >
            {match[1]}
          </Link>
        );
      }
    }

    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={key}
          className="px-1.5 py-0.5 mx-0.5 rounded-md bg-surface border border-border font-mono text-[11px] text-ink"
        >
          {part.slice(1, -1)}
        </code>
      );
    }

    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={key} className="font-semibold text-ink">
          {part.slice(2, -2)}
        </strong>
      );
    }

    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <em key={key} className="italic text-secondary">
          {part.slice(1, -1)}
        </em>
      );
    }

    return <span key={key}>{part}</span>;
  });
}

export function StreamingCursor() {
  return (
    <span
      aria-hidden="true"
      className="inline-block w-[6px] h-[13px] ml-1 align-middle bg-ink animate-pulse rounded-[1px]"
    />
  );
}

export function renderRichMarkdown(markdownText = '', isStreaming = false) {
  const lines = String(markdownText || '').split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // 1. Markdown Table block (starts with | and next line is | --- |)
    if (
      trimmed.startsWith('|') &&
      i + 1 < lines.length &&
      lines[i + 1].trim().startsWith('|') &&
      lines[i + 1].includes('---')
    ) {
      const cleanHeader = trimmed.endsWith('|') ? trimmed.slice(1, -1) : trimmed.slice(1);
      const headerCells = cleanHeader.split('|').map((c) => c.trim());
      i += 2;
      const bodyRows = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        const rowTrim = lines[i].trim();
        const cleanRow = rowTrim.endsWith('|') ? rowTrim.slice(1, -1) : rowTrim.slice(1);
        const rowCells = cleanRow.split('|').map((c) => c.trim());
        bodyRows.push(rowCells);
        i += 1;
      }

      blocks.push(
        <div
          key={`tbl-${i}`}
          className="my-2 overflow-x-auto rounded-xl border border-border bg-surface"
        >
          <table className="w-full text-left border-collapse text-[11px]">
            <thead>
              <tr className="border-b border-border bg-canvas">
                {headerCells.map((hCell, cIdx) => (
                  <th
                    key={`th-${cIdx}`}
                    className="px-2.5 py-2 font-semibold text-ink whitespace-nowrap"
                  >
                    {renderInlineFormatting(hCell, `th-${i}-${cIdx}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {bodyRows.map((row, rIdx) => (
                <tr key={`tr-${rIdx}`} className="hover:bg-canvas/50 transition-colors">
                  {row.map((cell, cIdx) => (
                    <td key={`td-${rIdx}-${cIdx}`} className="px-2.5 py-1.5 text-ink align-top">
                      {renderInlineFormatting(cell, `td-${i}-${rIdx}-${cIdx}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Skip partial table header line while waiting for separator line during streaming
    if (isStreaming && trimmed.startsWith('|') && i === lines.length - 1) {
      i += 1;
      continue;
    }

    // 2. Headings (### or ####)
    if (trimmed.startsWith('### ')) {
      const isLast = isStreaming && i === lines.length - 1;
      blocks.push(
        <h4
          key={`h3-${i}`}
          className="text-[13px] font-semibold text-ink tracking-tight pt-1 pb-0.5"
        >
          {renderInlineFormatting(trimmed.slice(4), `h3-${i}`)}
          {isLast && <StreamingCursor />}
        </h4>
      );
      i += 1;
      continue;
    }

    if (trimmed.startsWith('#### ')) {
      const isLast = isStreaming && i === lines.length - 1;
      blocks.push(
        <h5
          key={`h4-${i}`}
          className="text-[11.5px] font-semibold uppercase tracking-wider text-secondary pt-1"
        >
          {renderInlineFormatting(trimmed.slice(5), `h4-${i}`)}
          {isLast && <StreamingCursor />}
        </h5>
      );
      i += 1;
      continue;
    }

    // 3. Blockquote / Callout (> ...)
    if (trimmed.startsWith('> ')) {
      const isLast = isStreaming && i === lines.length - 1;
      blocks.push(
        <div
          key={`quote-${i}`}
          className="my-1.5 p-2.5 rounded-xl bg-surface border border-border text-[11.5px] text-ink leading-relaxed"
        >
          {renderInlineFormatting(trimmed.slice(2), `quote-${i}`)}
          {isLast && <StreamingCursor />}
        </div>
      );
      i += 1;
      continue;
    }

    // 4. Unordered or Ordered List items
    if (/^(\d+\.|-|•)\s+/.test(trimmed)) {
      const listItems = [];
      while (i < lines.length) {
        const curRaw = lines[i];
        const curTrim = curRaw.trim();
        if (!curTrim) break;
        if (/^(\d+\.|-|•)\s+/.test(curTrim)) {
          const isSubItem = /^\s{2,}(-|•)\s+/.test(curRaw);
          const cleanItem = curTrim.replace(/^(\d+\.|-|•)\s+/, '');
          listItems.push({ text: cleanItem, isSubItem, lineIdx: i });
          i += 1;
        } else {
          break;
        }
      }

      blocks.push(
        <ul key={`list-${i}`} className="space-y-1.5 my-1">
          {listItems.map((item, idx) => {
            const isLastItem =
              isStreaming && idx === listItems.length - 1 && item.lineIdx === lines.length - 1;
            return (
              <li
                key={`li-${item.lineIdx}`}
                className={`flex items-start gap-2 text-[12.5px] leading-relaxed ${
                  item.isSubItem ? 'pl-4 text-[11.5px] text-secondary' : 'text-ink'
                }`}
              >
                <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-ink/50 shrink-0" />
                <div className="flex-1 min-w-0">
                  {renderInlineFormatting(item.text, `li-${item.lineIdx}`)}
                  {isLastItem && <StreamingCursor />}
                </div>
              </li>
            );
          })}
        </ul>
      );
      continue;
    }

    // 5. Standard paragraph
    const isLast = isStreaming && i === lines.length - 1;
    blocks.push(
      <p key={`p-${i}`} className="text-[12.5px] text-ink leading-relaxed">
        {renderInlineFormatting(trimmed, `p-${i}`)}
        {isLast && <StreamingCursor />}
      </p>
    );
    i += 1;
  }

  return <div className="space-y-2">{blocks}</div>;
}
