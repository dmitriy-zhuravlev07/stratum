/// <reference lib="webworker" />
import { type Aircraft, decodeFeed, type Feed } from '../../shared/feed.ts'
import { type Motion, motionOf, type Packed, packAircraft } from '../map/pack'
import {
  airlineOf,
  ALT_BIN_FT,
  ALT_MAX_FT,
  type FeedFilter,
  type FeedStats,
  type FeedStatus,
  type FromWorker,
  type Alerts,
  type Busy,
  type EmergencySeen,
  BUSY_FT,
  BUSY_NM,
  type Insights,
  type LayerStatus,
  type Live,
  NO_FILTER,
  SPEED_BIN_KT,
  SPEED_MAX_KT,
  HOUR_BINS,
  SQUARE_DEG,
  type TablePage,
  type TableRequest,
  type Sim,
  type ToWorker,
  type TrailPoint,
  type View,
} from './protocol'
import { SILHOUETTE_ORDER, silhouetteFor, type Silhouette } from '../map/silhouettes'
import { countryOfHex } from './registry'
import { API } from './api'
import { JUMP_KT, JUMP_SLACK_NM, nmBetween } from './geo'

/*
 * The feed worker: polls the proxy, merges what comes back and hands the map finished GPU buffers.
 *
 *  - The visible area is refreshed every 5 s (adsb.fi and its fallbacks, behind /api/area).
 *  - When the view is wider than one area request can cover, the world layer (/api/global) fills
 *    in the rest. Inside the area circle fresh data wins and world-layer aircraft are dropped, so
 *    a plane that has landed does not linger as a ghost from an older picture.
 *  - If nothing at all can be loaded, the recorded snapshot is shown and the status says so.
 *  - Nothing is polled while the page is hidden.
 */

declare const self: DedicatedWorkerGlobalScope

const AREA_EVERY = 5_000
const GLOBAL_EVERY = 60_000 // the proxy caches the world for minutes; this only picks up new pictures
const PARTIAL_EVERY = 15_000 // while the proxy is still putting the world together
const SNAPSHOT_AFTER = 3_000 // no live aircraft by then: show the snapshot while the sources still try
const AREA_MAX_NM = 250
const AREA_USEFUL_NM = 3000 // beyond this the view is most of the globe and one 250 nm area adds little
const FRESH_S = 20 // the visible area counts as live up to this age
const WORLD_FRESH_S = 180 // the world layer is cached for minutes; older than this it is called delayed

type Entry = Aircraft & { fix: number } // fix: epoch s of the position, on this computer's clock

interface Layer {
  entries: Entry[]
  status: LayerStatus | null
  lastTry: number
  error: string | null
  circle?: { lat: number; lon: number; nm: number }
}

let clockBase = 0
let view: View | null = null
let visible = true
let stress = 0
let snapshotTried = false
let usingSnapshot = false
let offline = false
let sim: Sim | undefined
let selected: string | null = null
let filter: FeedFilter = NO_FILTER

const area: Layer = { entries: [], status: null, lastTry: 0, error: null }
const world: Layer = { entries: [], status: null, lastTry: 0, error: null }
const snapshot: Layer = { entries: [], status: null, lastTry: 0, error: null }

const post = (m: FromWorker, transfer: Transferable[] = []) => self.postMessage(m, transfer)
const now = () => Date.now() / 1000

const needsWorld = () => view != null && view.nm > AREA_MAX_NM
const wantsArea = () => view != null && view.nm <= AREA_USEFUL_NM

/** Turns a proxy answer into entries with fix times on this computer's clock. */
function entries(f: Feed, rebase = false): { list: Entry[]; status: LayerStatus } {
  const recv = now()
  // how old the picture was when it reached us; the snapshot is replayed as if taken just now
  const pictureAge = rebase ? 0 : Math.max(0, f.sent - f.t)
  const list = decodeFeed(f).map((a) => ({
    ...a,
    // a few transponders report nonsense (FL1125): nothing civil flies above ~60,000 ft
    altFt: a.altFt != null && a.altFt > 60000 ? null : a.altFt,
    fix: recv - pictureAge - a.ageS,
  }))
  return {
    list,
    status: { src: f.src, ageS: pictureAge, at: recv, aircraft: f.n, partial: f.partial },
  }
}

async function getFeed(url: string): Promise<Feed> {
  // never wait forever: a hung request would hold up every answer that waits on it
  if (sim === 'nodata') throw new Error('simulated: no source answers')
  const res = await fetch(url, { signal: AbortSignal.timeout(25_000) })
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as {
      error?: string
    } | null
    throw new Error(body?.error ?? `HTTP ${res.status}`)
  }
  const f = (await res.json()) as Feed
  if (sim === 'delayed') f.t -= 400
  return f
}

/*
 * Trails: every position this page has seen, per aircraft, so a selected flight has a line behind
 * it even when OpenSky's track is unavailable (its anonymous track quota runs out). Area polls add a
 * point every few seconds, the world layer about once a minute. Aircraft unseen for 20 minutes are
 * dropped; at most 720 points each (an hour at 5 s).
 */
