import React from 'react';

// Rendu Markdown minimal et sûr (aucun HTML brut n'est injecté).
// Blocs d'alignement supportés : :::right … ::: et :::center … ::: (consommés, jamais affichés).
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

  // Rend une ligne de contenu « normale » (hors listes et hors blocs d'alignement).
  const pushContentLine = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed === '') {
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

  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trimEnd();
    if (/^:::\s*$/.test(line.trim())) {
      i++; // marqueur de fermeture orphelin : ignoré
      continue;
    }
    const blockStart = line.match(/^:::(right|center)\s*$/);
    if (blockStart) {
      flushList();
      // style inline : .rich-body p impose text-justify, l'alignement doit gagner.
      const align = blockStart[1] === 'center' ? 'center' : 'right';
      const inner: React.ReactNode[] = [];
      const blockKey = key++;
      let ik = 0;
      i++;
      while (i < lines.length) {
        const il = lines[i].trimEnd();
        if (/^:::\s*$/.test(il.trim())) {
          i++;
          break;
        }
        const t = il.trim();
        if (t === '') {
          inner.push(<div key={`b-${blockKey}-${ik++}`} className="h-3" />);
        } else {
          inner.push(<p key={`b-${blockKey}-${ik++}`} style={{ textAlign: align }}>{inline(t, `b-${blockKey}-${ik}`)}</p>);
        }
        i++;
      }
      elements.push(
        <div key={`blk-${blockKey}`} className={align === 'center' ? 'text-center' : 'text-right'}>
          {inner}
        </div>
      );
      continue;
    }

    const ulMatch = line.match(/^[-*•]\s+(.+)$/);
    const olMatch = line.match(/^\d+[.)]\s+(.+)$/);
    if (ulMatch) {
      if (listType !== 'ul') {
        flushList();
        listType = 'ul';
      }
      listItems.push(ulMatch[1]);
      i++;
      continue;
    }
    if (olMatch) {
      if (listType !== 'ol') {
        flushList();
        listType = 'ol';
      }
      listItems.push(olMatch[1]);
      i++;
      continue;
    }
    flushList();
    pushContentLine(line);
    i++;
  }
  flushList();
  return <div className="rich-body">{elements}</div>;
}
