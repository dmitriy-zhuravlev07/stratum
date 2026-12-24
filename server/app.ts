import { Hono } from 'hono'
import { compress } from 'hono/compress'
import { cors } from 'hono/cors'
import { type Aircraft, encodeFeed, type Feed, type SourceId } from '../shared/feed.ts'
import { getConnInfo } from '@hono/node-server/conninfo'
import { Backoff, Cache, DailyQuota, Gate, PerClient, PerMinute, takeAll } from './limits.ts'
import {
  adsbFi,
  adsbLol,
  adsbLolType,
  type Box,
  type Circle,
  flyItaly,
  flyItalyKey,
  flyItalyType,
  FLYITALY_MAX_NM,
  metar,
  type Metar,
  taf,
  type Taf,
  openSky,
  openSkyAccount,
  openSkyCost,
  openSkyTrack,
  type Picture,
  SourceError,
  type TrackPoint,
} from './sources.ts'
import { isQuiet, WORLD_CIRCLES } from './world.ts'

/*
 * Stratum's proxy. The same app runs inside Vite in development (vite.config.ts) and as a small
 * Node server on free hosting (server/node.ts).
 *
 *   GET /api/area?lat=&lon=&nm=   what is around a point: FlyItalyADSB (with a key) → adsb.fi → adsb.lol → OpenSky area
 *   GET /api/global?lat=&lon=     the whole world, from OpenSky, cached for everyone; without it, put
 *                                 together from FlyItalyADSB circles, those nearest lat, lon first
 *   GET /api/metar?ids=EGLL,KJFK  current weather at airports
 *   GET /api/taf?ids=EGLL         the forecast for an airport (TAF), cached 15 min
 *   GET /api/track?hex=4b028f     the track flown so far on the current flight (OpenSky)
 *   GET /api/notable              the rare and very large types in the air worldwide, cached 15 min
 *   GET /api/status               which sources are up and how much allowance is left
 *
 * Aircraft come in the compact column format from shared/feed.ts. When every source fails, the
 * last good answer is sent if there is one; otherwise 503, and the client falls back to the
 * recorded snapshot.
 */

const MAX_NM = 250 // adsb.fi and adsb.lol answer for circles up to 250 nm
// Which sources to use. FlyItalyADSB joins in when it has a key. KEYLESS_SOURCES=0 leaves out adsb.fi,
// adsb.lol and OpenSky: they count (or refuse) by address, so on Cloudflare, where addresses are
// shared with everyone else's Workers, asking them only wastes their time and the visitor's.
const FLYITALY = flyItalyKey()
const KEYLESS = process.env.KEYLESS_SOURCES !== '0'
// a picture of an area is shared by everyone looking at it for 4 s; for 8 s from FlyItalyADSB, so a
// page left open all day stays within the month's allowance
const AREA_TTL = FLYITALY ? 8_000 : 4_000
const GLOBAL_TTL = openSkyAccount() ? 90_000 : 600_000 // 4 credits each: 100 a day without an account
const METAR_TTL = 300_000
const TAF_TTL = 900_000 // forecasts are issued every few hours
const NOTABLE_TTL = 900_000 // rare types move slowly through the lists: a quarter of an hour is fresh enough
/** the types the Alerts page watches: the A380, the 747s, the An-124, the Dreamlifter and the Belugas */
export const NOTABLE_TYPES = ['A388', 'B748', 'B744', 'A124', 'BLCF', 'A337', 'A3ST']
const OPENSKY_KEEP_FOR_GLOBAL = 40 // area fallbacks may not eat the credits the global layer needs

const FLYITALY_BACKGROUND = 14 // requests a minute for the world layer and the rare types, at most
const FLYITALY_KEEP_TODAY = 3000 // of its requests a day, how many the world layer leaves for areas

const sources = {
  // Under the plan's 30 a minute and 300,000 a month. Neither side can take the whole minute: of its 28
  // the areas under people's cameras are sure of 14, the world layer and the rare types of 8.
  flyitaly: { minute: new PerMinute(28), areas: new PerMinute(20), background: new PerMinute(FLYITALY_BACKGROUND), quota: new DailyQuota(9600), backoff: new Backoff() },
  'adsb.fi': { gate: new Gate(1100), backoff: new Backoff() },
  'adsb.lol': { quota: new DailyQuota(500), backoff: new Backoff() },
  opensky: { quota: new DailyQuota(openSkyAccount() ? 4000 : 400), backoff: new Backoff() },
  aviationweather: { backoff: new Backoff() },
  // OpenSky's track endpoint is separate from the state allowance; keep to a modest pace anyway
  tracks: { gate: new Gate(1000), quota: new DailyQuota(1000), backoff: new Backoff() },
  // the per-type lists: their own allowance, one request a second, so the map's areas never go short
  notable: { gate: new Gate(1100), quota: new DailyQuota(700), backoff: new Backoff() },
}

