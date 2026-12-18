import type { Camera } from './store'

/*
 * Where to start: the visitor's region, guessed from the browser's time zone, without asking for
 * their location. Coarse on purpose (a region with traffic, not a city), and Europe when unsure.
 */

const REGIONS: [RegExp, Camera][] = [
  [/^Europe\/(Moscow|Volgograd|Kirov|Samara|Saratov|Ulyanovsk|Astrakhan)/, { lon: 42, lat: 54, zoom: 4 }],
  [/^(Europe|Atlantic\/(Reykjavik|Canary|Madeira|Faroe))\//, { lon: 10, lat: 49, zoom: 4.2 }],
  [/^America\/(Sao_Paulo|Buenos_Aires|Argentina|Santiago|Lima|Bogota|Caracas|Montevideo|Asuncion|La_Paz|Guayaquil|Recife|Fortaleza|Belem|Manaus|Bahia)/, { lon: -58, lat: -18, zoom: 3.2 }],
  [/^America\/(Mexico_City|Cancun|Monterrey|Tijuana|Guatemala|Panama|Costa_Rica|El_Salvador|Havana|Santo_Domingo|Puerto_Rico|Jamaica)/, { lon: -90, lat: 20, zoom: 3.8 }],
  [/^(America|US|Canada)\//, { lon: -96, lat: 39, zoom: 3.6 }],
  [/^Asia\/(Tokyo|Seoul|Pyongyang)/, { lon: 134, lat: 36, zoom: 4.3 }],
  [/^Asia\/(Shanghai|Hong_Kong|Taipei|Macau|Chongqing|Harbin|Urumqi)/, { lon: 114, lat: 31, zoom: 3.8 }],
  [/^Asia\/(Kolkata|Calcutta|Colombo|Kathmandu|Dhaka|Karachi)/, { lon: 78, lat: 22, zoom: 4 }],
  [/^Asia\/(Dubai|Riyadh|Qatar|Bahrain|Kuwait|Muscat|Tehran|Baghdad|Jerusalem|Tel_Aviv|Beirut|Amman|Damascus|Baku|Tbilisi|Yerevan)/, { lon: 47, lat: 28, zoom: 4.2 }],
  [/^Asia\/(Singapore|Bangkok|Jakarta|Kuala_Lumpur|Manila|Ho_Chi_Minh|Saigon|Hanoi|Yangon|Phnom_Penh|Makassar)/, { lon: 108, lat: 8, zoom: 3.8 }],
  [/^(Australia|Pacific\/(Auckland|Fiji))\//, { lon: 145, lat: -30, zoom: 3.6 }],
  [/^Africa\//, { lon: 20, lat: 4, zoom: 3.2 }],
  [/^Asia\//, { lon: 90, lat: 35, zoom: 3 }],
]

const EUROPE: Camera = { lon: 10, lat: 49, zoom: 4.2 }

export function homeRegion(): Camera {
  let tz = ''
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone ?? ''
  } catch {
    /* no Intl time zone: Europe */
  }
  return REGIONS.find(([re]) => re.test(tz))?.[1] ?? EUROPE
}
