import React from 'react';
import { parseSections, sectionLines, type BlockKind, type SectionName } from '../lib/sections';
import { normalizeTemplateConfig, FONT_CSS } from '../lib/templateConfig';
import type { TemplateConfig } from '../lib/types';

// Rendu Markdown minimal et sûr (aucun HTML brut n'est injecté).
// Gabarit « letter » : le contenu est composé à partir des sections structurées
// (::sender … ::) dans l'ordre défini par la configuration du type de document ;
// sinon, rendu Markdown simple. La police et la taille proviennent de la config.

function inline(text: string, keyBase: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|__[^_]+__|\*[^*]+\*|_[^_]+_|`[^`]+`)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = regex.exec(text)) !== null) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    const token = m[0];
    if (token.startsWith('**') || token.startsWith('__')) {
      parts.push(<strong key={`${keyBase}-${i++}`}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('`')) {
      parts.push(
        <code key={`${keyBase}-${i++}`} className="rounded bg-sand-100 px-1 py-0.5 text-[13px] text-forest-800">
          {token.slice(1, -1)}
        </code>
      );
    } else {
      parts.push(<em key={`${keyBase}-${i++}`}>{token.slice(1, -1)}</em>);
    }
    last = m.index + token.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

// Rendu Markdown simple (gabarit générique ou contenu sans sections).
function SimpleMarkdown({ content, style }: { content: string; style: React.CSSProperties }) {
  const lines = content.split('\n');
  const elements: React.ReactNode[] = [];
  let listType: 'ul' | 'ol' | null = null;
  let listItems: string[] = [];
  let key = 0;

  const flushList = () => {
    if (!listType) return;
    const items = listItems.map((li, idx) => <li key={idx}>{inline(li, `li-${key}-${idx}`)}</li>);
    elements.push(listType === 'ul' ? <ul key={`l-${key}`}>{items}</ul> : <ol key={`l-${key}`}>{items}</ol>);
    listType = null;
    listItems = [];
    key++;
  };

  const pushLine = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed === '' || /^::+[a-z]*\s*$/i.test(trimmed)) {
      elements.push(<div key={key++} className="h-3" />);
      return;
    }
    const h1 = trimmed.match(/^#\s+(.+)/);
    const h2 = trimmed.match(/^##\s+(.+)/);
    const h3 = trimmed.match(/^###\s+(.+)/);
    if (h1) elements.push(<h1 key={key++}>{inline(h1[1], `h1-${key}`)}</h1>);
    else if (h2) elements.push(<h2 key={key++}>{inline(h2[1], `h2-${key}`)}</h2>);
    else if (h3) elements.push(<h3 key={key++}>{inline(h3[1], `h3-${key}`)}</h3>);
    else if (/^\s*---+$/.test(trimmed) || /^\s*___+$/.test(trimmed)) elements.push(<hr key={key++} />);
    else if (trimmed.startsWith('>')) elements.push(<blockquote key={key++}>{inline(trimmed.replace(/^>\s?/, ''), `bq-${key}`)}</blockquote>);
    else elements.push(<p key={key++}>{inline(trimmed, `p-${key}`)}</p>);
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    const ulMatch = line.match(/^[-*•]\s+(.+)$/);
    const olMatch = line.match(/^\d+[.)]\s+(.+)$/);
    if (ulMatch) {
      if (listType !== 'ul') {
        flushList();
        listType = 'ul';
      }
      listItems.push(ulMatch[1]);
      continue;
    }
    if (olMatch) {
      if (listType !== 'ol') {
        flushList();
        listType = 'ol';
      }
      listItems.push(olMatch[1]);
      continue;
    }
    flushList();
    pushLine(line);
  }
  flushList();
  return (
    <div className="rich-body" style={style}>
      {elements}
    </div>
  );
}

const BLOCK_CLASS: Record<BlockKind, string> = {
  sender: 'letter-sender',
  recipient: 'letter-recipient',
  date: 'letter-date',
  subject: 'letter-subject',
  body: 'letter-body',
  closing: 'letter-closing',
  signature: 'letter-signature',
};

function Letter({ content, config }: { content: string; config: TemplateConfig }) {
  const sections = parseSections(content);
  const style: React.CSSProperties = {
    fontFamily: FONT_CSS[config.font.family],
    fontSize: `${config.font.size}pt`,
    lineHeight: config.font.line_height,
  };
  const elements: React.ReactNode[] = [];
  config.block_order.forEach((kind, i) => {
    const lines = sectionLines(sections, kind as SectionName);
    if (lines.length === 0) return;
    elements.push(
      <div key={`${i}-${kind}`} className={BLOCK_CLASS[kind]}>
        {lines.map((l, j) => (
          <p key={j}>{inline(l, `${kind}-${j}`)}</p>
        ))}
      </div>
    );
  });
  return (
    <div className="doc-letter" style={style}>
      {elements}
    </div>
  );
}

export function Markdown({
  content,
  template = 'letter',
  templateConfig,
}: {
  content: string;
  template?: string;
  templateConfig?: unknown;
}) {
  const config = normalizeTemplateConfig(templateConfig, template);
  const sections = parseSections(content);
  const hasLetterSections = ['sender', 'recipient', 'date', 'subject', 'closing', 'signature'].some(
    (k) => sectionLines(sections, k as SectionName).length > 0
  );
  const style: React.CSSProperties = {
    fontFamily: FONT_CSS[config.font.family],
    fontSize: `${config.font.size}pt`,
    lineHeight: config.font.line_height,
  };
  if (template === 'letter' && hasLetterSections) return <Letter content={content} config={config} />;
  return <SimpleMarkdown content={content} style={style} />;
}