const feeds = new Cache<Feed>()
const metars = new Cache<Metar[]>()
const tafs = new Cache<Taf[]>()
const tracks = new Cache<TrackPoint[]>(500)
const notables = new Cache<{ src: SourceId; types: Record<string, Aircraft[]> }>()
const TRACK_TTL = 60_000

/** 429 and 403 mean "too much": rest longer than after an ordinary hiccup */
function failed(b: Backoff, e: unknown) {
  const status = e instanceof SourceError ? e.status : 0
  b.fail(e instanceof Error ? e.message : 'error', status === 429 || status === 403 ? 60_000 : 10_000)
}

async function attempt(b: Backoff, load: () => Promise<Picture>) {
  try {
    const p = await load()
    b.ok()
    return p
  } catch (e) {
    failed(b, e)
    return null
  }
}

function boxOf({ lat, lon, nm }: Circle): Box {
  const dLat = nm / 60
  const dLon = nm / (60 * Math.max(Math.cos((lat * Math.PI) / 180), 0.05))
  return {
    south: Math.max(-90, lat - dLat),
    north: Math.min(90, lat + dLat),
    west: Math.max(-180, lon - dLon),
    east: Math.min(180, lon + dLon),
  }
}

async function areaPicture(circle: Circle): Promise<Picture> {
  const fia = sources.flyitaly
  if (FLYITALY && !fia.backoff.resting() && fia.quota.has(1) && takeAll(fia.minute, fia.areas)) {
    fia.quota.spend(1)
    const p = await attempt(fia.backoff, () => flyItaly(circle))
    if (p) return p
  }
  if (!KEYLESS) throw new SourceError(FLYITALY ? 'FlyItalyADSB is down or over its limit' : 'no source is set up: FLYITALYADSB_API_KEY is missing')
  const fi = sources['adsb.fi']
  if (!fi.backoff.resting() && (await fi.gate.acquire(1500))) {
    const p = await attempt(fi.backoff, () => adsbFi(circle))
    if (p) return p
  }
  const lol = sources['adsb.lol']
  if (!lol.backoff.resting() && lol.quota.has(1)) {
    lol.quota.spend(1)
    const p = await attempt(lol.backoff, () => adsbLol(circle))
    if (p) return p
  }
  const os = sources.opensky
  const box = boxOf(circle)
  const cost = openSkyCost(box)
  if (!os.backoff.resting() && os.quota.left() - cost >= OPENSKY_KEEP_FOR_GLOBAL) {
    os.quota.spend(cost)
    const p = await attempt(os.backoff, () => openSky(box))
    if (p) return p
  }
  throw new SourceError('every source is down or over its limit')
}

/*
 * The world without OpenSky: circles over the parts of it with aircraft to hear, kept
 * here and refreshed a few at a time while somebody is looking, the ones nearest their map first. The
 * lists of rare types are kept up in the same queue, one request a type.
 */
// 11 requests a minute between them, out of the 14 there are
const CIRCLE_TTL = 480_000
const QUIET_TTL = 720_000
const CIRCLES_FIRST = 7 // the sky around the first visitor, then the rare types: both fit in the first minute
const CIRCLE_DROP = 1_200_000 // older than this the positions are worth nothing
const circles = new Map<number, Picture>()
let worldFeed: Feed | null = null // the circles put together; null when one has changed since
let filling: Promise<void> | null = null

const circleAge = (i: number) => Date.now() - (circles.get(i)?.t ?? 0) * 1000

const rare = new Map<string, { at: number; list: Aircraft[] }>()
const rareDue = () => NOTABLE_TYPES.filter((t) => Date.now() - (rare.get(t)?.at ?? 0) > NOTABLE_TTL)

let looking = { lat: 50, lon: 10 } // the middle of the last map that asked for the world

