import { Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType } from 'docx';
import PDFDocument from 'pdfkit';
import type { Document as DocRecord, DocumentType, TemplateConfig } from '../types.js';
import { parseSections, sectionLines, toCleanMarkdown, type BlockKind } from './sections.js';
import { normalizeTemplateConfig, FONT_MAP, MM_TO_TWIP, MM_TO_PT } from './templateConfig.js';

// ---------- Inline (Markdown -> HTML / runs) ----------

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function inlineToHtml(text: string): string {
  let html = escapeHtml(text);
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, '<em>$1</em>');
  return html;
}

function simpleMarkdownToHtml(md: string): string {
  const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  let html = escape(md);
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
}

// ---------- Gabarits ----------

interface LetterBlock {
  kind: BlockKind;
  lines: string[];
}

/**
 * Construit les blocs de mise en page à partir du contenu généré, du gabarit du type
 * et de sa configuration (ordre vertical configurable).
 * Gabarit « letter » : blocs structurés dans l'ordre défini par `config.block_order`.
 * Autres gabarits (ou contenu sans sections) : un seul bloc `body` avec tout le contenu.
 */
function layoutBlocks(content: string, template: string, config: TemplateConfig): LetterBlock[] {
  if (template !== 'letter') {
    return [{ kind: 'body', lines: toCleanMarkdown(content).split('\n').map((l) => l.trim()).filter(Boolean) }];
  }
  const sections = parseSections(content);
  const blocks: LetterBlock[] = [];
  for (const kind of config.block_order) {
    const lines = sectionLines(sections, kind);
    if (lines.length > 0) blocks.push({ kind, lines });
  }
  if (blocks.length === 0) {
    return [{ kind: 'body', lines: toCleanMarkdown(content).split('\n').map((l) => l.trim()).filter(Boolean) }];
  }
  return blocks;
}

// ---------- Markdown ----------

export function toMarkdown(doc: DocRecord): string {
  // Les marqueurs de sections sont internes : ils ne doivent jamais apparaître à l'export.
  return toCleanMarkdown(doc.content ?? '');
}

// ---------- HTML ----------

const LETTER_HTML_CSS = `
  .letter { max-width: 720px; }
  .letter-sender { text-align: right; margin-bottom: 28px; }
  .letter-sender p, .letter-date p, .letter-signature p { text-align: right; }
  .letter-recipient { margin-bottom: 28px; }
  .letter-recipient p, .letter-closing p { text-align: left; }
  .letter-date { text-align: right; margin-bottom: 22px; }
  .letter-subject { margin-bottom: 24px; }
  .letter-subject p { font-weight: bold; margin: 0; }
  .letter-body p { text-align: justify; margin: 12px 0; }
  .letter-closing { margin-top: 18px; }
  .letter-signature { text-align: right; margin-top: 64px; }
  .letter-sender p, .letter-recipient p, .letter-date p, .letter-closing p, .letter-signature p { margin: 2px 0; line-height: 1.55; }
`;

function letterToHtml(blocks: LetterBlock[]): string {
  const blockClass: Record<BlockKind, string> = {
    sender: 'letter-sender',
    recipient: 'letter-recipient',
    date: 'letter-date',
    subject: 'letter-subject',
    body: 'letter-body',
    closing: 'letter-closing',
    signature: 'letter-signature',
  };
  return blocks
    .map((b) => {
      const paragraphs = b.lines.map((l) => `<p>${inlineToHtml(l)}</p>`).join('\n');
      return `<div class="${blockClass[b.kind]}">\n${paragraphs}\n</div>`;
    })
    .join('\n');
}