const trails = new Map<string, TrailPoint[]>()
const TRAIL_MAX = 720
const TRAIL_DROP_S = 20 * 60
let trailSentFor = ''

/** positions a trail refused in a row: a bad fix is one; several mean the trail itself was wrong */
const refused = new Map<string, number>()

function record(list: Entry[]) {
  for (const a of list) {
    let tr = trails.get(a.hex)
    if (!tr) trails.set(a.hex, (tr = []))
    // on the ground the trail starts over from here: the next take-off is a new flight, and the
    // line must not run on from the one before (an aircraft turned round in an hour)
    if (a.onGround) {
      tr.length = 0
      tr.push([a.fix, a.lon, a.lat])
      continue
    }
    const last = tr[tr.length - 1]
    if (last && a.fix <= last[0] + 3) continue
    if (last && last[1] === a.lon && last[2] === a.lat) continue
    // a point older than the last one comes from a staler layer: it would draw a zigzag
    if (last && a.fix < last[0]) continue
    // a position hundreds of miles off (a bad decode) would draw a spike there and back
    if (last && nmBetween(last[2], last[1], a.lat, a.lon) > JUMP_SLACK_NM + ((a.fix - last[0]) / 3600) * JUMP_KT) {
      const n = (refused.get(a.hex) ?? 0) + 1
      refused.set(a.hex, n)
      if (n < 3) continue
      tr.length = 0 // it keeps being "off": the old line was the wrong one
    }
    refused.delete(a.hex)
    tr.push([a.fix, a.lon, a.lat])
    if (tr.length > TRAIL_MAX) tr.splice(0, tr.length - TRAIL_MAX)
  }
  const cut = Date.now() / 1000 - TRAIL_DROP_S
  for (const [hex, tr] of trails)
    if (tr[tr.length - 1][0] < cut) {
      trails.delete(hex)
      refused.delete(hex)
    }
}

/*
 * What each airframe is: the detailed area feeds name the type and registration, the world layer
 * (OpenSky) does not. An airframe keeps its type, so whatever the page has learned fills the gaps in
 * the world layer: the table, search and the type filter see more than the area in view.
 */
const idents = new Map<string, { type: string; reg: string; category: number }>()
const IDENTS_MAX = 60000

function learn(list: Entry[]) {
  for (const a of list) {
    if (!a.type && !a.reg) continue
    idents.delete(a.hex) // re-inserted last: the oldest go first when the memory is full
    idents.set(a.hex, { type: a.type, reg: a.reg, category: a.category })
  }
  if (idents.size > IDENTS_MAX) for (const hex of [...idents.keys()].slice(0, idents.size - IDENTS_MAX)) idents.delete(hex)
}

function fillIn(list: Entry[]) {
  for (const a of list) {
    if (a.type && a.reg) continue
    const k = idents.get(a.hex)
    if (!k) continue
    if (!a.type) a.type = k.type
    if (!a.reg) a.reg = k.reg
    if (!a.category) a.category = k.category
  }
}

async function loadArea() {
  if (!view) return
  area.lastTry = Date.now()
  const circle = {
    lat: view.lat,
    lon: view.lon,
    nm: Math.min(view.nm, AREA_MAX_NM),
  }
  try {
    const f = await getFeed(`${API}/api/area?lat=${circle.lat.toFixed(3)}&lon=${circle.lon.toFixed(3)}&nm=${Math.ceil(circle.nm)}`)
    const { list, status } = entries(f)
    area.entries = list
    record(list)
    learn(list)
    fillIn(world.entries)
    area.status = status
    area.circle = circle
    area.error = null
  } catch (e) {
    area.error = (e as Error).message
  }
}

/** a circle the map isn't looking at, asked for on its own (the airport page); not kept as a layer */
async function loadNear(c: { lat: number; lon: number; nm: number }): Promise<Entry[]> {
  try {
    const f = await getFeed(`${API}/api/area?lat=${c.lat.toFixed(3)}&lon=${c.lon.toFixed(3)}&nm=${Math.ceil(Math.min(c.nm, AREA_MAX_NM))}`)
    const { list } = entries(f)
    record(list)
    learn(list)
    return list
  } catch {
    return [] // the world layer still answers, less fresh
  }
}

/** the world layer; callers that ask while it is already on its way share that one request */
let worldLoading: Promise<void> | null = null
function loadWorld() {
  worldLoading ??= fetchWorld().finally(() => (worldLoading = null))
  return worldLoading
}

async function fetchWorld() {
  world.lastTry = Date.now()
  try {
    const { list, status } = entries(await getFeed(`${API}/api/global${view ? `?lat=${view.lat.toFixed(1)}&lon=${view.lon.toFixed(1)}` : ''}`))
    fillIn(list)
    world.entries = list
    record(list)
    world.status = status
    world.error = null
    // a point of the session's curve only from a whole world, or it would climb as the parts come in
    if (!status.partial) sample()
  } catch (e) {
    world.error = (e as Error).message
  }
}