async function fillNow(rareFirst: boolean) {
  const s = sources.flyitaly
  const { lat, lon } = looking
  const far = ([la, lo]: readonly [number, number]) =>
    Math.hypot(la - lat, (((lo - lon + 540) % 360) - 180) * Math.cos((((la + lat) / 2) * Math.PI) / 180))
  const skies = (s.quota.has(FLYITALY_KEEP_TODAY) ? WORLD_CIRCLES.map((_, i) => i) : [])
    .filter((i) => circleAge(i) > (isQuiet(i) ? QUIET_TTL : CIRCLE_TTL))
    .sort((a, b) => Number(circles.has(a)) - Number(circles.has(b)) || far(WORLD_CIRCLES[a]) - far(WORLD_CIRCLES[b]))
    .map((i) => async () => {
      s.quota.spend(1)
      const [la, lo] = WORLD_CIRCLES[i]
      const p = await attempt(s.backoff, () => flyItaly({ lat: la, lon: lo, nm: FLYITALY_MAX_NM }))
      if (!p) return
      circles.set(i, p)
      worldFeed = null
    })
  const types = rareDue().map((t) => async () => {
    s.quota.spend(1)
    const p = await attempt(s.backoff, () => flyItalyType(t))
    if (p) rare.set(t, { at: Date.now(), list: p.list.filter((a) => !a.onGround) })
  })
  const before = rareFirst ? 0 : Math.max(0, CIRCLES_FIRST - circles.size)
  const queue = [...skies.slice(0, before), ...types, ...skies.slice(before)]
  const next = async () => {
    while (queue.length && !s.backoff.resting() && s.quota.has(1) && takeAll(s.minute, s.background)) await queue.shift()!()
  }
  await Promise.all([next(), next(), next()])
}

/** brings the circles and the rare types up to date as far as this minute's share goes */
function fill(rareFirst = false) {
  return (filling ??= fillNow(rareFirst).finally(() => (filling = null)))
}

function world(): Feed | null {
  for (const i of circles.keys())
    if (circleAge(i) > CIRCLE_DROP) {
      circles.delete(i)
      worldFeed = null
    }
  if (!circles.size) return null
  if (worldFeed) return worldFeed
  // the circles overlap: each aircraft once, from its newest position
  const t = Math.max(...[...circles.values()].map((p) => p.t))
  const seen = new Map<string, Aircraft>()
  for (const p of circles.values())
    for (const a of p.list) {
      const ageS = a.ageS + (t - p.t)
      const had = seen.get(a.hex)
      if (!had || ageS < had.ageS) seen.set(a.hex, { ...a, ageS })
    }
  return (worldFeed = { ...encodeFeed('flyitaly', t, [...seen.values()]), partial: circles.size < WORLD_CIRCLES.length })
}

async function globalPicture(): Promise<Picture> {
  const os = sources.opensky
  if (os.backoff.resting()) throw new SourceError(`OpenSky resting: ${os.backoff.lastError}`)
  if (!os.quota.has(4)) throw new SourceError('OpenSky allowance used up for today')
  os.quota.spend(4)
  const p = await attempt(os.backoff, () => openSky())
  if (!p) throw new SourceError(`OpenSky: ${os.backoff.lastError}`)
  return p
}

const num = (v: string | undefined) => (v == null || v === '' ? NaN : Number(v))

export const app = new Hono().basePath('/api')

app.use('*', cors({ origin: process.env.ALLOWED_ORIGIN ?? '*', allowMethods: ['GET'] }))
app.use('*', compress())

// Behind a reverse proxy (most hosts) every request comes from the proxy's address: TRUST_PROXY=1
// reads the visitor's from X-Forwarded-For instead. Off by default, since anyone can send that header.
const perClient = new PerClient(Number(process.env.RATE_LIMIT_PER_MIN ?? 120))
app.use('*', async (c, next) => {
  let client = 'local'
  if (process.env.TRUST_PROXY === '1') client = c.req.header('x-forwarded-for')?.split(',')[0].trim() || client
  else {
    try {
      client = getConnInfo(c).remote.address ?? client
    } catch {
      /* no socket to ask (not running on Node's server): one shared allowance */
    }
  }
  const wait = perClient.take(client)
  if (wait) return c.json({ error: 'too many requests, slow down' }, 429, { 'Retry-After': String(wait) })
  await next()
})

/** Several places watched at once share the areas' part of the minute: each is refreshed a little less often. */
const watched = new Map<string, number>()
function areaTtl(key: string) {
  const now = Date.now()
  watched.set(key, now)
  for (const [k, t] of watched) if (now - t > 20_000) watched.delete(k)
  return FLYITALY ? Math.max(AREA_TTL, (watched.size * 60_000) / (28 - FLYITALY_BACKGROUND)) : AREA_TTL
}

