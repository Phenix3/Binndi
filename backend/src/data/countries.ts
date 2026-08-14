export interface Country {
  name: string;
  region: string;
  language: string;
  currency_code: string;
}

export interface Region {
  code: string;
  name: string;
  description: string;
}

export const REGIONS: Region[] = [
  { code: 'afrique_centrale', name: 'Afrique centrale', description: 'Cameroun, Gabon, Congo, Tchad, RCA, RD Congo, Guinée équatoriale, Sao Tomé' },
  { code: 'afrique_ouest', name: 'Afrique de l’Ouest', description: 'Sénégal, Côte d’Ivoire, Mali, Niger, Burkina Faso, Bénin, Togo, Guinée, Ghana, Nigéria' },
  { code: 'afrique_est', name: 'Afrique de l’Est', description: 'Kenya, Tanzanie, Ouganda, Rwanda, Burundi, Éthiopie, Soudan, Madagascar' },
  { code: 'afrique_nord', name: 'Afrique du Nord', description: 'Maroc, Algérie, Tunisie, Libye, Égypte, Mauritanie' },
  { code: 'afrique_sud', name: 'Afrique australe', description: 'Afrique du Sud, Angola, Mozambique, Zambie, Zimbabwe, Namibie, Botswana' },
];

export const COUNTRIES: Country[] = [
  // Afrique centrale
  { name: 'Cameroun', region: 'afrique_centrale', language: 'Français / Anglais', currency_code: 'XAF' },
  { name: 'Gabon', region: 'afrique_centrale', language: 'Français', currency_code: 'XAF' },
  { name: 'Congo', region: 'afrique_centrale', language: 'Français', currency_code: 'XAF' },
  { name: 'République démocratique du Congo', region: 'afrique_centrale', language: 'Français', currency_code: 'CDF' },
  { name: 'Tchad', region: 'afrique_centrale', language: 'Français / Arabe', currency_code: 'XAF' },
  { name: 'République centrafricaine', region: 'afrique_centrale', language: 'Français / Sango', currency_code: 'XAF' },
  { name: 'Guinée équatoriale', region: 'afrique_centrale', language: 'Espagnol / Français', currency_code: 'XAF' },
  { name: 'Sao Tomé-et-Principe', region: 'afrique_centrale', language: 'Portugais', currency_code: 'STN' },
  // Afrique de l'Ouest
  { name: 'Sénégal', region: 'afrique_ouest', language: 'Français', currency_code: 'XOF' },
  { name: 'Côte d’Ivoire', region: 'afrique_ouest', language: 'Français', currency_code: 'XOF' },
  { name: 'Mali', region: 'afrique_ouest', language: 'Français', currency_code: 'XOF' },
  { name: 'Niger', region: 'afrique_ouest', language: 'Français', currency_code: 'XOF' },
  { name: 'Burkina Faso', region: 'afrique_ouest', language: 'Français', currency_code: 'XOF' },
  { name: 'Bénin', region: 'afrique_ouest', language: 'Français', currency_code: 'XOF' },
  { name: 'Togo', region: 'afrique_ouest', language: 'Français', currency_code: 'XOF' },
  { name: 'Guinée', region: 'afrique_ouest', language: 'Français', currency_code: 'GNF' },
  { name: 'Guinée-Bissau', region: 'afrique_ouest', language: 'Portugais', currency_code: 'XOF' },
  { name: 'Ghana', region: 'afrique_ouest', language: 'Anglais', currency_code: 'GHS' },
  { name: 'Nigéria', region: 'afrique_ouest', language: 'Anglais', currency_code: 'NGN' },
  { name: 'Sierra Leone', region: 'afrique_ouest', language: 'Anglais', currency_code: 'SLE' },
  { name: 'Liberia', region: 'afrique_ouest', language: 'Anglais', currency_code: 'LRD' },
  // Afrique de l'Est
  { name: 'Kenya', region: 'afrique_est', language: 'Anglais / Swahili', currency_code: 'KES' },
  { name: 'Tanzanie', region: 'afrique_est', language: 'Swahili / Anglais', currency_code: 'TZS' },
  { name: 'Ouganda', region: 'afrique_est', language: 'Anglais', currency_code: 'UGX' },
  { name: 'Rwanda', region: 'afrique_est', language: 'Kinyarwanda / Français / Anglais', currency_code: 'RWF' },
  { name: 'Burundi', region: 'afrique_est', language: 'Kirundi / Français', currency_code: 'BIF' },
  { name: 'Éthiopie', region: 'afrique_est', language: 'Amharique', currency_code: 'ETB' },
  { name: 'Djibouti', region: 'afrique_est', language: 'Français / Arabe', currency_code: 'DJF' },
  { name: 'Soudan', region: 'afrique_est', language: 'Arabe / Anglais', currency_code: 'SDG' },
  { name: 'Somalie', region: 'afrique_est', language: 'Somali / Arabe', currency_code: 'SOS' },
  { name: 'Madagascar', region: 'afrique_est', language: 'Malgache / Français', currency_code: 'MGA' },
  // Afrique du Nord
  { name: 'Maroc', region: 'afrique_nord', language: 'Arabe / Français', currency_code: 'MAD' },
  { name: 'Algérie', region: 'afrique_nord', language: 'Arabe / Français', currency_code: 'DZD' },
  { name: 'Tunisie', region: 'afrique_nord', language: 'Arabe / Français', currency_code: 'TND' },
  { name: 'Libye', region: 'afrique_nord', language: 'Arabe', currency_code: 'LYD' },
  { name: 'Égypte', region: 'afrique_nord', language: 'Arabe', currency_code: 'EGP' },
  { name: 'Mauritanie', region: 'afrique_nord', language: 'Arabe / Français', currency_code: 'MRU' },
  // Afrique australe
  { name: 'Afrique du Sud', region: 'afrique_sud', language: 'Anglais', currency_code: 'ZAR' },
  { name: 'Angola', region: 'afrique_sud', language: 'Portugais', currency_code: 'AOA' },
  { name: 'Mozambique', region: 'afrique_sud', language: 'Portugais', currency_code: 'MZN' },
  { name: 'Zambie', region: 'afrique_sud', language: 'Anglais', currency_code: 'ZMW' },
  { name: 'Zimbabwe', region: 'afrique_sud', language: 'Anglais', currency_code: 'ZWL' },
  { name: 'Namibie', region: 'afrique_sud', language: 'Anglais', currency_code: 'NAD' },
  { name: 'Botswana', region: 'afrique_sud', language: 'Anglais', currency_code: 'BWP' },
  { name: 'Eswatini', region: 'afrique_sud', language: 'Anglais / Swazi', currency_code: 'SZL' },
  { name: 'Lesotho', region: 'afrique_sud', language: 'Sotho / Anglais', currency_code: 'LSL' },
];

export function getCountry(name: string): Country | undefined {
  return COUNTRIES.find((c) => c.name === name);
}

export function getRegion(code: string): Region | undefined {
  return REGIONS.find((r) => r.code === code);
}
