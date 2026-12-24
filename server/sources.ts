import {
  type Aircraft,
  type SourceId,
  categoryFromCode,
  EMERGENCY_SQUAWKS,
  isGroundVehicle,
} from '../shared/feed.ts'

/*
 * The upstream sources and how to read them. Each returns aircraft in the shared model plus the
 * time the source took the picture. Errors are thrown with a short reason; the chain in app.ts
 * decides what to do about them.
 */

export interface Circle {
  lat: number
  lon: number
  nm: number
}

export interface Picture {
  src: SourceId
  t: number // epoch s
  list: Aircraft[]
}

// No personal details: a generic name for the project is enough for the sources' logs.
const UA = 'Stratum/0.1 (open-data aviation map, portfolio project)'
const TIMEOUT_MS = 8000
const STALE_S = 60 // positions older than this are dropped

export class SourceError extends Error {
  readonly status: number
  readonly retryAfter: string | null
  constructor(message: string, status = 0, retryAfter: string | null = null) {
    super(message)
    this.status = status
    this.retryAfter = retryAfter
  }
}

async function getJson(url: string, headers: Record<string, string> = {}) {
  let res: Response
  try {
    res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch (e) {
    throw new SourceError((e as Error).name === 'TimeoutError' ? 'timeout' : 'network error')
  }
  if (!res.ok) throw new SourceError(`HTTP ${res.status}`, res.status, res.headers.get('Retry-After'))
  try {
    return await res.json()
  } catch {
    throw new SourceError('bad JSON')
  }
}

/* ---------------- adsb.fi and adsb.lol: the readsb JSON format ---------------- */

interface ReadsbAircraft {
  hex: string
  type?: string // message source: adsb_icao, mlat, tisb_*, adsr_*…
  flight?: string
  r?: string
  t?: string
  alt_baro?: number | 'ground'
  alt_geom?: number
  gs?: number
  track?: number
  true_heading?: number
  baro_rate?: number
  geom_rate?: number
  squawk?: string
  emergency?: string
  category?: string
  lat?: number
  lon?: number
  seen_pos?: number
}

function fromReadsb(a: ReadsbAircraft): Aircraft | null {
  if (a.lat == null || a.lon == null) return null
  if ((a.seen_pos ?? 0) > STALE_S) return null
  const category = categoryFromCode(a.category)
  // ground vehicles, towers and test transmitters are not aircraft
  if (isGroundVehicle(category) || a.t === 'GND' || a.t === 'TWR' || a.r === 'GND') return null
  const onGround = a.alt_baro === 'ground'
  const squawk = a.squawk ?? ''
  const src = a.type ?? ''
  return {
    hex: a.hex.replace(/^~/, '').toLowerCase(),
    callsign: (a.flight ?? '').trim(),
    reg: a.r ?? '',
    type: a.t ?? '',
    squawk,
    lon: a.lon,
    lat: a.lat,
    altFt: onGround ? 0 : typeof a.alt_baro === 'number' ? a.alt_baro : (a.alt_geom ?? null),
    speedKt: a.gs ?? null,
    track: a.track ?? a.true_heading ?? null,
    vRateFpm: a.baro_rate ?? a.geom_rate ?? null,
    category,
    ageS: a.seen_pos ?? 0,
    onGround,
    emergency: EMERGENCY_SQUAWKS.has(squawk) || (a.emergency != null && a.emergency !== 'none'),
    estimated: src === 'mlat' || src.startsWith('tisb') || src === 'mode_s' || src === 'other',
  }
}

function readsbPicture(src: SourceId, json: { ac?: ReadsbAircraft[]; aircraft?: ReadsbAircraft[]; now?: number }): Picture {
  const raw = json.ac ?? json.aircraft
  if (!Array.isArray(raw)) throw new SourceError('unexpected answer')
  // adsb.fi gives `now` in seconds, adsb.lol in milliseconds
  const now = json.now == null ? Date.now() / 1000 : json.now > 1e11 ? json.now / 1000 : json.now
  const list: Aircraft[] = []
  for (const a of raw) {
    const x = fromReadsb(a)
    if (x) list.push(x)
  }
  return { src, t: now, list }
}

const fixed = (v: number) => v.toFixed(4)

export async function adsbFi({ lat, lon, nm }: Circle): Promise<Picture> {
  const json = await getJson(`https://opendata.adsb.fi/api/v2/lat/${fixed(lat)}/lon/${fixed(lon)}/dist/${Math.round(nm)}`)
  return readsbPicture('adsb.fi', json)
}

/** every aircraft of one ICAO type the adsb.lol network hears, worldwide */
export async function adsbLolType(type: string): Promise<Picture> {
  const json = await getJson(`https://api.adsb.lol/v2/type/${encodeURIComponent(type)}`)
  return readsbPicture('adsb.lol', json)
}

export async function adsbLol({ lat, lon, nm }: Circle): Promise<Picture> {
  const json = await getJson(`https://api.adsb.lol/v2/point/${fixed(lat)}/${fixed(lon)}/${Math.round(nm)}`)
  return readsbPicture('adsb.lol', json)
}

/*
 * FlyItalyADSB: the readsb format again, with a free key (https://flyitalyadsb.com/data/api/). Its
 * limits go by the key, not the address, so it also answers from hosts whose address is shared with
 * others, as on Cloudflare. The free plan: 30 requests a minute, 300,000 a month, 500 km around a point.
 * The data is CC BY-SA 4.0 and has to be credited where it is shown.
 */
export const FLYITALY_MAX_NM = 269 // 500 km, rounded down

export const flyItalyKey = () => Boolean(process.env.FLYITALYADSB_API_KEY)

const flyItalyJson = (path: string) =>
  getJson(`https://api.flyitalyadsb.com/v2/${path}?fields=light,type,alt_geom`, { 'X-Api-Key': process.env.FLYITALYADSB_API_KEY! })

export async function flyItaly({ lat, lon, nm }: Circle): Promise<Picture> {
  const km = Math.min(500, Math.round(nm * 1.852))
  return readsbPicture('flyitaly', await flyItalyJson(`lat/${fixed(lat)}/lon/${fixed(lon)}/dist/${km}`))
}

/** every aircraft of one ICAO type, worldwide */
export async function flyItalyType(type: string): Promise<Picture> {
  return readsbPicture('flyitaly', await flyItalyJson(`type/${encodeURIComponent(type)}`))
}

/* ---------------- OpenSky: state vectors ---------------- */

type StateVector = [
  string, string | null, string, number | null, number, number | null, number | null, number | null, boolean,
  number | null, number | null, number | null, unknown, number | null, string | null, boolean, number, number?,
]

function fromOpenSky(s: StateVector, time: number): Aircraft | null {
  const [hex, callsign, , lastPos, , lon, lat, baroAlt, onGround, velocity, track, vrate, , geoAlt, squawk, , source, category = 0] = s
  if (lon == null || lat == null) return null
  const ageS = lastPos == null ? 0 : Math.max(0, time - lastPos)
  if (ageS > STALE_S) return null
  if (isGroundVehicle(category)) return null
  const alt = baroAlt ?? geoAlt
  const sq = squawk ?? ''
  return {
    hex: hex.toLowerCase(),
    callsign: (callsign ?? '').trim(),
    reg: '',
    type: '',
    squawk: sq,
    lon,
    lat,
    altFt: onGround ? 0 : alt == null ? null : alt * 3.28084,
    speedKt: velocity == null ? null : velocity * 1.94384,
    track,
    vRateFpm: vrate == null ? null : vrate * 196.85,
    category,
    ageS,
    onGround,
    emergency: EMERGENCY_SQUAWKS.has(sq),
    estimated: source === 2, // 2 = MLAT
  }
}

export interface Box {
  south: number
  west: number
  north: number
  east: number
}

/** OpenSky's price for an area, in credits (anonymous: 400 a day). */
export function openSkyCost(box?: Box) {
  if (!box) return 4
  const sq = (box.north - box.south) * (box.east - box.west)
  return sq <= 25 ? 1 : sq <= 100 ? 2 : sq <= 400 ? 3 : 4
}

/*
 * Optional free OpenSky account (OAuth2 client credentials) for ten times the allowance:
 * OPENSKY_CLIENT_ID and OPENSKY_CLIENT_SECRET in the environment. Without them requests are anonymous.
 */
let token: { value: string; until: number } | undefined

export const openSkyAccount = () => Boolean(process.env.OPENSKY_CLIENT_ID && process.env.OPENSKY_CLIENT_SECRET)

async function openSkyHeaders(): Promise<Record<string, string>> {
  if (!openSkyAccount()) return {}
  if (!token || Date.now() > token.until) {
    const res = await fetch('https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: process.env.OPENSKY_CLIENT_ID!,
        client_secret: process.env.OPENSKY_CLIENT_SECRET!,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch(() => {
      throw new SourceError('sign-in failed')
    })
    if (!res.ok) throw new SourceError(`sign-in HTTP ${res.status}`, res.status)
    const j = (await res.json()) as { access_token: string; expires_in: number }
    token = { value: j.access_token, until: Date.now() + (j.expires_in - 60) * 1000 }
  }
  return { Authorization: `Bearer ${token.value}` }
}

export async function openSky(box?: Box): Promise<Picture> {
  const q = new URLSearchParams({ extended: '1' })
  if (box) {
    q.set('lamin', box.south.toFixed(3))
    q.set('lomin', box.west.toFixed(3))
    q.set('lamax', box.north.toFixed(3))
    q.set('lomax', box.east.toFixed(3))
  }
  const json = (await getJson(`https://opensky-network.org/api/states/all?${q}`, await openSkyHeaders())) as {
    time: number
    states: StateVector[] | null
  }
  const list: Aircraft[] = []
  for (const s of json.states ?? []) {
    const x = fromOpenSky(s, json.time)
    if (x) list.push(x)
  }
  return { src: 'opensky', t: json.time, list }
}

/* ---------------- aviationweather.gov: METAR ---------------- */

export interface Metar {
  id: string
  name: string
  obsTime: number
  raw: string
  tempC: number | null
  dewpC: number | null
  windDir: number | 'VRB' | null
  windKt: number | null
  gustKt: number | null
  visibility: string | null
  qnh: number | null
  category: string | null // VFR, MVFR, IFR, LIFR
  clouds: { cover: string; baseFt: number | null }[]
}

export async function metar(ids: string[]): Promise<Metar[]> {
  const json = (await getJson(`https://aviationweather.gov/api/data/metar?ids=${ids.join(',')}&format=json`)) as Record<string, unknown>[]
  if (!Array.isArray(json)) throw new SourceError('unexpected answer')
  return json.map((m) => ({
    id: String(m.icaoId),
    name: String(m.name ?? ''),
    obsTime: Number(m.obsTime),
    raw: String(m.rawOb ?? ''),
    tempC: (m.temp as number) ?? null,
    dewpC: (m.dewp as number) ?? null,
    windDir: (m.wdir as number | 'VRB') ?? null,
    windKt: (m.wspd as number) ?? null,
    gustKt: (m.wgst as number) ?? null,
    visibility: m.visib == null ? null : String(m.visib),
    qnh: (m.altim as number) ?? null,
    category: (m.fltCat as string) ?? null,
    clouds: ((m.clouds as { cover: string; base: number | null }[]) ?? []).map((c) => ({ cover: c.cover, baseFt: c.base ?? null })),
  }))
}

/* ---------------- aviationweather.gov: TAF ---------------- */

/** one part of a forecast: the base forecast, or a change (BECMG, TEMPO, PROB30…) over a time span */
export interface TafPart {
  from: number // epoch s
  to: number
  change: string | null // FM, BECMG, TEMPO, PROB
  probability: number | null
  windDir: number | 'VRB' | null
  windKt: number | null
  gustKt: number | null
  visibility: string | null
  weather: string | null // "-RA BR"
  clouds: { cover: string; baseFt: number | null }[]
}

export interface Taf {
  id: string
  issued: number
  from: number
  to: number
  raw: string
  parts: TafPart[]
}

export async function taf(ids: string[]): Promise<Taf[]> {
  const json = (await getJson(`https://aviationweather.gov/api/data/taf?ids=${ids.join(',')}&format=json`)) as Record<string, unknown>[]
  if (!Array.isArray(json)) throw new SourceError('unexpected answer')
  return json.map((t) => ({
    id: String(t.icaoId),
    issued: Date.parse(String(t.issueTime)) / 1000,
    from: Number(t.validTimeFrom),
    to: Number(t.validTimeTo),
    raw: String(t.rawTAF ?? ''),
    parts: ((t.fcsts as Record<string, unknown>[]) ?? []).map((f) => ({
      from: Number(f.timeFrom),
      to: Number(f.timeTo),
      change: (f.fcstChange as string) ?? null,
      probability: (f.probability as number) ?? null,
      windDir: (f.wdir as number | 'VRB') ?? null,
      windKt: (f.wspd as number) ?? null,
      gustKt: (f.wgst as number) ?? null,
      visibility: f.visib == null ? null : String(f.visib),
      weather: (f.wxString as string) ?? null,
      clouds: ((f.clouds as { cover: string; base: number | null }[]) ?? []).map((c) => ({ cover: c.cover, baseFt: c.base ?? null })),
    })),
  }))
}

/* ---------------- OpenSky: the track an aircraft has flown on its current flight ---------------- */

export interface TrackPoint {
  t: number // epoch s
  lat: number
  lon: number
  altFt: number | null
  onGround: boolean
}

export async function openSkyTrack(hex: string): Promise<TrackPoint[]> {
  let json: { path?: [number, number | null, number | null, number | null, number | null, boolean][] }
  try {
    json = (await getJson(`https://opensky-network.org/api/tracks/all?icao24=${hex}&time=0`, await openSkyHeaders())) as typeof json
  } catch (e) {
    if (e instanceof SourceError && e.status === 404) return [] // no flight on record right now
    throw e
  }
  return (json.path ?? [])
    .filter((p) => p[1] != null && p[2] != null)
    .map(([t, lat, lon, alt, , onGround]) => ({ t, lat: lat!, lon: lon!, altFt: alt == null ? null : Math.round(alt * 3.28084), onGround }))
}