app.get('/area', async (c) => {
  const lat = num(c.req.query('lat'))
  const lon = num(c.req.query('lon'))
  const nm = num(c.req.query('nm'))
  if (!(Math.abs(lat) <= 85 && Math.abs(lon) <= 180 && nm > 0)) return c.json({ error: 'lat, lon and nm are required' }, 400)

  // Snap to a grid so people looking at roughly the same place share one upstream request.
  // The snap moves the centre by up to ~9 nm, so the radius grows by as much.
  const q = { lat: Math.round(lat * 4) / 4, lon: Math.round(lon * 4) / 4 }
  const radius = Math.min(MAX_NM, Math.ceil((Math.min(nm, MAX_NM) + 10) / 25) * 25)
  const key = `${q.lat},${q.lon},${radius}`

  try {
    const { value } = await feeds.get(key, areaTtl(key), async () => {
      const p = await areaPicture({ ...q, nm: radius })
      return encodeFeed(p.src, p.t, p.list)
    })
    return c.json({ ...value, sent: Date.now() / 1000 }, 200, { 'Cache-Control': 'no-store' })
  } catch (e) {
    const old = feeds.any(key)
    if (old) return c.json({ ...old.value, sent: Date.now() / 1000 }, 200, { 'Cache-Control': 'no-store' })
    return c.json({ error: (e as Error).message }, 503)
  }
})

app.get('/global', async (c) => {
  try {
    if (!KEYLESS) throw new SourceError(FLYITALY ? 'FlyItalyADSB is down or over its limit' : 'no source is set up: FLYITALYADSB_API_KEY is missing')
    const { value } = await feeds.get('global', GLOBAL_TTL, async () => {
      const p = await globalPicture()
      return encodeFeed(p.src, p.t, p.list)
    })
    return c.json({ ...value, sent: Date.now() / 1000 }, 200, { 'Cache-Control': 'no-store' })
  } catch (e) {
    if (FLYITALY) {
      const lat = num(c.req.query('lat'))
      const lon = num(c.req.query('lon'))
      if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) looking = { lat, lon }
      const filled = fill()
      // what is here already goes out at once; the very first visitor waits a moment for some of it
      if (!circles.size) await Promise.race([filled, new Promise((r) => setTimeout(r, 4000))])
      const w = world()
      if (w) return c.json({ ...w, sent: Date.now() / 1000 }, 200, { 'Cache-Control': 'no-store' })
    }
    const old = feeds.any('global')
    if (old) return c.json({ ...old.value, sent: Date.now() / 1000 }, 200, { 'Cache-Control': 'no-store' })
    return c.json({ error: (e as Error).message }, 503)
  }
})

app.get('/metar', async (c) => {
  const ids = [...new Set((c.req.query('ids') ?? '').toUpperCase().split(','))].filter((s) => /^[A-Z0-9]{3,4}$/.test(s)).sort()
  if (!ids.length || ids.length > 20) return c.json({ error: 'ids: 1–20 ICAO codes' }, 400)
  const key = ids.join(',')
  const b = sources.aviationweather.backoff
  try {
    if (b.resting() && !metars.fresh(key, METAR_TTL)) throw new SourceError(`resting: ${b.lastError}`)
    const { value, at } = await metars.get(key, METAR_TTL, async () => {
      try {
        const m = await metar(ids)
        b.ok()
        return m
      } catch (e) {
        failed(b, e)
        throw e
      }
    })
    return c.json({ at: at / 1000, metars: value }, 200, { 'Cache-Control': 'public, max-age=120' })
  } catch (e) {
    const old = metars.any(key)
    if (old) return c.json({ at: old.at / 1000, metars: old.value })
    return c.json({ error: (e as Error).message }, 503)
  }
})

app.get('/taf', async (c) => {
  const ids = [...new Set((c.req.query('ids') ?? '').toUpperCase().split(','))].filter((s) => /^[A-Z0-9]{4}$/.test(s)).sort()
  if (!ids.length || ids.length > 5) return c.json({ error: 'ids: 1–5 ICAO codes' }, 400)
  const key = ids.join(',')
  const b = sources.aviationweather.backoff
  try {
    if (b.resting() && !tafs.fresh(key, TAF_TTL)) throw new SourceError(`resting: ${b.lastError}`)
    const { value, at } = await tafs.get(key, TAF_TTL, async () => {
      try {
        const t = await taf(ids)
        b.ok()
        return t
      } catch (e) {
        failed(b, e)
        throw e
      }
    })
    return c.json({ at: at / 1000, tafs: value }, 200, { 'Cache-Control': 'public, max-age=600' })
  } catch (e) {
    const old = tafs.any(key)
    if (old) return c.json({ at: old.at / 1000, tafs: old.value })
    return c.json({ error: (e as Error).message }, 503)
  }
})