async function loadSnapshot() {
  snapshotTried = true
  try {
    if (sim === 'nodata') throw new Error('simulated: no snapshot')
    const res = await fetch('/data/snapshot.json')
    const { list, status } = entries((await res.json()) as Feed, true)
    snapshot.entries = list
    snapshot.status = status
  } catch (e) {
    snapshot.error = (e as Error).message
  }
}

/* ---------------- merge and hand over ---------------- */

function merged(): Entry[] {
  const haveLive = area.entries.length > 0 || world.entries.length > 0
  usingSnapshot = !haveLive && snapshot.entries.length > 0
  if (usingSnapshot) return snapshot.entries

  const out: Entry[] = []
  const seen = new Set<string>()
  for (const a of area.entries) {
    out.push(a)
    seen.add(a.hex)
  }
  if (needsWorld() && world.entries.length) {
    const c = area.entries.length ? area.circle : undefined
    for (const a of world.entries) {
      if (seen.has(a.hex)) continue
      if (c && nmBetween(c.lat, c.lon, a.lat, a.lon) < c.nm) continue
      out.push(a)
    }
  }
  return out
}

function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
}

/** prototype stress test: jittered copies of real aircraft, same density pattern */
function padded(list: Entry[]): Entry[] {
  if (stress <= list.length || !list.length) return list
  const r = rng(42)
  const out = list.slice()
  while (out.length < stress) {
    const a = list[Math.floor(r() * list.length)]
    out.push({
      ...a,
      hex: `${a.hex}-${out.length}`,
      lon: ((a.lon + (r() - 0.5) * 6 + 540) % 360) - 180,
      lat: Math.max(-80, Math.min(80, a.lat + (r() - 0.5) * 4)),
      track: ((a.track ?? 0) + (r() - 0.5) * 90 + 360) % 360,
      emergency: false,
    })
  }
  return out
}

/* ---------------- filters and what is in the data ---------------- */

/** keepSelected: the map always shows the selected aircraft; the table does not make that exception */
function passes(a: Entry, f: FeedFilter, keepSelected = true) {
  if (keepSelected && a.hex === selected) return true
  if (f.emergencies && !a.emergency) return false
  if (f.status === 'air' && a.onGround) return false
  if (f.status === 'ground' && !a.onGround) return false
  if (f.alt) {
    const ft = a.onGround ? 0 : a.altFt
    if (ft == null || ft < f.alt[0] || ft > f.alt[1]) return false
  }
  if (f.categories.length && !f.categories.includes(silhouetteFor(a.category))) return false
  if (f.airlines.length && !f.airlines.includes(airlineOf(a.callsign))) return false
  if (f.types.length && !f.types.includes(a.type)) return false
  return true
}

const isAny = (f: FeedFilter) =>
  !f.alt && !f.categories.length && !f.airlines.length && !f.types.length && f.status === 'any' && !f.emergencies

function statsOf(list: Entry[]): FeedStats {
  const alt = new Array(ALT_MAX_FT / ALT_BIN_FT).fill(0)
  const categories = Object.fromEntries(SILHOUETTE_ORDER.map((s) => [s, 0])) as Record<Silhouette, number>
  const airlines = new Map<string, number>()
  const types = new Map<string, number>()
  for (const a of list) {
    const ft = a.onGround ? 0 : a.altFt
    if (ft != null) alt[Math.min(alt.length - 1, Math.max(0, Math.floor(ft / ALT_BIN_FT)))]++
    categories[silhouetteFor(a.category)]++
    const al = airlineOf(a.callsign)
    if (al) airlines.set(al, (airlines.get(al) ?? 0) + 1)
    if (a.type) types.set(a.type, (types.get(a.type) ?? 0) + 1)
  }
  const top = (m: Map<string, number>) => [...m].sort((x, y) => y[1] - x[1]).slice(0, 400)
  return {
    total: list.length,
    alt,
    categories,
    airlines: top(airlines),
    types: top(types),
  }
}

/** everything loaded, each aircraft once: search looks beyond what the current view needs */
function everything(): Entry[] {
  const out = new Map<string, Entry>()
  // the recorded snapshot only when there is nothing live: it would add aircraft long landed
  const layers = world.entries.length || area.entries.length ? [world, area] : [snapshot]
  for (const l of layers) for (const a of l.entries) out.set(a.hex, a)
  return [...out.values()]
}

/*
 * The Flights table. Sorting ~10,000 rows takes a few milliseconds, so every window is cut from a
 * fresh sort of everything known: the rows the page shows are always current. Unknown values sort
 * last whichever the direction.
 */
const tableKey: Record<TableRequest['sort'], (a: Entry) => string | number | null> = {
  flight: (a) => a.callsign || a.reg || null,
  type: (a) => a.type || null,
  reg: (a) => a.reg || null,
  alt: (a) => (a.onGround ? 0 : a.altFt),
  speed: (a) => a.speedKt,
  vrate: (a) => (a.onGround ? null : a.vRateFpm),
  squawk: (a) => a.squawk || null,
  seen: (a) => -a.fix,
}

