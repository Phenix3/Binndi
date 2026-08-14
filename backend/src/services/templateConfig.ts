import type { FontFamily, TemplateConfig } from '../types.js';
import { isBlockKind, type BlockKind } from './sections.js';

/** Préréglages d'ordre vertical des blocs pour le gabarit lettre. */
export const PRESET_ORDERS: Record<string, BlockKind[]> = {
  date_top: ['sender', 'recipient', 'date', 'subject', 'body', 'closing', 'signature'],
  date_bottom: ['sender', 'recipient', 'subject', 'body', 'closing', 'date', 'signature'],
};

export const DEFAULT_TEMPLATE_CONFIG: Record<string, TemplateConfig> = {
  letter: {
    font: { family: 'serif', size: 12, line_height: 1.6 },
    block_order: PRESET_ORDERS.date_bottom,
    margins_mm: { top: 25, bottom: 25, left: 22, right: 22 },
  },
  generic: {
    font: { family: 'serif', size: 12, line_height: 1.6 },
    block_order: ['body'],
    margins_mm: { top: 25, bottom: 25, left: 22, right: 22 },
  },
};

function clampNum(v: unknown, fallback: number, min: number, max: number): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : fallback;
}

/** Fusionne une config brute (JSON de la base ou payload admin) avec les défauts du gabarit. */
export function normalizeTemplateConfig(raw: unknown, template: string): TemplateConfig {
  const base = DEFAULT_TEMPLATE_CONFIG[template] ?? DEFAULT_TEMPLATE_CONFIG.generic;
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<TemplateConfig>;
  const font = (r.font && typeof r.font === 'object' ? r.font : {}) as Partial<TemplateConfig['font']>;
  const margins = (r.margins_mm && typeof r.margins_mm === 'object' ? r.margins_mm : {}) as Partial<TemplateConfig['margins_mm']>;
  const family: FontFamily = font.family === 'sans' ? 'sans' : 'serif';
  const order = Array.isArray(r.block_order) ? r.block_order.filter(isBlockKind) : [];
  // Le gabarit générique s'affiche en Markdown libre : un seul bloc « body ».
  // Pour une lettre, un ordre réduit à un seul bloc est dégénéré → défauts du gabarit.
  const block_order: BlockKind[] =
    template === 'generic' ? ['body'] : order.length > 1 ? order : base.block_order;
  return {
    font: {
      family,
      size: clampNum(font.size, base.font.size, 8, 24),
      line_height: clampNum(font.line_height, base.font.line_height, 1, 2.5),
    },
    block_order,
    margins_mm: {
      top: clampNum(margins.top, base.margins_mm.top, 5, 60),
      bottom: clampNum(margins.bottom, base.margins_mm.bottom, 5, 60),
      left: clampNum(margins.left, base.margins_mm.left, 5, 60),
      right: clampNum(margins.right, base.margins_mm.right, 5, 60),
    },
  };
}

/** Mappage des familles de police vers chaque rendu. */
export const FONT_MAP: Record<
  FontFamily,
  { css: string; docx: string; pdf: { regular: string; bold: string; italic: string } }
> = {
  serif: {
    css: `Georgia, 'Times New Roman', Times, serif`,
    docx: 'Times New Roman',
    pdf: { regular: 'Times-Roman', bold: 'Times-Bold', italic: 'Times-Italic' },
  },
  sans: {
    css: `'Manrope', Arial, Helvetica, sans-serif`,
    docx: 'Arial',
    pdf: { regular: 'Helvetica', bold: 'Helvetica-Bold', italic: 'Helvetica-Oblique' },
  },
};

/** Conversions d'unités. */
export const MM_TO_TWIP = 56.6929; // 1 mm = 56,69 twips (DOCX)
export const MM_TO_PT = 2.83465; // 1 mm = 2,83 points (PDF)
