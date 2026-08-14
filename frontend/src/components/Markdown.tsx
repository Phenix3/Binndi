import React from 'react';

// Rendu Markdown minimal et sûr (aucun HTML brut n'est injecté).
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

export function Markdown({ content }: { content: string }) {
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

    const h1 = line.match(/^#\s+(.+)/);
    const h2 = line.match(/^##\s+(.+)/);
    const h3 = line.match(/^###\s+(.+)/);
    if (h1) elements.push(<h1 key={key++}>{inline(h1[1], `h1-${key}`)}</h1>);
    else if (h2) elements.push(<h2 key={key++}>{inline(h2[1], `h2-${key}`)}</h2>);
    else if (h3) elements.push(<h3 key={key++}>{inline(h3[1], `h3-${key}`)}</h3>);
    else if (/^\s*---+\s*$/.test(line) || /^\s*___+\s*$/.test(line)) elements.push(<hr key={key++} />);
    else if (line.trim().startsWith('>')) elements.push(<blockquote key={key++}>{inline(line.trim().replace(/^>\s?/, ''), `bq-${key}`)}</blockquote>);
    else if (line.trim() === '') elements.push(<div key={key++} className="h-3" />);
    else elements.push(<p key={key++}>{inline(line.trim(), `p-${key}`)}</p>);
  }
  flushList();
  return <div className="rich-body">{elements}</div>;
}
