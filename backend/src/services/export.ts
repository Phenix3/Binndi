import { Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType } from 'docx';
import PDFDocument from 'pdfkit';
import type { Document as DocRecord, DocumentType } from '../types.js';

function simpleMarkdownToHtml(md: string): string {
  const escape = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const toHtml = (src: string) => {
    let html = escape(src);
    html = html.replace(/^### (.+)$/gm, '<h3>$1</h3>');
    html = html.replace(/^## (.+)$/gm, '<h2>$1</h2>');
    html = html.replace(/^# (.+)$/gm, '<h1>$1</h1>');
    html = html.replace(/^\s*\*\s+(.+)$/gm, '<li>$1</li>');
    html = html.replace(/^\s*[-–]\s+(.+)$/gm, '<li>$1</li>');
    html = html.replace(/^(\d+)\.\s+(.+)$/gm, '<li>$1. $2</li>');
    html = html.replace(/(<li>.*<\/li>(\s*<li>.*<\/li>)+)/gs, '<ul>$1</ul>');
    html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, '<em>$1</em>');
    html = html.replace(/^(?!<[hlu]|<p|<em|<strong)[^\n]+$/gm, '<p>$&</p>');
    html = html.replace(/\n{2,}/g, '</p><p>').replace(/\n/g, '<br/>');
    return html;
  };

  // Découpe en segments : les blocs :::right / :::center deviennent des <div> alignés,
  // leurs marqueurs sont consommés et n'apparaissent jamais dans le HTML final.
  const segments: { align: 'right' | 'center' | null; body: string[] }[] = [];
  let current: { align: 'right' | 'center' | null; body: string[] } = { align: null, body: [] };
  const flush = () => {
    segments.push(current);
    current = { align: null, body: [] };
  };
  for (const line of md.split('\n')) {
    const open = line.match(/^:::(right|center)\s*$/);
    if (open) {
      if (current.align) flush(); // bloc non fermé : on le clôt par sécurité
      current.align = open[1] as 'right' | 'center';
      continue;
    }
    if (current.align && /^:::\s*$/.test(line.trim())) {
      flush();
      continue;
    }
    current.body.push(line);
  }
  flush();
  return segments
    .map((s) => {
      const body = toHtml(s.body.join('\n'));
      if (!s.align) return body;
      return `<div style="text-align:${s.align}">${body}</div>`;
    })
    .join('');
}

export function toMarkdown(doc: DocRecord): string {
  // Les marqueurs de blocs d'alignement sont internes : on les retire de l'export.
  return (doc.content ?? '')
    .split('\n')
    .filter((l) => !/^:::(right|center)?\s*$/.test(l.trim()))
    .join('\n');
}

export function toHtml(doc: DocRecord, docType: DocumentType, user: { name: string }, settings: { site_name: string }): string {
  const body = doc.content ? simpleMarkdownToHtml(doc.content) : '<p>Document vide.</p>';
  const title = doc.title || docType.name;
  return `<!DOCTYPE html>
<html lang="${doc.language}">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${escapeHtml(title)}</title>
<style>
  body { font-family: Georgia, 'Times New Roman', serif; color: #1a2332; max-width: 760px; margin: 48px auto; padding: 0 24px; line-height: 1.65; font-size: 15px; }
  h1 { font-size: 22px; margin: 8px 0 4px; }
  h2 { font-size: 18px; margin-top: 28px; }
  h3 { font-size: 16px; margin-top: 24px; }
  p { margin: 10px 0; text-align: justify; }
  ul, ol { padding-left: 24px; }
  li { margin: 4px 0; }
  .meta { font-size: 12.5px; color: #6b7280; border-bottom: 1px solid #e5e7eb; padding-bottom: 14px; margin-bottom: 26px; }
  .footer { margin-top: 42px; font-size: 12px; color: #9ca3af; border-top: 1px solid #f0f0f0; padding-top: 10px; }
</style>
</head>
<body>
  <div class="meta">Généré avec ${escapeHtml(settings.site_name)} — ${escapeHtml(docType.name)}${doc.country ? ' · ' + escapeHtml(doc.country) : ''} — le ${escapeHtml(new Date(doc.created_at + 'Z').toLocaleDateString('fr-FR'))}</div>
  ${body}
  <div class="footer">Document généré par ${escapeHtml(user.name)} via ${escapeHtml(settings.site_name)}. ${escapeHtml(String(doc.credits_charged))} crédits consommés.</div>
</body>
</html>`;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export async function toDocxBuffer(doc: DocRecord): Promise<Buffer> {
  const lines = (doc.content ?? '').split('\n');
  const children: Paragraph[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trimEnd();
    const blockStart = line.trim().match(/^:::(right|center)$/);
    if (blockStart) {
      i++;
      const alignment = blockStart[1] === 'center' ? AlignmentType.CENTER : AlignmentType.RIGHT;
      while (i < lines.length) {
        const innerRaw = lines[i].trimEnd();
        if (/^:::\s*$/.test(innerRaw.trim())) {
          i++;
          break;
        }
        const trimmed = innerRaw.trim();
        if (trimmed) {
          children.push(new Paragraph({ children: inlineRuns(trimmed), spacing: { after: 140, line: 340 }, alignment }));
        } else {
          children.push(new Paragraph({ text: '', spacing: { after: 120 } }));
        }
        i++;
      }
      continue;
    }
    if (/^:::\s*$/.test(line.trim())) {
      i++; // marqueur de fermeture orphelin : ignoré
      continue;
    }
    if (!line.trim()) {
      children.push(new Paragraph({ text: '', spacing: { after: 120 } }));
      i++;
      continue;
    }
    const trimmed = line.trim();
    if (trimmed.startsWith('### ')) {
      children.push(new Paragraph({ text: trimmed.slice(4), heading: HeadingLevel.HEADING_3 }));
    } else if (trimmed.startsWith('## ')) {
      children.push(new Paragraph({ text: trimmed.slice(3), heading: HeadingLevel.HEADING_2 }));
    } else if (trimmed.startsWith('# ')) {
      children.push(new Paragraph({ text: trimmed.slice(2), heading: HeadingLevel.HEADING_1 }));
    } else if (/^[-*•]\s+/.test(trimmed)) {
      children.push(new Paragraph({ text: trimmed.replace(/^[-*•]\s+/, ''), bullet: { level: 0 } }));
    } else if (/^\d+\.\s+/.test(trimmed)) {
      children.push(new Paragraph({ text: trimmed.replace(/^\d+\.\s+/, ''), numbering: { reference: 'numbered', level: 0 } }));
    } else {
      const runs = inlineRuns(trimmed);
      children.push(new Paragraph({ children: runs, spacing: { after: 140, line: 340 }, alignment: AlignmentType.JUSTIFIED }));
    }
    i++;
  }
  const docx = new Document({
    numbering: { config: [{ reference: 'numbered', levels: [{ level: 0, format: 'decimal', text: '%1.', alignment: AlignmentType.START }] }] },
    sections: [
      {
        properties: {},
        children,
      },
    ],
  });
  return Buffer.from(await Packer.toBuffer(docx));
}

type Fragment = { text: string; bold?: boolean; italics?: boolean };

export async function toPdfBuffer(
  doc: DocRecord,
  docType: DocumentType,
  user: { name: string },
  site: { site_name: string }
): Promise<Buffer> {
  const siteName = site.site_name || 'AfroDocs';
  const typeName = docType?.name || 'Document';
  const isEn = doc.language === 'en';
  const generatedLabel = isEn ? 'Generated with' : 'Généré via';
  const emptyLabel = isEn ? 'Empty document.' : 'Document vide.';

  const chunks: Buffer[] = [];
  const pdf = new PDFDocument({
    size: 'A4',
    margins: { top: 92, bottom: 78, left: 64, right: 64 },
    info: {
      Title: doc.title || typeName,
      Author: user.name,
      Creator: siteName,
    },
  });
  const finished = new Promise<void>((resolve) => pdf.on('end', () => resolve()));
  pdf.on('data', (c: Buffer) => chunks.push(c));

  let pageNumber = 1;
  function drawChrome() {
    const page = pdf.page;
    const left = page.margins.left;
    const right = page.width - page.margins.right;
    const top = page.margins.top;
    const bottom = page.height - page.margins.bottom;
    const savedY = pdf.y;

    pdf.font('Helvetica-Bold').fontSize(9).fillColor('#374151');
    pdf.text(siteName.toUpperCase(), left, top - 36, { width: right - left, align: 'center', lineBreak: false, height: Infinity });
    pdf.moveTo(left, top - 22).lineTo(right, top - 22).lineWidth(0.8).strokeColor('#d1d5db').stroke();

    pdf.font('Helvetica').fontSize(8).fillColor('#6b7280');
    pdf.text(`${generatedLabel} ${siteName} — ${typeName}`, left, bottom + 16, { width: right - left, align: 'left', lineBreak: false, height: Infinity });
    pdf.text(String(pageNumber), left, bottom + 16, { width: right - left, align: 'right', lineBreak: false, height: Infinity });
    pdf.moveTo(left, bottom + 12).lineTo(right, bottom + 12).lineWidth(0.8).strokeColor('#e5e7eb').stroke();

    pdf.y = savedY;
  }

  pdf.on('pageAdded', () => {
    pageNumber += 1;
    drawChrome();
  });
  drawChrome();

  const left = 64;
  const right = pdf.page.width - 64;
  const bodyWidth = right - left;

  function richFragments(text: string): Fragment[] {
    const fragments: Fragment[] = [];
    const regex = /(\*\*[^*]+\*\*|\*[^*]+\*|_[^_]+_)/g;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text)) !== null) {
      if (m.index > last) fragments.push({ text: text.slice(last, m.index) });
      const token = m[0];
      if (token.startsWith('**')) {
        fragments.push({ text: token.slice(2, -2), bold: true });
      } else {
        fragments.push({ text: token.replace(/^[*_]/, '').replace(/[*_]$/, ''), italics: true });
      }
      last = m.index + token.length;
    }
    if (last < text.length) fragments.push({ text: text.slice(last) });
    return fragments;
  }

  function renderRich(
    fragments: Fragment[],
    opts: { x?: number; y?: number; fontSize: number; color: string; width: number; align?: 'left' | 'center' | 'right' | 'justify'; lineGap?: number }
  ) {
    const n = fragments.length;
    if (opts.x === undefined) pdf.x = left;
    fragments.forEach((f, i) => {
      const isLast = i === n - 1;
      pdf.font(f.bold ? 'Helvetica-Bold' : f.italics ? 'Helvetica-Oblique' : 'Helvetica');
      pdf.fontSize(opts.fontSize).fillColor(opts.color);
      const common = { width: opts.width, align: opts.align, lineGap: opts.lineGap, continued: !isLast };
      if (i === 0 && opts.x !== undefined && opts.y !== undefined) {
        pdf.text(f.text, opts.x, opts.y, common);
      } else {
        pdf.text(f.text, common);
      }
    });
  }

  function renderParagraph(text: string, align: 'left' | 'center' | 'right' | 'justify' = 'justify') {
    pdf.moveDown(0.15);
    renderRich(richFragments(text), { fontSize: 11, color: '#1f2937', width: bodyWidth, align, lineGap: 3 });
    pdf.moveDown(0.4);
  }

  function renderHeading(text: string, level: number) {
    const sizes = { 1: 16, 2: 13.5, 3: 12 } as const;
    pdf.moveDown(level === 1 ? 0.8 : 0.5);
    renderRich(richFragments(text), { fontSize: sizes[level as 1 | 2 | 3], color: '#1f4d3a', width: bodyWidth, lineGap: 2 });
    pdf.moveDown(level === 1 ? 0.3 : 0.15);
  }

  function renderBullet(text: string) {
    pdf.moveDown(0.1);
    const y = pdf.y;
    pdf.font('Helvetica-Bold').fontSize(11).fillColor('#1f4d3a').text('•', left, y, { lineBreak: false });
    renderRich(richFragments(text), { x: left + 14, y, fontSize: 11, color: '#1f2937', width: bodyWidth - 14, align: 'justify', lineGap: 3 });
    pdf.moveDown(0.2);
  }

  function renderNumbered(text: string) {
    const m = /^(\d+)\.\s+(.+)$/.exec(text);
    if (!m) return renderParagraph(text);
    pdf.moveDown(0.1);
    const y = pdf.y;
    pdf.font('Helvetica-Bold').fontSize(11).fillColor('#1f4d3a').text(`${m[1]}.`, left, y, { lineBreak: false });
    renderRich(richFragments(m[2]), { x: left + 20, y, fontSize: 11, color: '#1f2937', width: bodyWidth - 20, align: 'justify', lineGap: 3 });
    pdf.moveDown(0.2);
  }

  const title = doc.title || typeName;
  pdf.font('Helvetica-Bold').fontSize(21).fillColor('#111827').text(title, left, pdf.page.margins.top, {
    width: bodyWidth,
    align: 'left',
  });
  const date = new Date(doc.created_at + 'Z').toLocaleDateString(isEn ? 'en-GB' : 'fr-FR');
  const metaParts = [typeName];
  if (doc.country) metaParts.push(doc.country);
  if (doc.region) metaParts.push(doc.region);
  pdf.moveDown(0.3);
  pdf.font('Helvetica').fontSize(9.5).fillColor('#6b7280').text(`${metaParts.join(' · ')} — ${date}`, {
    width: bodyWidth,
  });
  pdf.moveDown(0.5);
  pdf.moveTo(left, pdf.y).lineTo(right, pdf.y).lineWidth(0.9).strokeColor('#d1d5db').stroke();
  pdf.moveDown(1.1);

  const lines = (doc.content ?? '').split('\n');
  let i = 0;
  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();
    const blockStart = trimmed.match(/^:::(right|center)$/);
    if (blockStart) {
      i++;
      const align = blockStart[1] === 'center' ? 'center' : 'right';
      while (i < lines.length) {
        const innerRaw = lines[i].trimEnd();
        if (/^:::\s*$/.test(innerRaw.trim())) {
          i++;
          break;
        }
        const innerTrimmed = innerRaw.trim();
        if (innerTrimmed) {
          renderParagraph(innerTrimmed, align);
        } else {
          pdf.moveDown(0.35);
        }
        i++;
      }
      continue;
    }
    if (/^:::\s*$/.test(trimmed)) {
      i++; // marqueur de fermeture orphelin : ignoré
      continue;
    }
    if (!trimmed) {
      pdf.moveDown(0.35);
      i++;
      continue;
    }
    if (trimmed.startsWith('### ')) renderHeading(trimmed.slice(4), 3);
    else if (trimmed.startsWith('## ')) renderHeading(trimmed.slice(3), 2);
    else if (trimmed.startsWith('# ')) renderHeading(trimmed.slice(2), 1);
    else if (/^[-*•]\s+/.test(trimmed)) renderBullet(trimmed.replace(/^[-*•]\s+/, ''));
    else if (/^\d+\.\s+/.test(trimmed)) renderNumbered(trimmed);
    else renderParagraph(trimmed);
    i++;
  }

  if (!(doc.content ?? '').trim()) renderParagraph(emptyLabel);

  pdf.end();
  await finished;
  return Buffer.concat(chunks);
}

function inlineRuns(text: string): TextRun[] {
  const runs: TextRun[] = [];
  const regex = /(\*\*[^*]+\*\*|\*[^*]+\*|_[^_]+_)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    if (m.index > last) runs.push(new TextRun({ text: text.slice(last, m.index) }));
    const token = m[0];
    if (token.startsWith('**')) {
      runs.push(new TextRun({ text: token.slice(2, -2), bold: true }));
    } else {
      runs.push(new TextRun({ text: token.replace(/^[*_]/, '').replace(/[*_]$/, ''), italics: true }));
    }
    last = m.index + token.length;
  }
  if (last < text.length) runs.push(new TextRun({ text: text.slice(last) }));
  return runs;
}
