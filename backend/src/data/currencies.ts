export interface Currency {
  code: string;
  name: string;
  symbol: string;
  position: 'before' | 'after';
  decimal_digits: number;
  is_active: boolean;
}

export const CURRENCIES: Currency[] = [
  // Monnaies africaines (pays couverts)
  { code: 'XOF', name: 'Franc CFA (UEMOA)', symbol: 'FCFA', position: 'after', decimal_digits: 0, is_active: true },
  { code: 'XAF', name: 'Franc CFA (CEMAC)', symbol: 'FCFA', position: 'after', decimal_digits: 0, is_active: true },
  { code: 'GNF', name: 'Franc guinéen', symbol: 'FG', position: 'after', decimal_digits: 0, is_active: true },
  { code: 'CDF', name: 'Franc congolais', symbol: 'FC', position: 'after', decimal_digits: 2, is_active: true },
  { code: 'STN', name: 'Dobra de São Tomé', symbol: 'Db', position: 'after', decimal_digits: 2, is_active: true },
  { code: 'GHS', name: 'Cedi ghanéen', symbol: 'GH₵', position: 'before', decimal_digits: 2, is_active: true },
  { code: 'NGN', name: 'Naira nigérian', symbol: '₦', position: 'before', decimal_digits: 2, is_active: true },
  { code: 'SLE', name: 'Leone sierra-léonais', symbol: 'Le', position: 'before', decimal_digits: 2, is_active: true },
  { code: 'LRD', name: 'Dollar libérien', symbol: 'L$', position: 'before', decimal_digits: 2, is_active: true },
  { code: 'KES', name: 'Shilling kényan', symbol: 'KSh', position: 'before', decimal_digits: 2, is_active: true },
  { code: 'TZS', name: 'Shilling tanzanien', symbol: 'TSh', position: 'before', decimal_digits: 0, is_active: true },
  { code: 'UGX', name: 'Shilling ougandais', symbol: 'USh', position: 'before', decimal_digits: 0, is_active: true },
  { code: 'RWF', name: 'Franc rwandais', symbol: 'FRw', position: 'before', decimal_digits: 0, is_active: true },
  { code: 'BIF', name: 'Franc burundais', symbol: 'FBu', position: 'before', decimal_digits: 0, is_active: true },
  { code: 'ETB', name: 'Birr éthiopien', symbol: 'Br', position: 'before', decimal_digits: 2, is_active: true },
  { code: 'DJF', name: 'Franc djiboutien', symbol: 'Fdj', position: 'before', decimal_digits: 0, is_active: true },
  { code: 'SDG', name: 'Livre soudanaise', symbol: 'ج.س', position: 'before', decimal_digits: 2, is_active: true },
  { code: 'SOS', name: 'Shilling somalien', symbol: 'SOS', position: 'before', decimal_digits: 2, is_active: true },
  { code: 'MGA', name: 'Ariary malgache', symbol: 'Ar', position: 'before', decimal_digits: 0, is_active: true },
  { code: 'MAD', name: 'Dirham marocain', symbol: 'DH', position: 'after', decimal_digits: 2, is_active: true },
  { code: 'DZD', name: 'Dinar algérien', symbol: 'DA', position: 'after', decimal_digits: 2, is_active: true },
  { code: 'TND', name: 'Dinar tunisien', symbol: 'DT', position: 'after', decimal_digits: 3, is_active: true },
  { code: 'LYD', name: 'Dinar libyen', symbol: 'ل.د', position: 'after', decimal_digits: 3, is_active: true },
  { code: 'EGP', name: 'Livre égyptienne', symbol: 'ج.م', position: 'before', decimal_digits: 2, is_active: true },
  { code: 'MRU', name: 'Ouguiya mauritanienne', symbol: 'UM', position: 'after', decimal_digits: 2, is_active: true },
  { code: 'ZAR', name: 'Rand sud-africain', symbol: 'R', position: 'before', decimal_digits: 2, is_active: true },
  { code: 'AOA', name: 'Kwanza angolais', symbol: 'Kz', position: 'before', decimal_digits: 2, is_active: true },
  { code: 'MZN', name: 'Metical mozambicain', symbol: 'MT', position: 'before', decimal_digits: 2, is_active: true },
  { code: 'ZMW', name: 'Kwacha zambien', symbol: 'ZK', position: 'before', decimal_digits: 2, is_active: true },
  { code: 'ZWL', name: 'Dollar zimbabwéen', symbol: 'Z$', position: 'before', decimal_digits: 2, is_active: true },
  { code: 'NAD', name: 'Dollar namibien', symbol: 'N$', position: 'before', decimal_digits: 2, is_active: true },
  { code: 'BWP', name: 'Pula botswanais', symbol: 'P', position: 'before', decimal_digits: 2, is_active: true },
  { code: 'SZL', name: 'Lilangeni eswatinien', symbol: 'E', position: 'before', decimal_digits: 2, is_active: true },
  { code: 'LSL', name: 'Loti lesothan', symbol: 'L', position: 'before', decimal_digits: 2, is_active: true },
  // Devises internationales fréquentes
  { code: 'EUR', name: 'Euro', symbol: '€', position: 'before', decimal_digits: 2, is_active: true },
  { code: 'USD', name: 'Dollar américain', symbol: '$', position: 'before', decimal_digits: 2, is_active: true },
  { code: 'GBP', name: 'Livre sterling', symbol: '£', position: 'before', decimal_digits: 2, is_active: true },
];