function table(req: TableRequest): TablePage {
  const known = everything()
  const s = req.q.trim().toUpperCase().replace(/[\s-]/g, '')
  const rows = known.filter((a) => {
    if (!isAny(filter) && !passes(a, filter, false)) return false
    if (!s) return true
    return a.callsign.includes(s) || a.reg.replace(/-/g, '').includes(s) || a.hex.toUpperCase().startsWith(s) || a.type === s
  })
  const key = tableKey[req.sort]
  const keyed = rows.map((a) => ({ a, k: key(a) }))
  keyed.sort((x, y) => {
    if (x.k == null || y.k == null) return x.k == null ? (y.k == null ? 0 : 1) : -1
    const c = typeof x.k === 'string' ? x.k.localeCompare(y.k as string) : x.k - (y.k as number)
    return c * req.dir || (x.a.callsign || x.a.hex).localeCompare(y.a.callsign || y.a.hex)
  })
  const offset = Math.max(0, Math.min(req.offset, keyed.length))
  return { total: keyed.length, all: known.length, offset, rows: keyed.slice(offset, offset + req.limit).map((r) => live(r.a)!) }
}

/*
 * Insights: the whole sky Stratum knows, counted. The session's curve gets a point at every new
 * world picture (the proxy refreshes it every few minutes); the first one also keeps how busy each
 * square was, so the page can say how the busiest squares have changed since.
 */
const history: [number, number][] = []
let firstSquares: Map<string, number> | null = null
const squareOf = (a: Entry) => `${Math.floor(a.lat / SQUARE_DEG)},${Math.floor(a.lon / SQUARE_DEG)}`

function sample() {
  if (!world.status) return
  const t = Math.round(world.status.at - world.status.ageS)
  if (history.length && t - history[history.length - 1][0] < 30) return // the same picture again
  const air = everything().filter((a) => !a.onGround)
  history.push([t, air.length])
  if (!firstSquares) {
    firstSquares = new Map()
    for (const a of air) firstSquares.set(squareOf(a), (firstSquares.get(squareOf(a)) ?? 0) + 1)
  }
}

function insights(): Insights {
  const known = everything()
  const air = known.filter((a) => !a.onGround)
  const airlines = new Map<string, number>()
  const countries = new Map<string, number>()
  const squares = new Map<string, { n: number; lat: number; lon: number }>()
  const alt = new Array(ALT_MAX_FT / ALT_BIN_FT).fill(0)
  const speed = new Array(SPEED_MAX_KT / SPEED_BIN_KT + 1).fill(0)
  const add = (m: Map<string, number>, k: string) => k && m.set(k, (m.get(k) ?? 0) + 1)
  const hours = new Array(HOUR_BINS).fill(0)
  const utcH = ((Date.now() / 3_600_000) % 24 + 24) % 24
  for (const a of air) {
    const solar = (((utcH + a.lon / 15) % 24) + 24) % 24
    hours[Math.min(HOUR_BINS - 1, Math.floor((solar / 24) * HOUR_BINS))]++
    add(airlines, airlineOf(a.callsign))
    add(countries, countryOfHex(a.hex))
    if (a.altFt != null) alt[Math.min(alt.length - 1, Math.max(0, Math.floor(a.altFt / ALT_BIN_FT)))]++
    if (a.speedKt != null) speed[Math.min(speed.length - 1, Math.floor(a.speedKt / SPEED_BIN_KT))]++
    const k = squareOf(a)
    const s = squares.get(k) ?? { n: 0, lat: 0, lon: 0 }
    s.n++
    s.lat += a.lat
    s.lon += a.lon
    squares.set(k, s)
  }
  const top = (m: Map<string, number>, n = 10) => [...m].sort((x, y) => y[1] - x[1]).slice(0, n)
  const at = Math.max(...[world.status, area.status, snapshot.status].map((s) => (s ? s.at - s.ageS : 0)))
  return {
    at,
    air: air.length,
    ground: known.length - air.length,
    airlineCount: airlines.size,
    countryCount: countries.size,
    airlines: top(airlines),
    countries: top(countries),
    alt,
    speed,
    squares: [...squares]
      .sort((x, y) => y[1].n - x[1].n)
      .slice(0, 8)
      .map(([k, s]) => ({ lat: s.lat / s.n, lon: s.lon / s.n, n: s.n, first: firstSquares ? (firstSquares.get(k) ?? 0) : null })),
    history,
    hours,
  }
}

/*
 * Emergencies: every aircraft squawking one is remembered from its first picture to its last, so
 * the Alerts page can list what happened this session, not only what is on now. Checked after
 * every load.
 */
const emergencies = new Map<string, EmergencySeen>()

