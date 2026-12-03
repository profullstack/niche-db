/**
 * Country codes for the conflict collection.
 *
 * Every row in the collection carries an ISO 3166-1 alpha-2 country code, so a
 * reader can ask for `tags=country:ua` whichever upstream the row came from.
 * Neither upstream gives one: UCDP names the country ("DR Congo (Zaire)",
 * "Myanmar (Burma)", with a Gleditsch-Ward number), and GDELT codes it in
 * FIPS 10-4, where `AS` is Australia, `AU` Austria and `UK` the United Kingdom.
 * Both are mapped here, and a name or code that maps to nothing leaves the
 * code null rather than guessing.
 */

/**
 * FIPS 10-4 (GDELT's ActionGeo_CountryCode) to ISO 3166-1 alpha-2.
 *
 * Built from GDELT's own lookup (gdeltproject.org/data/lookups/FIPS.country.txt,
 * 274 rows) matched on name, then corrected by hand where a name matched a
 * retired ISO code (Benin, Burkina Faso, Russia, Serbia, the UK) or did not
 * match at all. Disputed and uninhabited areas with no ISO code of their own
 * (the Spratlys, the Paracels, the Kurils, undersea features) are left out.
 */
export const FIPS_TO_ISO2 = {
  AA: 'AW',
  AC: 'AG',
  AE: 'AE',
  AF: 'AF',
  AG: 'DZ',
  AJ: 'AZ',
  AL: 'AL',
  AM: 'AM',
  AN: 'AD',
  AO: 'AO',
  AQ: 'AS',
  AR: 'AR',
  AS: 'AU',
  AT: 'AU',
  AU: 'AT',
  AV: 'AI',
  AY: 'AQ',
  BA: 'BH',
  BB: 'BB',
  BC: 'BW',
  BD: 'BM',
  BE: 'BE',
  BF: 'BS',
  BG: 'BD',
  BH: 'BZ',
  BK: 'BA',
  BL: 'BO',
  BM: 'MM',
  BN: 'BJ',
  BO: 'BY',
  BP: 'SB',
  BQ: 'UM',
  BR: 'BR',
  BS: 'TF',
  BT: 'BT',
  BU: 'BG',
  BV: 'BV',
  BX: 'BN',
  BY: 'BI',
  CA: 'CA',
  CB: 'KH',
  CD: 'TD',
  CE: 'LK',
  CF: 'CG',
  CG: 'CD',
  CH: 'CN',
  CI: 'CL',
  CJ: 'KY',
  CK: 'CC',
  CM: 'CM',
  CN: 'KM',
  CO: 'CO',
  CQ: 'MP',
  CR: 'AU',
  CS: 'CR',
  CT: 'CF',
  CU: 'CU',
  CV: 'CV',
  CW: 'CK',
  CY: 'CY',
  DA: 'DK',
  DJ: 'DJ',
  DO: 'DM',
  DQ: 'UM',
  DR: 'DO',
  EC: 'EC',
  EG: 'EG',
  EI: 'IE',
  EK: 'GQ',
  EN: 'EE',
  ER: 'ER',
  ES: 'SV',
  ET: 'ET',
  EU: 'TF',
  EZ: 'CZ',
  FG: 'GF',
  FI: 'FI',
  FJ: 'FJ',
  FK: 'FK',
  FM: 'FM',
  FO: 'FO',
  FP: 'PF',
  FQ: 'UM',
  FR: 'FR',
  FS: 'TF',
  GA: 'GM',
  GB: 'GA',
  GG: 'GE',
  GH: 'GH',
  GI: 'GI',
  GJ: 'GD',
  GK: 'GG',
  GL: 'GL',
  GM: 'DE',
  GO: 'TF',
  GP: 'GP',
  GQ: 'GU',
  GR: 'GR',
  GT: 'GT',
  GV: 'GN',
  GY: 'GY',
  GZ: 'PS',
  HA: 'HT',
  HK: 'HK',
  HM: 'HM',
  HO: 'HN',
  HQ: 'UM',
  HR: 'HR',
  HU: 'HU',
  IC: 'IS',
  ID: 'ID',
  IM: 'IM',
  IN: 'IN',
  IO: 'IO',
  IP: 'CP',
  IR: 'IR',
  IS: 'IL',
  IT: 'IT',
  IV: 'CI',
  IZ: 'IQ',
  JA: 'JP',
  JE: 'JE',
  JM: 'JM',
  JN: 'SJ',
  JO: 'JO',
  JQ: 'UM',
  JU: 'TF',
  KE: 'KE',
  KG: 'KG',
  KN: 'KP',
  KQ: 'UM',
  KR: 'KI',
  KS: 'KR',
  KT: 'CX',
  KU: 'KW',
  KV: 'XK',
  KZ: 'KZ',
  LA: 'LA',
  LE: 'LB',
  LG: 'LV',
  LH: 'LT',
  LI: 'LR',
  LO: 'SK',
  LQ: 'UM',
  LS: 'LI',
  LT: 'LS',
  LU: 'LU',
  LY: 'LY',
  MA: 'MG',
  MB: 'MQ',
  MC: 'MO',
  MD: 'MD',
  MF: 'YT',
  MG: 'MN',
  MH: 'MS',
  MI: 'MW',
  MJ: 'ME',
  MK: 'MK',
  ML: 'ML',
  MN: 'MC',
  MO: 'MA',
  MP: 'MU',
  MQ: 'UM',
  MR: 'MR',
  MT: 'MT',
  MU: 'OM',
  MV: 'MV',
  MX: 'MX',
  MY: 'MY',
  MZ: 'MZ',
  NC: 'NC',
  NE: 'NU',
  NF: 'NF',
  NG: 'NE',
  NH: 'VU',
  NI: 'NG',
  NL: 'NL',
  NO: 'NO',
  NP: 'NP',
  NR: 'NR',
  NS: 'SR',
  NT: 'CW',
  NU: 'NI',
  NZ: 'NZ',
  OD: 'SS',
  PA: 'PY',
  PC: 'PN',
  PE: 'PE',
  PK: 'PK',
  PL: 'PL',
  PM: 'PA',
  PO: 'PT',
  PP: 'PG',
  PS: 'PW',
  PU: 'GW',
  QA: 'QA',
  RE: 'RE',
  RI: 'RS',
  RM: 'MH',
  RN: 'MF',
  RO: 'RO',
  RP: 'PH',
  RQ: 'PR',
  RS: 'RU',
  RW: 'RW',
  SA: 'SA',
  SB: 'PM',
  SC: 'KN',
  SE: 'SC',
  SF: 'ZA',
  SG: 'SN',
  SH: 'SH',
  SI: 'SI',
  SL: 'SL',
  SM: 'SM',
  SN: 'SG',
  SO: 'SO',
  SP: 'ES',
  ST: 'LC',
  SU: 'SD',
  SV: 'SJ',
  SW: 'SE',
  SX: 'GS',
  SY: 'SY',
  SZ: 'CH',
  TB: 'BL',
  TD: 'TT',
  TE: 'TF',
  TH: 'TH',
  TI: 'TJ',
  TK: 'TC',
  TL: 'TK',
  TN: 'TO',
  TO: 'TG',
  TP: 'ST',
  TS: 'TN',
  TT: 'TL',
  TU: 'TR',
  TV: 'TV',
  TW: 'TW',
  TX: 'TM',
  TZ: 'TZ',
  UG: 'UG',
  UK: 'GB',
  UP: 'UA',
  US: 'US',
  UV: 'BF',
  UY: 'UY',
  UZ: 'UZ',
  VC: 'VC',
  VE: 'VE',
  VI: 'VG',
  VM: 'VN',
  VQ: 'VI',
  VT: 'VA',
  WA: 'NA',
  WE: 'PS',
  WF: 'WF',
  WI: 'EH',
  WQ: 'UM',
  WS: 'WS',
  WZ: 'SZ',
  YM: 'YE',
  ZA: 'ZM',
  ZI: 'ZW',
};

