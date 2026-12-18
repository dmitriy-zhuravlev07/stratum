/* Country names in English from ISO codes, and back (the airline list names countries in words). */

const names = new Intl.DisplayNames(['en'], { type: 'region' })

/** "DE" → "Germany"; the code itself when the browser has no name for it */
export function regionName(cc: string) {
  try {
    return names.of(cc) ?? cc
  } catch {
    return cc
  }
}

let byName: Map<string, string> | null = null
// the names the airline list uses where they differ from the browser's
const ALIAS: Record<string, string> = {
  'Republic of Korea': 'KR',
  'Korea, Republic of': 'KR',
  "Democratic People's Republic of Korea": 'KP',
  'Russian Federation': 'RU',
  'Czech Republic': 'CZ',
  'Hong Kong SAR of China': 'HK',
  'Macao SAR of China': 'MO',
  'Taiwan, Province of China': 'TW',
  'Iran, Islamic Republic of': 'IR',
  'Viet Nam': 'VN',
  'Lao Peoples Democratic Republic': 'LA',
  'Syrian Arab Republic': 'SY',
  'Turkey': 'TR',
  'Ivory Coast': 'CI',
  'Burma': 'MM',
  'Macedonia': 'MK',
  'Swaziland': 'SZ',
  'Cape Verde': 'CV',
  'Congo (Kinshasa)': 'CD',
  'Congo (Brazzaville)': 'CG',
}

/** "United Kingdom" → "GB"; '' when the name is not a country the browser knows */
export function codeOfCountry(name: string) {
  if (!byName) {
    byName = new Map()
    for (let a = 65; a <= 90; a++)
      for (let b = 65; b <= 90; b++) {
        const cc = String.fromCharCode(a, b)
        const n = regionName(cc)
        // the first code wins: the browser also names old and reserved codes (UK, FX), after the real ones
        if (n !== cc && !byName.has(n.toLowerCase())) byName.set(n.toLowerCase(), cc)
      }
  }
  return ALIAS[name] ?? byName.get(name.toLowerCase()) ?? ''
}