function watchEmergencies() {
  const now = Date.now() / 1000
  const on = new Set<string>()
  for (const a of everything()) {
    if (!a.emergency) continue
    on.add(a.hex)
    const e = emergencies.get(a.hex)
    if (e && e.ongoing) Object.assign(e, { to: now, lat: a.lat, lon: a.lon, callsign: a.callsign || e.callsign, squawk: a.squawk || e.squawk })
    else emergencies.set(a.hex, { hex: a.hex, callsign: a.callsign, squawk: a.squawk, lat: a.lat, lon: a.lon, from: now, to: now, ongoing: true })
  }
  for (const e of emergencies.values()) if (e.ongoing && !on.has(e.hex)) e.ongoing = false
}

// beyond these, a reading is a glitch rather than an aircraft
const MAX_PLAUSIBLE_FT = 60_000
const MAX_PLAUSIBLE_KT = 750

function alerts(): Alerts {
  const all = everything()
  const air = all.filter((a) => !a.onGround)
  const best = (f: (a: Entry) => number | null, max: number) => {
    let top: Entry | undefined
    for (const a of air) {
      const v = f(a)
      if (v != null && v <= max && (!top || v > (f(top) ?? 0))) top = a
    }
    return live(top)
  }
  return {
    now: all
      .filter((a) => a.emergency)
      .map((a) => live(a)!)
      .sort((x, y) => (y.altFt ?? 0) - (x.altFt ?? 0)),
    highest: best((a) => a.altFt, MAX_PLAUSIBLE_FT),
    fastest: best((a) => a.speedKt, MAX_PLAUSIBLE_KT),
    seen: [...emergencies.values()].sort((x, y) => y.from - x.from),
  }
}

/*
 * The busiest airports now: aircraft in the air within BUSY_NM, low over an airport (arriving,
 * departing, in the circuit), and those on the ground there. Each aircraft counts once, for the
 * nearest airport: a hub's approach passing over a smaller field nearby stays the hub's. The
 * airports go into one-degree cells first, so each aircraft looks at a few of them only.
 */
let busyAirports: [string, number, number, number][] = []

function busiest(): Busy[] {
  const cells = new Map<string, number[]>()
  busyAirports.forEach(([, lat, lon], i) => {
    const k = `${Math.floor(lat)},${Math.floor(lon)}`
    const c = cells.get(k)
    if (c) c.push(i)
    else cells.set(k, [i])
  })
  const counts = busyAirports.map(([icao]): Busy => ({ icao, air: 0, arriving: 0, departing: 0, ground: 0 }))
  const reachLat = BUSY_NM / 60
  for (const a of everything()) {
    const reachLon = reachLat / Math.max(0.05, Math.cos((a.lat * Math.PI) / 180))
    let best = -1
    let bestNm = BUSY_NM
    for (let y = Math.floor(a.lat - reachLat); y <= Math.floor(a.lat + reachLat); y++)
      for (let x = Math.floor(a.lon - reachLon); x <= Math.floor(a.lon + reachLon); x++)
        for (const i of cells.get(`${y},${x}`) ?? []) {
          const nm = nmBetween(a.lat, a.lon, busyAirports[i][1], busyAirports[i][2])
          if (nm <= bestNm) {
            bestNm = nm
            best = i
          }
        }
    if (best < 0) continue
    const b = counts[best]
    if (a.onGround) b.ground++
    else if (a.altFt != null && a.altFt - busyAirports[best][3] < BUSY_FT) {
      b.air++
      if ((a.vRateFpm ?? 0) < -250) b.arriving++
      else if ((a.vRateFpm ?? 0) > 250) b.departing++
    }
  }
  return counts.filter((b) => b.air).sort((x, y) => y.air - x.air || y.ground - x.ground).slice(0, 30)
}

function search(q: string): Entry[] {
  const s = q.trim().toUpperCase().replace(/[\s-]/g, '')
  if (s.length < 2) return []
  const scored: { a: Entry; score: number }[] = []
  for (const a of everything()) {
    const keys = [a.callsign, a.reg.replace(/-/g, ''), a.hex.toUpperCase(), a.type]
    let score = 0
    keys.forEach((k, i) => {
      if (!k) return
      const w = i === 3 ? 0.5 : 1 // a type matches many aircraft: callsign, registration and hex first
      if (k === s) score = Math.max(score, 3 * w)
      else if (k.startsWith(s)) score = Math.max(score, 2 * w)
      else if (i < 2 && s.length >= 3 && k.includes(s)) score = Math.max(score, 1 * w)
    })
    if (score) scored.push({ a, score: score + (a.onGround ? 0 : 0.1) })
  }
  return scored
    .sort((x, y) => y.score - x.score || (x.a.callsign || x.a.reg).localeCompare(y.a.callsign || y.a.reg))
    .slice(0, 6)
    .map((x) => x.a)
}

