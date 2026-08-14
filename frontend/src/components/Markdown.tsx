import React from 'react';
import { parseSections, sectionLines, type SectionName } from '../lib/sections';

// Rendu Markdown minimal et sûr (aucun HTML brut n'est injecté).
// Gabarit « letter » : le contenu est composé à partir des sections structurées
// (::sender … ::) ; sinon, rendu Markdown simple.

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
function SimpleMarkdown({ content }: { content: string }) {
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
  return <div className="rich-body">{elements}</div>;
}

const LETTER_BLOCKS: { key: SectionName; cls: string }[] = [
  { key: 'sender', cls: 'letter-sender' },
  { key: 'recipient', cls: 'letter-recipient' },
  { key: 'date', cls: 'letter-date' },
  { key: 'subject', cls: 'letter-subject' },
  { key: 'body', cls: 'letter-body' },
  { key: 'closing', cls: 'letter-closing' },
  { key: 'signature', cls: 'letter-signature' },
];

function Letter({ content }: { content: string }) {
  const sections = parseSections(content);
  const elements: React.ReactNode[] = [];
  LETTER_BLOCKS.forEach(({ key, cls }) => {
    const lines = sectionLines(sections, key);
    if (lines.length === 0) return;
    elements.push(
      <div key={key} className={cls}>
        {lines.map((l, i) => (
          <p key={i}>{inline(l, `${key}-${i}`)}</p>
        ))}
      </div>
    );
  });
  return <div className="doc-letter">{elements}</div>;
}

export function Markdown({ content, template = 'letter' }: { content: string; template?: string }) {
  const sections = parseSections(content);
  const hasLetterSections = ['sender', 'recipient', 'date', 'subject', 'closing', 'signature'].some(
    (k) => sectionLines(sections, k as SectionName).length > 0
  );
  const isLetter = template === 'letter' && hasLetterSections;
  if (isLetter) return <Letter content={content} />;
  return <SimpleMarkdown content={content} />;
}