app.get('/track', async (c) => {
  const hex = (c.req.query('hex') ?? '').toLowerCase()
  if (!/^[0-9a-f]{6}$/.test(hex)) return c.json({ error: 'hex: a 6-digit ICAO address' }, 400)
  const s = sources.tracks
  try {
    const { value, at } = await tracks.get(hex, TRACK_TTL, async () => {
      if (!KEYLESS) throw new SourceError('tracks come from OpenSky, which is turned off here')
      if (s.backoff.resting()) throw new SourceError(`resting: ${s.backoff.lastError}`)
      if (!s.quota.has(1) || !(await s.gate.acquire(3000))) throw new SourceError('busy, try again shortly')
      s.quota.spend(1)
      try {
        const path = await openSkyTrack(hex)
        s.backoff.ok()
        return path
      } catch (e) {
        failed(s.backoff, e)
        throw e
      }
    })
    return c.json({ at: at / 1000, path: value }, 200, { 'Cache-Control': 'no-store' })
  } catch (e) {
    const old = tracks.any(hex)
    if (old) return c.json({ at: old.at / 1000, path: old.value })
    return c.json({ error: (e as Error).message }, 503)
  }
})

app.get('/notable', async (c) => {
  if (FLYITALY) {
    const missing = () => NOTABLE_TYPES.some((t) => !rare.has(t))
    const filled = rareDue().length ? fill(true) : null
    if (missing()) await filled
    if (!missing()) {
      const lists = NOTABLE_TYPES.map((t) => [t, rare.get(t)!] as const)
      const types = Object.fromEntries(lists.map(([t, l]) => [t, l.list]))
      return c.json({ at: Math.min(...lists.map(([, l]) => l.at)) / 1000, src: 'flyitaly', types }, 200, { 'Cache-Control': 'public, max-age=300' })
    }
    // some types came, the rest with the next minute's share: the page asks again soon
    if (!KEYLESS) return c.json({ error: 'still collecting the lists', partial: !sources.flyitaly.backoff.resting() }, 503)
  }
  const s = sources.notable
  try {
    const { value, at } = await notables.get('all', NOTABLE_TTL, async () => {
      const out: Record<string, Aircraft[]> = {}
      if (!KEYLESS) throw new SourceError('no source for the per-type lists right now')
      if (s.backoff.resting()) throw new SourceError(`resting: ${s.backoff.lastError}`)
      if (!s.quota.has(NOTABLE_TYPES.length)) throw new SourceError('daily allowance used')
      for (const t of NOTABLE_TYPES) {
        if (!(await s.gate.acquire(15_000))) throw new SourceError('busy, try again shortly')
        s.quota.spend(1)
        try {
          out[t] = (await adsbLolType(t)).list.filter((a) => !a.onGround)
          s.backoff.ok()
        } catch (e) {
          failed(s.backoff, e)
          throw e
        }
      }
      return { src: 'adsb.lol' as const, types: out }
    })
    return c.json({ at: at / 1000, ...value }, 200, { 'Cache-Control': 'public, max-age=300' })
  } catch (e) {
    const old = notables.any('all')
    if (old) return c.json({ at: old.at / 1000, ...old.value })
    return c.json({ error: (e as Error).message }, 503)
  }
})

app.get('/status', (c) => {
  const s = sources
  const rest = (b: Backoff) => (b.resting() ? { restingS: Math.ceil(b.restsFor() / 1000), lastError: b.lastError } : { up: true })
  const off = { off: true }
  const global = feeds.any('global')?.value ?? world()
  return c.json({
    sources: {
      flyitaly: FLYITALY ? { ...rest(s.flyitaly.backoff), leftToday: s.flyitaly.quota.left() } : off,
      'adsb.fi': KEYLESS ? rest(s['adsb.fi'].backoff) : off,
      'adsb.lol': KEYLESS ? { ...rest(s['adsb.lol'].backoff), leftToday: s['adsb.lol'].quota.left() } : off,
      opensky: KEYLESS ? { ...rest(s.opensky.backoff), creditsLeftToday: s.opensky.quota.left(), account: openSkyAccount() } : off,
      aviationweather: rest(s.aviationweather.backoff),
      tracks: KEYLESS ? { ...rest(s.tracks.backoff), leftToday: s.tracks.quota.left() } : off,
      notable: KEYLESS ? { ...rest(s.notable.backoff), leftToday: s.notable.quota.left() } : off,
    },
    global: global ? { ageS: Math.round(Date.now() / 1000 - global.t), aircraft: global.n } : null,
  })
})