export function toHtml(doc: DocRecord, docType: DocumentType, user: { name: string }, settings: { site_name: string }): string {
  const template = docType.template ?? 'letter';
  const config = normalizeTemplateConfig(docType.template_config, template);
  const blocks = layoutBlocks(doc.content ?? '', template, config);
  const isLetter = template === 'letter' && blocks.some((b) => b.kind !== 'body');
  const body = isLetter ? letterToHtml(blocks) : simpleMarkdownToHtml(toCleanMarkdown(doc.content ?? ''));
  const title = doc.title || docType.name;
  const m = config.margins_mm;
  return `<!DOCTYPE html>
<html lang="${doc.language}">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${escapeHtml(title)}</title>
<style>
  @page { size: A4; margin: ${m.top}mm ${m.right}mm ${m.bottom}mm ${m.left}mm; }
  body { font-family: ${FONT_MAP[config.font.family].css}; color: #1a2332; max-width: 760px; margin: 0 auto; padding: 24px; line-height: ${config.font.line_height}; font-size: ${config.font.size}pt; }
  h1 { font-size: 22px; margin: 8px 0 4px; }
  h2 { font-size: 18px; margin-top: 28px; }
  h3 { font-size: 16px; margin-top: 24px; }
  p { margin: 10px 0; }
  ul, ol { padding-left: 24px; }
  li { margin: 4px 0; }
  .meta { font-size: 12.5px; color: #6b7280; border-bottom: 1px solid #e5e7eb; padding-bottom: 14px; margin-bottom: 26px; }
  .footer { margin-top: 42px; font-size: 12px; color: #9ca3af; border-top: 1px solid #f0f0f0; padding-top: 10px; }
${isLetter ? LETTER_HTML_CSS : ''}
</style>
</head>
<body>
  <div class="meta">Généré avec ${escapeHtml(settings.site_name)} — ${escapeHtml(docType.name)}${doc.country ? ' · ' + escapeHtml(doc.country) : ''} — le ${escapeHtml(new Date(doc.created_at + 'Z').toLocaleDateString('fr-FR'))}</div>
  ${body}
  <div class="footer">Document généré par ${escapeHtml(user.name)} via ${escapeHtml(settings.site_name)}. ${escapeHtml(String(doc.credits_charged))} crédits consommés.</div>
</body>
</html>`;
}

// ---------- DOCX ----------

export async function toDocxBuffer(doc: DocRecord, template = 'letter', templateConfig?: unknown): Promise<Buffer> {
  const config = normalizeTemplateConfig(templateConfig, template);
  const blocks = layoutBlocks(doc.content ?? '', template, config);
  const children: Paragraph[] = [];

  const pushBodyLine = (line: string, alignment: (typeof AlignmentType)[keyof typeof AlignmentType]) => {
    const trimmed = line;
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
      children.push(new Paragraph({ children: inlineRuns(trimmed), spacing: { after: 140, line: 340 }, alignment }));
    }
  };

  for (const block of blocks) {
    const alignment =
      block.kind === 'sender' || block.kind === 'date' || block.kind === 'signature'
        ? AlignmentType.RIGHT
        : block.kind === 'body'
          ? AlignmentType.JUSTIFIED
          : AlignmentType.LEFT;
    block.lines.forEach((line, idx) => {
      if (block.kind === 'body') {
        pushBodyLine(line, alignment);
        return;
      }
      let spacing: { before?: number; after: number; line: number };
      if (block.kind === 'signature' && idx === 0) spacing = { before: 640, after: 60, line: 300 };
      else if (block.kind === 'closing' && idx === 0) spacing = { before: 200, after: 60, line: 300 };
      else spacing = { after: 60, line: 300 };
      const runs = block.kind === 'subject' ? [new TextRun({ text: line, bold: true })] : inlineRuns(line);
      children.push(new Paragraph({ children: runs, spacing, alignment }));
    });
  }

  const m = config.margins_mm;
  const docx = new Document({
    styles: {
      default: {
        document: {
          run: { font: FONT_MAP[config.font.family].docx, size: Math.round(config.font.size * 2) }, // size en demi-points
        },
      },
    },
    numbering: {
      config: [{ reference: 'numbered', levels: [{ level: 0, format: 'decimal', text: '%1.', alignment: AlignmentType.START }] }],
    },
    sections: [
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838 }, // A4 (twips)
            margin: {
              top: Math.round(m.top * MM_TO_TWIP),
              bottom: Math.round(m.bottom * MM_TO_TWIP),
              left: Math.round(m.left * MM_TO_TWIP),
              right: Math.round(m.right * MM_TO_TWIP),
            },
          },
        },
        children,
      },
    ],
  });
  return Buffer.from(await Packer.toBuffer(docx));
}

type Fragment = { text: string; bold?: boolean; italics?: boolean };

