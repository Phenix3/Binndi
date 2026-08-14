export const REGIONS = [
  { code: 'afrique_centrale', name: 'Afrique centrale' },
  { code: 'afrique_ouest', name: 'Afrique de l’Ouest' },
  { code: 'afrique_est', name: 'Afrique de l’Est' },
  { code: 'afrique_nord', name: 'Afrique du Nord' },
  { code: 'afrique_sud', name: 'Afrique australe' },
];

export const AGENT_ROLES: { value: string; label: string }[] = [
  { value: 'writer', label: 'Rédacteur' },
  { value: 'localizer', label: 'Adaptateur régional' },
  { value: 'reviewer', label: 'Correcteur' },
];

export const PROVIDER_TYPES = [
  { value: 'openai', label: 'OpenAI-compatible' },
  { value: 'anthropic', label: 'Anthropic' },
];
