// Miroir frontend du parseur backend (backend/src/services/sections.ts) — garder les deux en phase.

export type SectionName = 'title' | 'sender' | 'recipient' | 'date' | 'subject' | 'body' | 'closing' | 'signature';

export type BlockKind = 'sender' | 'recipient' | 'date' | 'subject' | 'body' | 'closing' | 'signature';

export const BLOCK_KINDS: BlockKind[] = ['sender', 'recipient', 'date', 'subject', 'body', 'closing', 'signature'];

export const isBlockKind = (v: unknown): v is BlockKind => BLOCK_KINDS.includes(v as BlockKind);

export type DocSections = Partial<Record<SectionName, string[]>>;

const SECTION_NAMES: SectionName[] = ['title', 'sender', 'recipient', 'date', 'subject', 'body', 'closing', 'signature'];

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

export function sectionLines(sections: DocSections, name: SectionName): string[] {
  return (sections[name] ?? []).map((l) => l.trim()).filter(Boolean);
}