// ---------- PDF ----------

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

  const config = normalizeTemplateConfig(docType.template_config, docType.template ?? 'letter');
  const PDF_FONT = FONT_MAP[config.font.family].pdf;
  const marginsPt = {
    top: Math.round(config.margins_mm.top * MM_TO_PT),
    bottom: Math.round(config.margins_mm.bottom * MM_TO_PT),
    left: Math.round(config.margins_mm.left * MM_TO_PT),
    right: Math.round(config.margins_mm.right * MM_TO_PT),
  };

  const chunks: Buffer[] = [];
  const pdf = new PDFDocument({
    size: 'A4',
    margins: marginsPt,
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

  const left = marginsPt.left;
  const right = pdf.page.width - marginsPt.right;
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
      pdf.font(f.bold ? PDF_FONT.bold : f.italics ? PDF_FONT.italic : PDF_FONT.regular);
      pdf.fontSize(opts.fontSize).fillColor(opts.color);
      const common = { width: opts.width, align: opts.align, lineGap: opts.lineGap, continued: !isLast };
      if (i === 0 && opts.x !== undefined && opts.y !== undefined) {
        pdf.text(f.text, opts.x, opts.y, common);
      } else {
        pdf.text(f.text, common);
      }
    });
  }

  function renderParagraph(text: string, align: 'left' | 'center' | 'right' | 'justify' = 'justify', lead = 0.15, trail = 0.4) {
    pdf.moveDown(lead);
    renderRich(richFragments(text), { fontSize: config.font.size, color: '#1f2937', width: bodyWidth, align, lineGap: 3 });
    pdf.moveDown(trail);
  }

  function renderHeading(text: string, level: number) {
    const base = config.font.size;
    const sizes = { 1: base + 4, 2: base + 2, 3: base + 0.5 } as const;
    pdf.moveDown(level === 1 ? 0.8 : 0.5);
    renderRich(richFragments(text), { fontSize: sizes[level as 1 | 2 | 3], color: '#1f4d3a', width: bodyWidth, lineGap: 2 });
    pdf.moveDown(level === 1 ? 0.3 : 0.15);
  }

  function renderBullet(text: string) {
    pdf.moveDown(0.1);
    const y = pdf.y;
    pdf.font(PDF_FONT.bold).fontSize(config.font.size).fillColor('#1f4d3a').text('•', left, y, { lineBreak: false });
    renderRich(richFragments(text), { x: left + 14, y, fontSize: config.font.size, color: '#1f2937', width: bodyWidth - 14, align: 'justify', lineGap: 3 });
    pdf.moveDown(0.2);
  }

  function renderNumbered(text: string) {
    const m = /^(\d+)\.\s+(.+)$/.exec(text);
    if (!m) return renderParagraph(text);
    pdf.moveDown(0.1);
    const y = pdf.y;
    pdf.font(PDF_FONT.bold).fontSize(config.font.size).fillColor('#1f4d3a').text(`${m[1]}.`, left, y, { lineBreak: false });
    renderRich(richFragments(m[2]), { x: left + 20, y, fontSize: config.font.size, color: '#1f2937', width: bodyWidth - 20, align: 'justify', lineGap: 3 });
    pdf.moveDown(0.2);
  }

  function renderBodyLine(line: string) {
    const trimmed = line.trim();
    if (trimmed.startsWith('### ')) renderHeading(trimmed.slice(4), 3);
    else if (trimmed.startsWith('## ')) renderHeading(trimmed.slice(3), 2);
    else if (trimmed.startsWith('# ')) renderHeading(trimmed.slice(2), 1);
    else if (/^[-*•]\s+/.test(trimmed)) renderBullet(trimmed.replace(/^[-*•]\s+/, ''));
    else if (/^\d+\.\s+/.test(trimmed)) renderNumbered(trimmed);
    else renderParagraph(trimmed);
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

  const blocks = layoutBlocks(doc.content ?? '', docType.template ?? 'letter', config);
  for (const block of blocks) {
    const align: 'left' | 'center' | 'right' | 'justify' =
      block.kind === 'sender' || block.kind === 'date' || block.kind === 'signature'
        ? 'right'
        : block.kind === 'body'
          ? 'justify'
          : 'left';
    const lead = block.kind === 'body' ? 0.15 : 0.04;
    const trail = block.kind === 'body' ? 0.4 : 0.12;
    block.lines.forEach((line, idx) => {
      if (block.kind === 'body') {
        renderBodyLine(line);
        return;
      }
      if (block.kind === 'signature' && idx === 0) pdf.moveDown(1.6);
      if (block.kind === 'closing' && idx === 0) pdf.moveDown(0.5);
      if (block.kind === 'subject') {
        pdf.moveDown(lead);
        renderRich([{ text: line, bold: true }], { fontSize: config.font.size, color: '#1f2937', width: bodyWidth, align: 'left', lineGap: 3 });
        pdf.moveDown(trail);
      } else {
        renderParagraph(line, align, lead, trail);
      }
    });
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