export const iso2FromFips = (fips) => FIPS_TO_ISO2[String(fips ?? '').toUpperCase()] ?? null;

/*
 * ISO codes Intl still names but that no longer exist (or are not
 * countries). Without this the reverse lookup files "Russia" under SU and
 * "Serbia" under YU, because those names are what Intl prints for them.
 */
const RETIRED = new Set([
  'AN',
  'BU',
  'CS',
  'CT',
  'DD',
  'DY',
  'EU',
  'EZ',
  'FX',
  'HV',
  'JT',
  'MI',
  'NH',
  'NQ',
  'NT',
  'PC',
  'PU',
  'PZ',
  'QO',
  'QU',
  'RH',
  'SU',
  'TP',
  'UK',
  'UN',
  'VD',
  'WK',
  'YD',
  'YU',
  'ZR',
  'ZZ',
]);

const norm = (s) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z]+/g, ' ')
    .trim();

/*
 * UCDP's names that are not an English region name Intl knows, after its
 * parenthesised former name is dropped ("Yemen (North Yemen)" is Yemen).
 */
const ALIASES = {
  'dr congo': 'CD',
  'democratic republic of congo': 'CD',
  congo: 'CG',
  'ivory coast': 'CI',
  myanmar: 'MM',
  burma: 'MM',
  'united states of america': 'US',
  turkey: 'TR',
  'bosnia herzegovina': 'BA',
  'kingdom of eswatini': 'SZ',
  eswatini: 'SZ',
  swaziland: 'SZ',
  'east timor': 'TL',
  'timor leste': 'TL',
  macedonia: 'MK',
  'north macedonia': 'MK',
  'czech republic': 'CZ',
  palestine: 'PS',
  gaza: 'PS',
  'west bank': 'PS',
  'cape verde': 'CV',
  'south korea': 'KR',
  'north korea': 'KP',
  russia: 'RU',
  serbia: 'RS',
  'serbia and montenegro': 'RS',
  yugoslavia: 'RS',
  'united kingdom': 'GB',
  vietnam: 'VN',
  'hong kong': 'HK',
  macau: 'MO',
};

let byName = null;
function nameTable() {
  if (byName) return byName;
  byName = new Map();
  const dn = new Intl.DisplayNames(['en'], { type: 'region' });
  for (let a = 65; a < 91; a++) {
    for (let b = 65; b < 91; b++) {
      const code = String.fromCharCode(a, b);
      if (RETIRED.has(code)) continue;
      let name;
      try {
        name = dn.of(code);
      } catch {
        continue;
      }
      if (!name || name === code) continue;
      byName.set(norm(name), code);
      // "Myanmar (Burma)", "Congo - Kinshasa": the part before the qualifier too,
      // unless another code already owns it.
      const short = norm(name.replace(/\s*[(-].*$/, ''));
      if (short && !byName.has(short)) byName.set(short, code);
    }
  }
  return byName;
}

/**
 * ISO 3166-1 alpha-2 for a country name as UCDP writes it, or null.
 * The whole name first, then without its parenthesised former name.
 */
export function iso2FromName(name) {
  const full = norm(name);
  if (!full) return null;
  const bare = norm(String(name).replace(/\s*\(.*?\)\s*/g, ' '));
  for (const key of [full, bare]) {
    if (ALIASES[key]) return ALIASES[key];
  }
  const table = nameTable();
  return table.get(full) ?? table.get(bare) ?? null;
}
