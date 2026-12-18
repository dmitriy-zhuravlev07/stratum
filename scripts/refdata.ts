// Builds the static reference files the app loads lazily:
//   public/data/airports.json  airports with a code passengers know, runways, country names
//   public/data/airlines.json  ICAO airline designators → name, IATA code, radio callsign
// Sources: OurAirports (public domain) and OpenFlights airlines (Open Database License; credit
// on the About page). Downloads are kept in node_modules/.cache so re-runs are offline.
// Run: npm run refdata  (add --fresh to download again)
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'

const CACHE = new URL('../node_modules/.cache/stratum-refdata/', import.meta.url)
const OUT = new URL('../public/data/', import.meta.url)
const FRESH = process.argv.includes('--fresh')

const FILES = {
  airports: 'https://davidmegginson.github.io/ourairports-data/airports.csv',
  runways: 'https://davidmegginson.github.io/ourairports-data/runways.csv',
  countries: 'https://davidmegginson.github.io/ourairports-data/countries.csv',
  airlines: 'https://raw.githubusercontent.com/jpatokal/openflights/master/data/airlines.dat',
}

async function download(name: keyof typeof FILES) {
  const file = new URL(`${name}.csv`, CACHE)
  const cached = await stat(file).catch(() => null)
  if (cached && !FRESH) return readFile(file, 'utf8')
  const res = await fetch(FILES[name], { headers: { 'User-Agent': 'Stratum/0.1 (reference data build)' } })
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`)
  const text = await res.text()
  await writeFile(file, text)
  console.log(`downloaded ${name}: ${Math.round(text.length / 1024)} KB`)
  return text
}

/** RFC 4180 CSV: quoted fields may hold commas, quotes ("") and line breaks. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else quoted = false
      } else field += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') {
      row.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += ch
  }
  if (field || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

/** rows as objects keyed by the header line */
function table(text: string) {
  const [head, ...rows] = parseCsv(text)
  return rows.filter((r) => r.length === head.length).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])) as Record<string, string>)
}

await mkdir(CACHE, { recursive: true })
await mkdir(OUT, { recursive: true })

/* ---------------- airports ---------------- */

const SIZE = { large_airport: 0, medium_airport: 1, small_airport: 2 } as Record<string, number>

const countries = Object.fromEntries(table(await download('countries')).map((c) => [c.code, c.name]))

const runwaysByAirport = new Map<string, string[]>()
const runwayRows = new Map<string, Record<string, string>[]>()
for (const r of table(await download('runways'))) {
  if (r.closed === '1' || !r.length_ft) continue
  runwayRows.set(r.airport_ref, [...(runwayRows.get(r.airport_ref) ?? []), r])
  // "09L/27R 12802 ASP": idents, length in feet, surface
  const ident = [r.le_ident, r.he_ident].filter(Boolean).join('/')
  const surface = (r.surface || '').toUpperCase().slice(0, 4)
  const list = runwaysByAirport.get(r.airport_ref) ?? []
  list.push(`${ident} ${r.length_ft}${surface ? ` ${surface}` : ''}`)
  runwaysByAirport.set(r.airport_ref, list)
}

const airports = table(await download('airports')).filter(
  // Large and medium airports, and small ones only if they have an IATA code (they have airline service).
  (a) => a.type in SIZE && (a.type !== 'small_airport' || a.iata_code) && (a.icao_code || a.gps_code || a.iata_code),
)
// biggest first, so the client can stop early when it only needs the important ones
airports.sort((a, b) => SIZE[a.type] - SIZE[b.type] || (b.scheduled_service === 'yes' ? 1 : 0) - (a.scheduled_service === 'yes' ? 1 : 0))

const ap = {
  v: 1,
  source: 'OurAirports (public domain)',
  built: new Date().toISOString().slice(0, 10),
  n: airports.length,
  icao: [] as string[],
  iata: [] as string[],
  name: [] as string[],
  city: [] as string[],
  country: [] as string[], // ISO 3166-1 alpha-2
  lat: [] as number[], // × 1e4
  lon: [] as number[], // × 1e4
  elev: [] as (number | null)[], // ft
  size: [] as number[], // 0 large, 1 medium, 2 small
  sched: [] as number[], // 1 = scheduled airline service
  rwy: [] as string[], // "09L/27R 12802 ASPH;09R/27L 12001 ASPH", large and medium only
  wiki: [] as string[], // English Wikipedia article name, large and medium only
  countries: {} as Record<string, string>,
}
for (const a of airports) {
  ap.icao.push(a.icao_code || a.gps_code || a.ident)
  ap.iata.push(a.iata_code)
  ap.name.push(a.name)
  ap.city.push(a.municipality)
  ap.country.push(a.iso_country)
  ap.lat.push(Math.round(Number(a.latitude_deg) * 1e4))
  ap.lon.push(Math.round(Number(a.longitude_deg) * 1e4))
  ap.elev.push(a.elevation_ft ? Number(a.elevation_ft) : null)
  ap.size.push(SIZE[a.type])
  ap.sched.push(a.scheduled_service === 'yes' ? 1 : 0)
  ap.rwy.push(SIZE[a.type] < 2 ? (runwaysByAirport.get(a.id) ?? []).join(';') : '')
  const wiki = /^https?:\/\/en\.wikipedia\.org\/wiki\/(.+)$/.exec(a.wikipedia_link ?? '')
  ap.wiki.push(SIZE[a.type] < 2 && wiki ? decodeURIComponent(wiki[1]) : '')
  ap.countries[a.iso_country] ??= countries[a.iso_country] ?? a.iso_country
}
const apJson = JSON.stringify(ap)
await writeFile(new URL('airports.json', OUT), apJson)

/* ---------------- runway geometry, for the airport page's diagram ---------------- */

// Large and medium airports. Per runway: [low end, high end, length ft, width ft, surface,
// low end east and north of the airport's reference point in metres, the same for the high end,
// true heading of the low end]. Ends without coordinates are null: the page lays those runways
// out from their heading. Helipads are left out. Loaded only by the airport page.
const M_PER_DEG = 111_320
const rw = { v: 1, source: 'OurAirports (public domain)', built: ap.built, airports: {} as Record<string, unknown[]> }
for (const a of airports) {
  if (SIZE[a.type] > 1) continue
  const lat0 = Number(a.latitude_deg)
  const lon0 = Number(a.longitude_deg)
  const cos = Math.cos((lat0 * Math.PI) / 180)
  const at = (lat: string, lon: string) =>
    lat && lon ? [Math.round((Number(lon) - lon0) * M_PER_DEG * cos), Math.round((Number(lat) - lat0) * M_PER_DEG)] : [null, null]
  const list = (runwayRows.get(a.id) ?? [])
    .filter((r) => !/H$/.test(r.le_ident) && r.le_ident)
    .map((r) => [
      r.le_ident,
      r.he_ident,
      Number(r.length_ft),
      r.width_ft ? Number(r.width_ft) : null,
      (r.surface || '').toUpperCase().slice(0, 4),
      ...at(r.le_latitude_deg, r.le_longitude_deg),
      ...at(r.he_latitude_deg, r.he_longitude_deg),
      r.le_heading_degT ? Number(r.le_heading_degT) : null,
    ])
  if (list.length) rw.airports[a.icao_code || a.gps_code || a.ident] = list
}
await writeFile(new URL('runways.json', OUT), JSON.stringify(rw))

/* ---------------- airlines ---------------- */

// airlines.dat has no header: id, name, alias, IATA, ICAO, callsign, country, active ("\N" = empty)
const clean = (s: string | undefined) => (!s || s === '\\N' || s === '-' || s === 'N/A' ? '' : s.trim())
// "active" is unreliable there (Brussels Airlines, UPS and FedEx are marked inactive): take active
// rows first, then any other row for a designator still missing
const seen = new Set<string>()
const al = { v: 1, source: 'OpenFlights (ODbL)', built: ap.built, n: 0, icao: [] as string[], iata: [] as string[], name: [] as string[], callsign: [] as string[], country: [] as string[] }
const airlineRows = parseCsv(await download('airlines'))
for (const r of [...airlineRows.filter((r) => r[7] === 'Y'), ...airlineRows.filter((r) => r[7] !== 'Y')]) {
  const icao = clean(r[4]).toUpperCase()
  if (!/^[A-Z]{3}$/.test(icao) || seen.has(icao) || !clean(r[1])) continue
  seen.add(icao)
  al.icao.push(icao)
  al.iata.push(clean(r[3]))
  al.name.push(clean(r[1]))
  al.callsign.push(clean(r[5]))
  al.country.push(clean(r[6]))
}
// OpenFlights stopped tracking around 2017: designators that changed hands or came later
const CURRENT: [string, string, string, string][] = [
  ['BEL', 'SN', 'Brussels Airlines', 'Belgium'],
  ['EJU', 'EC', 'easyJet Europe', 'Austria'],
  ['EZS', 'DS', 'easyJet Switzerland', 'Switzerland'],
  ['WUK', 'W9', 'Wizz Air UK', 'United Kingdom'],
  ['WMT', 'W4', 'Wizz Air Malta', 'Malta'],
  ['ITY', 'AZ', 'ITA Airways', 'Italy'],
  ['RUK', 'RK', 'Ryanair UK', 'United Kingdom'],
  ['RYS', 'RR', 'Buzz', 'Poland'],
  ['LDM', 'OE', 'Lauda Europe', 'Malta'],
  ['MAY', 'AL', 'Malta Air', 'Malta'],
  ['NJE', '', 'NetJets Europe', 'Portugal'],
  ['VJT', '', 'VistaJet', 'Malta'],
  ['EWG', 'EW', 'Eurowings', 'Germany'],
  ['EXS', 'LS', 'Jet2', 'United Kingdom'],
  ['TOM', 'BY', 'TUI Airways', 'United Kingdom'],
  ['SXS', 'XQ', 'SunExpress', 'Turkey'],
  ['TVS', 'QS', 'Smartwings', 'Czech Republic'],
  ['ENT', 'E4', 'Enter Air', 'Poland'],
  ['BCS', 'QY', 'DHL (European Air Transport)', 'Germany'],
  ['DHK', 'D0', 'DHL Air UK', 'United Kingdom'],
  ['SHT', 'BA', 'British Airways', 'United Kingdom'],
]
for (const [icao, iata, name, country] of CURRENT) {
  let i = al.icao.indexOf(icao)
  if (i < 0) {
    i = al.icao.length
    al.icao.push(icao)
    al.callsign.push('')
  }
  al.iata[i] = iata
  al.name[i] = name
  al.country[i] = country
}
al.n = al.icao.length
const alJson = JSON.stringify(al)
await writeFile(new URL('airlines.json', OUT), alJson)

/* ---------------- flags ---------------- */

// country-flag-icons (MIT): 3:2 SVG flags, served as /flags/FR.svg next to place names
const FLAGS = new URL('../node_modules/country-flag-icons/3x2/', import.meta.url)
await mkdir(new URL('../public/flags/', import.meta.url), { recursive: true })
const { readdir, copyFile } = await import('node:fs/promises')
const flagFiles = (await readdir(FLAGS)).filter((f) => f.endsWith('.svg'))
for (const f of flagFiles) await copyFile(new URL(f, FLAGS), new URL(`../public/flags/${f}`, import.meta.url))

const kb = (s: string) => `${Math.round(s.length / 1024)} KB`
const bySize = [0, 1, 2].map((s) => ap.size.filter((x) => x === s).length)
console.log(`airports.json: ${ap.n} airports (${bySize[0]} large, ${bySize[1]} medium, ${bySize[2]} small with IATA), ${kb(apJson)}`)
console.log(`airlines.json: ${al.n} airlines, ${kb(alJson)}`)
console.log(`flags: ${flagFiles.length} SVGs in public/flags`)
