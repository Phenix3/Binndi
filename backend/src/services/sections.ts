export type SectionName = 'title' | 'sender' | 'recipient' | 'date' | 'subject' | 'body' | 'closing' | 'signature';

export type BlockKind = 'sender' | 'recipient' | 'date' | 'subject' | 'body' | 'closing' | 'signature';

export const BLOCK_KINDS: BlockKind[] = ['sender', 'recipient', 'date', 'subject', 'body', 'closing', 'signature'];

export const isBlockKind = (v: unknown): v is BlockKind => BLOCK_KINDS.includes(v as BlockKind);

export type DocSections = Partial<Record<SectionName, string[]>>;

const SECTION_NAMES: SectionName[] = ['title', 'sender', 'recipient', 'date', 'subject', 'body', 'closing', 'signature'];

/**
 * Découpe le contenu généré en sections délimitées par ::nom (ouverture) et :: (fermeture),
 * chacune sur sa propre ligne.
 *
 * - Si aucun marqueur de section n'est présent, tout le contenu est placé dans `body`
 *   (repli pour les contenus libres ou les modèles génériques).
 * - Les lignes hors de toute section sont ignorées (bruit éventuel du modèle).
 */
export function parseSections(content: string): DocSections {
  const hasMarker = /^::[a-z]+\s*$/im.test(content);
  if (!hasMarker) return { body: content.split('\n') };

  const sections: DocSections = {};
  let current: SectionName | null = null;
  for (const raw of content.split('\n')) {
    const line = raw.trim();
    const open = line.match(/^::([a-z]+)\s*$/i);
    if (open) {
      const name = open[1].toLowerCase() as SectionName;
      current = SECTION_NAMES.includes(name) ? name : null;
      if (current && !sections[current]) sections[current] = [];
      continue;
    }
    if (/^::+\s*$/.test(line)) {
      current = null;
      continue;
    }
    if (current) sections[current]!.push(raw);
  }
  return sections;
}

/** Renvoie les lignes non vides d'une section. */
export function sectionLines(sections: DocSections, name: SectionName): string[] {
  return (sections[name] ?? []).map((l) => l.trim()).filter(Boolean);
}

/**
 * Version Markdown « propre » du contenu : marqueurs de sections et blocs d'alignement
 * retirés, pour l'export Markdown ou le rendu générique.
 */
export function toCleanMarkdown(content: string): string {
  return content
    .split('\n')
    .filter((l) => !/^::+[a-z]*\s*$/i.test(l.trim()))
    .join('\n');
}