function status(count: number, shownN: number): FeedStatus {
  const t = now()
  const fresh = (s: LayerStatus | null, limit: number) => s != null && t - s.at + s.ageS < limit
  let mode: FeedStatus['mode']
  if (usingSnapshot) mode = 'snapshot'
  else if (!count) mode = snapshotTried ? 'offline' : 'loading'
  else if (wantsArea() ? fresh(area.status, FRESH_S) : fresh(world.status, WORLD_FRESH_S)) mode = 'live'
  else mode = 'delayed'
  return {
    mode,
    area: wantsArea() ? area.status : null,
    global: needsWorld() ? world.status : null,
    aircraft: count,
    shown: shownN,
    error: area.error ?? world.error,
  }
}

/* ---------------- who is drawn at which zoom, gliding, selection ---------------- */

/*
 * Far out, one aircraft stands for its neighbourhood: on a grid of SHOW_CELL_PX cells, only the
 * most important aircraft of each cell is drawn (selected → emergency → higher), the rest wait
 * until the map is close enough. The grids of successive whole zoom levels nest, so an aircraft
 * shown at one level stays shown at every closer one; that gives each aircraft one number, the
 * zoom it appears from, and the shader fades it in there. Zooming needs no round trip to the
 * worker, so nothing lags behind the camera.
 *   zoom < 5     representatives only: you see where traffic is and where the mass of it is
 *   5 … 6.5      the rest join as faint dots
 *   6.5 and in   every silhouette
 */
const SHOW_CELL_PX = 22
const SHOW_LEVELS = 6 // grids from zoom level 0 to 6, every half level
const LEVEL_STEP = 0.5
const SHOW_ALL_FROM = 6.5
const GROUND_FROM = 6 // parked and taxiing aircraft only from city zoom: aprons are not traffic
/**
 * The zoom a level's representatives appear from. Whole levels from 4 in; further out they come
 * in earlier (up to 1.6 zoom steps at level 0), so the world view is not left looking empty:
 * there the cells are effectively ~8–14 px instead of 22. Rising with the level, so an aircraft
 * shown once stays shown as the map comes closer.
 */
const appearsAt = (level: number) => level - Math.max(0, 4 - level) * 0.5
const GLIDE_S = 2
const GLIDE_MAX_M = 5000 // a bigger correction is a jump (new source, bad fix), not a glide

const mercY = (lat: number) => {
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180)
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)
}

/** the zoom each aircraft is drawn as a silhouette from (−10: always) */
function showFrom(list: Entry[]): Map<Entry, number> {
  const out = new Map<Entry, number>()
  const rank = (a: Entry) => (a.hex === selected ? 1e9 : a.emergency ? 1e8 : a.onGround ? -1 : (a.altFt ?? 0))
  // half levels: density grows in steps of √2 instead of 2, so there is no sudden jump. Their grids
  // don't nest, but an aircraft keeps its cell at every closer level, so once shown it stays shown.
  const levels = Array.from({ length: SHOW_LEVELS / LEVEL_STEP + 1 }, (_, i) => i * LEVEL_STEP)
  const taken = levels.map(() => new Set<number>())
  const cellsAt = (level: number) => (512 * 2 ** level) / SHOW_CELL_PX
  // with "on the ground" chosen, aircraft on the ground are the traffic, shown like any other
  const groundFrom = filter.status === 'ground' ? 0 : GROUND_FROM
  for (const a of list.slice().sort((x, y) => rank(y) - rank(x))) {
    const x = (a.lon + 180) / 360
    const y = mercY(a.lat)
    const key = (level: number) => {
      const n = cellsAt(level)
      return Math.floor(x * n) * 1e7 + Math.floor(y * n)
    }
    let from: number = SHOW_ALL_FROM
    for (let i = (a.onGround ? groundFrom : 0) / LEVEL_STEP; i < levels.length; i++) {
      if (taken[i].has(key(levels[i]))) continue
      from = appearsAt(levels[i])
      // it holds its cell at this level and at every closer one
      for (let l = i; l < levels.length; l++) taken[l].add(key(levels[l]))
      break
    }
    out.set(a, a.hex === selected || a.emergency ? -10 : from)
  }
  return out
}

/** what the shader shows at a zoom: a silhouette, a dot or nothing (keep in step with aircraftLayer.ts) */
const DOTS_FROM = 5
const visibleAt = (from: number, zoom: number) => zoom >= from - 0.25 || zoom >= DOTS_FROM

const R = 6371008.8
/** where a motion puts the aircraft at layer time t (same maths as the shader) */
function reckon(m: Motion, t: number) {
  const d = m.speed * Math.min(Math.max(t - m.fix, 0), 1800)
  const lat = m.lat + (((d * Math.cos(m.track)) / R) * 180) / Math.PI
  const lon = m.lon + (((d * Math.sin(m.track)) / (R * Math.max(Math.cos((lat * Math.PI) / 180), 0.05))) * 180) / Math.PI
  return { lat, lon }
}
const metres = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => nmBetween(a.lat, a.lon, b.lat, b.lon) * 1852

/** what each aircraft was last drawn with, to glide from it when an update corrects the track */
let drawn = new Map<string, { m: Motion; from?: Motion; start?: number }>()
let shown: Entry[] = []
let shownFrom = new Map<string, number>() // hex → zoom it is drawn from

