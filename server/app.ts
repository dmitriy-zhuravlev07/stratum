import { Hono } from 'hono'
import { compress } from 'hono/compress'
import { cors } from 'hono/cors'
import { type Aircraft, encodeFeed, type Feed } from '../shared/feed.ts'
import { getConnInfo } from '@hono/node-server/conninfo'
import { Backoff, Cache, DailyQuota, Gate, PerClient } from './limits.ts'
import {
  adsbFi,
  adsbLol,
  adsbLolType,
  type Box,
  type Circle,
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

/*
 * Stratum's proxy. The same app runs inside Vite in development (vite.config.ts) and as a small
 * Node server on free hosting (server/node.ts).
 *
 *   GET /api/area?lat=&lon=&nm=   what is around a point: adsb.fi → adsb.lol → OpenSky area
 *   GET /api/global               the whole world, from OpenSky, cached for everyone
 *   GET /api/metar?ids=EGLL,KJFK  current weather at airports
 *   GET /api/taf?ids=EGLL         the forecast for an airport (TAF), cached 15 min
 *   GET /api/track?hex=4b028f     the track flown so far on the current flight (OpenSky)
 *   GET /api/notable              the rare and very large types in the air worldwide (adsb.lol), cached 15 min
 *   GET /api/status               which sources are up and how much allowance is left
 *
 * Aircraft come in the compact column format from shared/feed.ts. When every source fails, the
 * last good answer is sent if there is one; otherwise 503, and the client falls back to the
 * recorded snapshot.
 */

const MAX_NM = 250 // adsb.fi and adsb.lol answer for circles up to 250 nm
const AREA_TTL = 4_000 // a picture of an area is shared by everyone looking at it for 4 s
const GLOBAL_TTL = openSkyAccount() ? 90_000 : 600_000 // 4 credits each: 100 a day without an account
const METAR_TTL = 300_000
const TAF_TTL = 900_000 // forecasts are issued every few hours
const NOTABLE_TTL = 900_000 // rare types move slowly through the lists: a quarter of an hour is fresh enough
/** the types the Alerts page watches: the A380, the 747s, the An-124, the Dreamlifter and the Belugas */
export const NOTABLE_TYPES = ['A388', 'B748', 'B744', 'A124', 'BLCF', 'A337', 'A3ST']
const OPENSKY_KEEP_FOR_GLOBAL = 40 // area fallbacks may not eat the credits the global layer needs

const sources = {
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
const notables = new Cache<Record<string, Aircraft[]>>()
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
    const { value } = await feeds.get(key, AREA_TTL, async () => {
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
    const { value } = await feeds.get('global', GLOBAL_TTL, async () => {
      const p = await globalPicture()
      return encodeFeed(p.src, p.t, p.list)
    })
    return c.json({ ...value, sent: Date.now() / 1000 }, 200, { 'Cache-Control': 'no-store' })
  } catch (e) {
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
  const s = sources.notable
  try {
    const { value, at } = await notables.get('all', NOTABLE_TTL, async () => {
      if (s.backoff.resting()) throw new SourceError(`resting: ${s.backoff.lastError}`)
      if (!s.quota.has(NOTABLE_TYPES.length)) throw new SourceError('daily allowance used')
      const out: Record<string, Aircraft[]> = {}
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
      return out
    })
    return c.json({ at: at / 1000, types: value }, 200, { 'Cache-Control': 'public, max-age=300' })
  } catch (e) {
    const old = notables.any('all')
    if (old) return c.json({ at: old.at / 1000, types: old.value })
    return c.json({ error: (e as Error).message }, 503)
  }
})

app.get('/status', (c) => {
  const s = sources
  const rest = (b: Backoff) => (b.resting() ? { restingS: Math.ceil(b.restsFor() / 1000), lastError: b.lastError } : { up: true })
  const global = feeds.any('global')
  return c.json({
    sources: {
      'adsb.fi': rest(s['adsb.fi'].backoff),
      'adsb.lol': { ...rest(s['adsb.lol'].backoff), leftToday: s['adsb.lol'].quota.left() },
      opensky: { ...rest(s.opensky.backoff), creditsLeftToday: s.opensky.quota.left(), account: openSkyAccount() },
      aviationweather: rest(s.aviationweather.backoff),
      tracks: { ...rest(s.tracks.backoff), leftToday: s.tracks.quota.left() },
      notable: { ...rest(s.notable.backoff), leftToday: s.notable.quota.left() },
    },
    global: global ? { ageS: Math.round(Date.now() / 1000 - global.value.t), aircraft: global.value.n } : null,
  })
})
