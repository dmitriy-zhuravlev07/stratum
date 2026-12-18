/*
 * The country an aircraft is registered in, from its 24-bit ICAO address: ICAO hands each state a
 * block of addresses (Annex 10, vol. III, appendix to chapter 9). Only the blocks of states with
 * real traffic are listed; an address outside them is simply not counted by country.
 */

// [first address, last address, ISO 3166-1 alpha-2], sorted by first address
const BLOCKS: [number, number, string][] = (
  [
    ['004000', '0043FF', 'ZW'],
    ['006000', '006FFF', 'MZ'],
    ['008000', '00FFFF', 'ZA'],
    ['010000', '017FFF', 'EG'],
    ['018000', '01FFFF', 'LY'],
    ['020000', '027FFF', 'MA'],
    ['028000', '02FFFF', 'TN'],
    ['040000', '040FFF', 'ET'],
    ['04C000', '04CFFF', 'KE'],
    ['064000', '064FFF', 'NG'],
    ['06A000', '06A3FF', 'QA'],
    ['0A0000', '0A7FFF', 'DZ'],
    ['0AC000', '0ACFFF', 'CO'],
    ['0D0000', '0D7FFF', 'MX'],
    ['0D8000', '0DFFFF', 'VE'],
    ['100000', '1FFFFF', 'RU'],
    ['300000', '33FFFF', 'IT'],
    ['340000', '37FFFF', 'ES'],
    ['380000', '3BFFFF', 'FR'],
    ['3C0000', '3FFFFF', 'DE'],
    ['400000', '43FFFF', 'GB'],
    ['440000', '447FFF', 'AT'],
    ['448000', '44FFFF', 'BE'],
    ['450000', '457FFF', 'BG'],
    ['458000', '45FFFF', 'DK'],
    ['460000', '467FFF', 'FI'],
    ['468000', '46FFFF', 'GR'],
    ['470000', '477FFF', 'HU'],
    ['478000', '47FFFF', 'NO'],
    ['480000', '487FFF', 'NL'],
    ['488000', '48FFFF', 'PL'],
    ['490000', '497FFF', 'PT'],
    ['498000', '49FFFF', 'CZ'],
    ['4A0000', '4A7FFF', 'RO'],
    ['4A8000', '4AFFFF', 'SE'],
    ['4B0000', '4B7FFF', 'CH'],
    ['4B8000', '4BFFFF', 'TR'],
    ['4C0000', '4C7FFF', 'RS'],
    ['4C8000', '4C83FF', 'CY'],
    ['4CA000', '4CAFFF', 'IE'],
    ['4CC000', '4CCFFF', 'IS'],
    ['4D0000', '4D03FF', 'LU'],
    ['4D2000', '4D23FF', 'MT'],
    ['501C00', '501FFF', 'HR'],
    ['502C00', '502FFF', 'LV'],
    ['503C00', '503FFF', 'LT'],
    ['505C00', '505FFF', 'SK'],
    ['506C00', '506FFF', 'SI'],
    ['508000', '50FFFF', 'UA'],
    ['510000', '5103FF', 'BY'],
    ['511000', '5113FF', 'EE'],
    ['514000', '5143FF', 'GE'],
    ['600800', '600BFF', 'AZ'],
    ['683000', '6833FF', 'KZ'],
    ['706000', '706FFF', 'KW'],
    ['70C000', '70C3FF', 'OM'],
    ['710000', '717FFF', 'SA'],
    ['718000', '71FFFF', 'KR'],
    ['728000', '72FFFF', 'IQ'],
    ['730000', '737FFF', 'IR'],
    ['738000', '73FFFF', 'IL'],
    ['740000', '747FFF', 'JO'],
    ['748000', '74FFFF', 'LB'],
    ['750000', '757FFF', 'MY'],
    ['758000', '75FFFF', 'PH'],
    ['760000', '767FFF', 'PK'],
    ['768000', '76FFFF', 'SG'],
    ['770000', '777FFF', 'LK'],
    ['780000', '7BFFFF', 'CN'],
    ['7C0000', '7FFFFF', 'AU'],
    ['800000', '83FFFF', 'IN'],
    ['840000', '87FFFF', 'JP'],
    ['880000', '887FFF', 'TH'],
    ['888000', '88FFFF', 'VN'],
    ['894000', '894FFF', 'BH'],
    ['896000', '896FFF', 'AE'],
    ['899000', '8993FF', 'TW'],
    ['8A0000', '8A7FFF', 'ID'],
    ['A00000', 'AFFFFF', 'US'],
    ['C00000', 'C3FFFF', 'CA'],
    ['C80000', 'C87FFF', 'NZ'],
    ['E00000', 'E3FFFF', 'AR'],
    ['E40000', 'E7FFFF', 'BR'],
    ['E80000', 'E80FFF', 'CL'],
    ['E84000', 'E84FFF', 'EC'],
    ['E8C000', 'E8CFFF', 'PE'],
    ['E90000', 'E90FFF', 'UY'],
    ['E94000', 'E94FFF', 'BO'],
  ] as const
).map(([a, b, cc]) => [parseInt(a, 16), parseInt(b, 16), cc])

/** the state of registration from an ICAO address ("3c6444" → "DE"); '' outside the listed blocks */
export function countryOfHex(hex: string): string {
  const v = parseInt(hex, 16)
  if (!Number.isFinite(v)) return ''
  let lo = 0
  let hi = BLOCKS.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const [a, b, cc] = BLOCKS[mid]
    if (v < a) hi = mid - 1
    else if (v > b) lo = mid + 1
    else return cc
  }
  return ''
}