function publish() {
  let all = padded(merged())
  // the selected aircraft stays on the map when the view's data no longer has it (zoomed in on
  // an area it has left, or known only from the world layer): its last known state, moving on
  if (selected && !all.some((a) => a.hex === selected)) {
    const s = everything().find((a) => a.hex === selected)
    if (s) all = [...all, s]
  }
  const list = isAny(filter) ? all : all.filter((a) => passes(a, filter))
  const t = now() - clockBase
  const from = showFrom(list)
  const next = new Map<string, { m: Motion; from?: Motion; start?: number }>()
  const packed: Packed[] = list.map((a) => {
    const m = motionOf(a, a.fix - clockBase)
    const old = drawn.get(a.hex)
    let rec: { m: Motion; from?: Motion; start?: number } = { m }
    if (old && old.m.fix === m.fix && old.m.lon === m.lon && old.m.lat === m.lat)
      rec = old // nothing new
    else if (old) {
      // still gliding from an earlier update? start from where that glide was heading
      const from = old.m
      if (metres(reckon(from, t), reckon(m, t)) < GLIDE_MAX_M) rec = { m, from, start: t }
    }
    next.set(a.hex, rec)
    const gliding = rec.from && rec.start != null && t - rec.start < GLIDE_S
    return {
      a,
      fix: m.fix,
      showFrom: from.get(a)!,
      selected: a.hex === selected,
      from: gliding ? rec.from : undefined,
      start: gliding ? rec.start : undefined,
    }
  })
  drawn = next
  // draw order: the ones that appear last underneath, emergencies and the selected aircraft on top
  const layer = (p: Packed) => (p.selected ? 1e3 : p.a.emergency ? 1e2 : -p.showFrom)
  packed.sort((x, y) => layer(x) - layer(y))
  shownFrom = new Map(packed.map((p) => [p.a.hex, p.showFrom]))
  shown = packed.map((p) => p.a as Entry)

  const buffers = packAircraft(packed)
  post({ type: 'frame', buffers }, [buffers.pos.buffer, buffers.kin.buffer, buffers.prev.buffer, buffers.blend.buffer, buffers.meta.buffer])
  // counts are of everything known, not of what this view loaded: zooming doesn't change them
  const known = stress > 0 ? all : everything()
  post({ type: 'status', status: status(known.length, isAny(filter) ? known.length : known.filter((a) => passes(a, filter)).length) })
  post({ type: 'stats', stats: statsOf(known) })
  if (selected) {
    const aircraft = live(shown.find((a) => a.hex === selected))
    const first = trailSentFor !== selected
    // gone from the data for a moment, the map lets go of its line: when it comes back, the trail
    // seen so far comes with it again
    trailSentFor = aircraft ? selected : ''
    post({
      type: 'selected',
      aircraft,
      trail: first ? trails.get(selected)?.slice() : undefined,
    })
  } else trailSentFor = ''
  postLabels()
}

const LABEL_FROM_ZOOM = 8
const MAX_LABELS = 60
let labelled = false

/** callsigns for the aircraft nearest the centre of the view, once there is room to read them */
function postLabels() {
  if (!view || view.zoom < LABEL_FROM_ZOOM) {
    if (labelled) post({ type: 'labels', list: [] })
    labelled = false
    return
  }
  const v = view
  const near = shown
    // aircraft on the ground crowd the aprons: label them only when zoomed right in
    .filter((a) => (a.callsign || a.reg) && (!a.onGround || v.zoom >= 12))
    .map((a) => ({ a, d: nmBetween(v.lat, v.lon, a.lat, a.lon) }))
    .filter((x) => x.d < v.nm)
    .sort((x, y) => x.d - y.d)
    .slice(0, MAX_LABELS)
  post({ type: 'labels', list: near.map((x) => live(x.a)!) })
  labelled = true
}

const live = (a: Entry | undefined): Live | null => {
  if (!a) return null
  const { fix, ...rest } = a
  return { ...rest, fixEpoch: fix }
}

/** the aircraft drawn nearest to a point, within nm; silhouettes win over dots nearby */
function pick(lon: number, lat: number, nm: number): Entry | undefined {
  const t = now() - clockBase
  let best: Entry | undefined
  let bestD = Infinity
  const box = nm / 60 + 0.5 // degrees: a cheap pre-check before the real distance
  const zoom = view?.zoom ?? 10
  for (const a of shown) {
    if (Math.abs(a.lat - lat) > box + 0.5) continue
    if (!visibleAt(shownFrom.get(a.hex) ?? 0, zoom)) continue
    const p = reckon(motionOf(a, a.fix - clockBase), t)
    const d = nmBetween(lat, lon, p.lat, p.lon)
    if (d < nm && d < bestD) {
      best = a
      bestD = d
    }
  }
  return best
}

/* ---------------- schedule ---------------- */

let timer = 0
let busy = false

