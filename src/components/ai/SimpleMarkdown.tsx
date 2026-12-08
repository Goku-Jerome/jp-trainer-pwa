import { Fragment, type ReactNode } from 'react';

export interface SimpleMarkdownProps {
  text: string;
  className?: string;
}

function renderInline(line: string, keyPrefix: string): ReactNode[] {
  const tokens = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((token, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      return (
        <strong key={key} className="font-semibold text-slate-900">
          {token.slice(2, -2)}
        </strong>
      );
    }
    if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
      return (
        <code
          key={key}
          className="rounded bg-slate-100 px-1 py-0.5 text-xs text-slate-800"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    return <Fragment key={key}>{token}</Fragment>;
  });
}

const HEADING_RE = /^#{1,6}\s+(.*)$/;
const BULLET_RE = /^\s*[-*•]\s+(.*)$/;
const NUMBERED_RE = /^\s*\d+[.)]\s+(.*)$/;

export function SimpleMarkdown({ text, className = '' }: SimpleMarkdownProps) {
  const lines = text.split(/\r?\n/);
  const blocks: ReactNode[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i += 1;
      continue;
    }

    const headingMatch = line.match(HEADING_RE);
    if (headingMatch) {
      blocks.push(
        <p key={`h-${i}`} className="font-semibold text-slate-900">
          {renderInline(headingMatch[1].trim(), `h-${i}`)}
        </p>,
      );
      i += 1;
      continue;
    }

    if (BULLET_RE.test(line)) {
      const items: string[] = [];
      const start = i;
      while (i < lines.length) {
        const match = lines[i].match(BULLET_RE);
        if (!match) break;
        items.push(match[1]);
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${start}`} className="list-disc space-y-1 pl-5">
          {items.map((itemText, idx) => (
            <li key={`li-${start}-${idx}`}>
              {renderInline(itemText, `ul-${start}-${idx}`)}
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    if (NUMBERED_RE.test(line)) {
      const items: string[] = [];
      const start = i;
      while (i < lines.length) {
        const match = lines[i].match(NUMBERED_RE);
        if (!match) break;
        items.push(match[1]);
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${start}`} className="list-decimal space-y-1 pl-5">
          {items.map((itemText, idx) => (
            <li key={`li-${start}-${idx}`}>
              {renderInline(itemText, `ol-${start}-${idx}`)}
            </li>
          ))}
        </ol>,
      );
      continue;
    }

    const paraLines: string[] = [];
    const start = i;
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !HEADING_RE.test(lines[i]) &&
      !BULLET_RE.test(lines[i]) &&
      !NUMBERED_RE.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push(
      <p key={`p-${start}`}>
        {renderInline(paraLines.join(' '), `p-${start}`)}
      </p>,
    );
  }

  return (
    <div
      className={`space-y-2 text-sm leading-relaxed text-slate-700 ${className}`.trim()}
    >
      {blocks}
    </div>
  );
}
