/**
 * Vérification des mises en page (template_config) des types de documents préchargés :
 * génère un PDF et un DOCX de test pour chaque type actif, puis contrôle
 * police, taille, marges et ordre des blocs dans les fichiers produits.
 *
 * Usage : npx tsx scripts/verifyTemplateExports.ts
 * Sortie : backend/data/export-test/<slug>.{pdf,docx}
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { db } from '../src/db.js';
import { normalizeTemplateConfig, FONT_MAP, MM_TO_TWIP } from '../src/services/templateConfig.js';
import { toDocxBuffer, toPdfBuffer } from '../src/services/export.js';
import type { DocumentType, Document as DocRecord } from '../src/types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(__dirname, '..', 'data', 'export-test');

// Marqueurs uniques injectés dans chaque bloc pour vérifier l'ordre vertical.
const MARKERS = {
  sender: 'EXPEDITEUR-AMINATA',
  recipient: 'DESTINATAIRE-ORG',
  date: 'DATE-FAIT-A-DOUALA',
  subject: 'OBJET-TEST',
  body: 'CORPS-TEXTE',
  closing: 'POLITESSE-HAUTE-CONSIDERATION',
  signature: 'SIGNATURE-AMINATA',
} as const;

function loadDocTypes(): DocumentType[] {
  const rows = db.prepare('SELECT * FROM document_types WHERE is_active = 1 ORDER BY id').all() as Record<string, unknown>[];
  return rows.map((row) => ({
    ...row,
    regions: JSON.parse(String(row.regions)),
    countries: JSON.parse(String(row.countries)),
    fields: JSON.parse(String(row.fields)),
    template_config: normalizeTemplateConfig(JSON.parse(String(row.template_config ?? '{}')), String(row.template ?? 'letter')),
  })) as unknown as DocumentType[];
}

function buildContent(dt: DocumentType): string {
  const tag = (name: keyof typeof MARKERS, lines: string[]) => `::${name}\n${lines.join('\n')}\n::`;
  return [
    tag('sender', [`${MARKERS.sender} — Aminata Diallo`, '12 rue de la Paix', 'Douala, Cameroun', '+237 6 00 00 00 00', 'amina.diallo@gmail.com']),
    tag('recipient', [`${MARKERS.recipient} — À l’attention de Madame la Directrice`, '[Organisation]', 'Yaoundé, Cameroun']),
    tag('date', [`${MARKERS.date} — Fait à Douala, le 14 août 2026`]),
    tag('subject', [`${MARKERS.subject} — ${dt.name}`]),
    tag('body', [
      `${MARKERS.body} — Je soussignée, Aminata Diallo, ai l’honneur de vous adresser la présente demande concernant ${dt.name}.`,
      'Vous trouverez ci-joint les informations nécessaires à son traitement.',
      'Je vous remercie de l’attention que vous voudrez bien porter à cette demande.',
    ]),
    tag('closing', [`${MARKERS.closing} — Je vous prie d’agréer, Madame, Monsieur, l’expression de ma haute considération.`]),
    tag('signature', [`${MARKERS.signature} — Aminata Diallo`]),
  ].join('\n');
}

function buildDoc(dt: DocumentType): DocRecord {
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  return {
    id: 0,
    user_id: 0,
    document_type_id: dt.id,
    title: `Test ${dt.name}`,
    country: 'Cameroun',
    region: 'littoral',
    data: {},
    status: 'generated',
    content: buildContent(dt),
    language: 'fr',
    credits_charged: dt.credits_cost,
    error: null,
    created_at: now,
    updated_at: now,
  };
}

function unzipText(file: string, entry: string): string {
  return execFileSync('unzip', ['-p', file, entry], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

function verifyPdf(buffer: Buffer, dt: DocumentType): string[] {
  const fails: string[] = [];
  if (!buffer.subarray(0, 5).toString('latin1').startsWith('%PDF')) fails.push('en-tête %PDF absent');
  if (buffer.length < 1000) fails.push(`taille suspecte (${buffer.length} octets)`);
  if (!buffer.includes(Buffer.from('[0 0 595.28 841.89]'))) fails.push('MediaBox A4 absent');
  const family = dt.template_config.font.family;
  const expected = FONT_MAP[family].pdf.regular; // Times-Roman | Helvetica
  if (!buffer.includes(Buffer.from(`/BaseFont /${expected}`))) {
    fails.push(`police de base /${expected} absente`);
  }
  return fails;
}

function verifyDocx(file: string, dt: DocumentType): string[] {
  const fails: string[] = [];
  const cfg = dt.template_config;

  // Marges (twips) dans document.xml
  const docXml = unzipText(file, 'word/document.xml');
  const pgMar = /<w:pgMar[^>]*\/>/.exec(docXml)?.[0];
  if (!pgMar) {
    fails.push('pgMar absent');
  } else {
    const vals: Record<string, number> = {};
    for (const k of ['top', 'bottom', 'left', 'right'] as const) {
      const m = new RegExp(`w:${k}="(\\d+)"`).exec(pgMar);
      vals[k] = m ? Number(m[1]) : NaN;
    }
    const expected: Record<string, number> = {
      top: Math.round(cfg.margins_mm.top * MM_TO_TWIP),
      bottom: Math.round(cfg.margins_mm.bottom * MM_TO_TWIP),
      left: Math.round(cfg.margins_mm.left * MM_TO_TWIP),
      right: Math.round(cfg.margins_mm.right * MM_TO_TWIP),
    };
    for (const k of ['top', 'bottom', 'left', 'right'] as const) {
      if (vals[k] !== expected[k]) fails.push(`marge ${k}: ${vals[k]} twips attendu ${expected[k]}`);
    }
  }

  // Police et taille dans styles.xml (docDefaults)
  const stylesXml = unzipText(file, 'word/styles.xml');
  const font = FONT_MAP[cfg.font.family].docx;
  if (!stylesXml.includes(`w:ascii="${font}"`)) fails.push(`police ${font} absente de styles.xml`);
  const sz = Math.round(cfg.font.size * 2);
  if (!stylesXml.includes(`<w:sz w:val="${sz}"/>`)) fails.push(`taille demi-points ${sz} absente de styles.xml`);

  // Ordre des blocs : concaténation des runs, puis position des marqueurs
  const text = [...docXml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((m) => m[1]).join('');
  const order = cfg.block_order;
  let last = -1;
  for (const kind of order) {
    const idx = text.indexOf(MARKERS[kind]);
    if (idx < 0) {
      fails.push(`bloc ${kind} absent du DOCX`);
    } else if (idx < last) {
      fails.push(`ordre des blocs : ${kind} avant ${order[order.indexOf(kind) - 1]}`);
    } else {
      last = idx;
    }
  }
  return fails;
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const types = loadDocTypes();
  if (types.length === 0) {
    console.error('Aucun type de document actif en base.');
    process.exit(1);
  }
  const user = { name: 'Testeur' };
  const site = { site_name: 'AfroDocs' };

  let total = 0;
  let failed = 0;
  for (const dt of types) {
    const doc = buildDoc(dt);
    const base = path.join(OUT_DIR, dt.slug);
    const pdfPath = `${base}.pdf`;
    const docxPath = `${base}.docx`;

    const pdfBuf = await toPdfBuffer(doc, dt, user, site);
    fs.writeFileSync(pdfPath, pdfBuf);
    const docxBuf = await toDocxBuffer(doc, dt.template ?? 'letter', dt.template_config);
    fs.writeFileSync(docxPath, docxBuf);

    const pdfFails = verifyPdf(pdfBuf, dt);
    const docxFails = verifyDocx(docxPath, dt);
    const fails = [...pdfFails, ...docxFails];
    total += 1;
    if (fails.length > 0) failed += 1;

    const status = fails.length === 0 ? 'OK ' : 'FAIL';
    console.log(`[${status}] ${dt.slug.padEnd(28)} ${dt.template_config.font.family.padEnd(5)} ${String(dt.template_config.font.size).padStart(2)}pt lh${dt.template_config.font.line_height} marges ${dt.template_config.margins_mm.top}/${dt.template_config.margins_mm.bottom}/${dt.template_config.margins_mm.left}/${dt.template_config.margins_mm.right}mm`);
    for (const f of fails) console.log(`        └ ${f}`);
  }
  console.log(`\n${total - failed}/${total} types conformes. Sorties : ${OUT_DIR}`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