const after = (ms: number) => new Promise<false>((r) => self.setTimeout(() => r(false), ms))

async function tick() {
  clearTimeout(timer)
  if (busy) return
  busy = true
  try {
    if (offline && !snapshotTried) {
      await loadSnapshot()
      publish()
    } else if (visible && view && !offline) {
      const jobs: Promise<void>[] = []
      if (wantsArea() && Date.now() - area.lastTry >= AREA_EVERY) jobs.push(loadArea())
      // the world layer is kept loaded even zoomed in (less often): the counts, search and the
      // selected aircraft rely on it, and zooming out then shows the world at once
      const worldEvery = world.status?.partial ? PARTIAL_EVERY : needsWorld() ? GLOBAL_EVERY : GLOBAL_EVERY * 3
      if (Date.now() - world.lastTry >= worldEvery) jobs.push(loadWorld())
      if (jobs.length) {
        const nothing = () => !area.entries.length && !world.entries.length
        const loaded = Promise.all(jobs).then(() => true)
        // sources that hang take many seconds to give up: no empty map meanwhile. Live aircraft
        // replace the snapshot as soon as there are any.
        if (nothing() && !snapshotTried && !(await Promise.race([loaded, after(SNAPSHOT_AFTER)])) && nothing()) {
          await loadSnapshot()
          publish()
        }
        await loaded
        if (nothing() && !snapshotTried) await loadSnapshot()
        publish()
        watchEmergencies()
      }
    }
  } finally {
    busy = false
    timer = self.setTimeout(tick, 1000)
  }
}

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data
  switch (m.type) {
    case 'start':
      clockBase = m.clockBase
      offline = m.offline === true
      sim = m.sim
      break
    case 'view': {
      const before = view
      view = m.view
      // a real move: refresh the area now rather than at the next 5 s mark
      const moved =
        !before ||
        nmBetween(before.lat, before.lon, view.lat, view.lon) > Math.min(before.nm, AREA_MAX_NM) * 0.3 ||
        view.nm > before.nm * 1.5
      if (moved) area.lastTry = Math.min(area.lastTry, Date.now() - AREA_EVERY + 300)
      if (needsWorld() && !world.entries.length) world.lastTry = 0
      postLabels()
      tick()
      break
    }
    case 'visible':
      visible = m.visible
      if (visible) tick()
      break
    case 'stress':
      stress = m.n
      publish()
      break
    case 'select':
      selected = m.hex
      publish()
      break
    case 'filter':
      filter = m.filter
      publish()
      break
    case 'query': {
      const q = m.q
      // an airline flies all over the world: zoomed in, only the area is loaded, so fetch the
      // world layer first (the proxy caches it for minutes)
      void (async () => {
        // whatever goes wrong on the way, the page gets an answer (what is known now), or it would
        // wait for it forever
        let list: Entry[] = []
        try {
          if ('airline' in q && (!world.entries.length || Date.now() - world.lastTry > GLOBAL_EVERY)) await loadWorld()
          if ('airline' in q) list = everything().filter((a) => airlineOf(a.callsign) === q.airline)
          else {
            const inside = (a: Entry) => nmBetween(q.near.lat, q.near.lon, a.lat, a.lon) <= q.near.nm
            const byHex = new Map(everything().filter(inside).map((a) => [a.hex, a]))
            // a fresh answer wins over an older position of the same aircraft
            if (q.fresh) for (const a of (await loadNear(q.near).catch(() => [])).filter(inside)) if (!byHex.has(a.hex) || byHex.get(a.hex)!.fix < a.fix) byHex.set(a.hex, a)
            list = [...byHex.values()]
            fillIn(list)
          }
        } catch {
          list = 'airline' in q ? everything().filter((a) => airlineOf(a.callsign) === q.airline) : []
        }
        post({
          type: 'found',
          id: m.id,
          list: list.slice(0, 3000).map((a) => live(a)!),
        })
      })()
      break
    }
    case 'search':
      post({ type: 'found', id: m.id, list: search(m.q).map((a) => live(a)!) })
      break
    case 'insights':
      // the page counts the world: keep its picture no older than a minute while the page is open
      if (!offline && Date.now() - world.lastTry >= GLOBAL_EVERY) void loadWorld()
      post({ type: 'insights', id: m.id, insights: insights() })
      break
    case 'alerts':
      if (!offline && Date.now() - world.lastTry >= GLOBAL_EVERY) void loadWorld()
      post({ type: 'alerts', id: m.id, alerts: alerts() })
      break
    case 'busiest':
      if (m.airports) busyAirports = m.airports
      if (!offline && Date.now() - world.lastTry >= GLOBAL_EVERY) void loadWorld()
      post({ type: 'busiest', id: m.id, list: busiest() })
      break
    case 'table':
      post({ type: 'table', id: m.id, page: table(m.req) })
      break
    case 'pick':
      post({
        type: 'picked',
        id: m.id,
        aircraft: live(pick(m.lon, m.lat, m.nm)),
      })
      break
  }
}
