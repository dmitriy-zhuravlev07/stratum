import type { GeoJSONSource, Map as MlMap } from 'maplibre-gl'
import type { Live, TrailPoint } from '../data/protocol'
import { reckonNow } from '../data/feed'
import { API } from '../data/api'
import { bearing, JUMP_KT, JUMP_SLACK_NM } from '../data/geo'

/*
 * The selected flight on the map: the track flown so far (lime, like the aircraft), the rest of
 * the route to the destination along the great circle (quiet dashes), and both airports.
 *
 * Track: OpenSky's record of the current flight (through the proxy), then the positions seen
 * since, then the aircraft's live position, so the line always reaches the icon.
 * Route: adsbdb by callsign, straight from the browser. Callsign routes are often stale (a flight
 * number reused for another leg), so a route is only shown if the flight agrees with it:
 *   - the aircraft is near the line between the two airports,
 *   - it is heading for the destination (unless it has just left or is about to land),
 *   - if the track starts in the climb (receivers often pick a flight up a few thousand feet up),
 *     it starts no farther from the origin than a climb that high takes: ~15 nm plus 4 nm per
 *     1,000 ft.
 *   - the track so far never was much farther from the origin, or closer to the destination,
 *     than the aircraft is now, and stays inside the same ellipse.
 */

const LIME = '#d8f05f'

type LngLat = [number, number]
interface Airport {
  iata: string
  icao: string
  name: string
  city: string
  lon: number
  lat: number
}
export interface Route {
  from: Airport
  to: Airport
  airline?: string
}

const routes = new Map<string, Promise<Route | null>>()

/** adsbdb route for a callsign; null if unknown. Cached for the session. */
export function routeFor(callsign: string): Promise<Route | null> {
  if (!callsign) return Promise.resolve(null)
  let p = routes.get(callsign)
  if (!p) {
    p = fetch(`https://api.adsbdb.com/v0/callsign/${encodeURIComponent(callsign)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        const fr = j?.response?.flightroute
        if (!fr?.origin || !fr?.destination) return null
        const ap = (a: Record<string, string | number>): Airport => ({
          iata: String(a.iata_code ?? ''),
          icao: String(a.icao_code ?? ''),
          name: String(a.name ?? ''),
          city: String(a.municipality ?? ''),
          lon: Number(a.longitude),
          lat: Number(a.latitude),
        })
        return { from: ap(fr.origin), to: ap(fr.destination), airline: fr.airline?.name }
      })
      .catch(() => null)
    routes.set(callsign, p)
  }
  return p
}

const rad = Math.PI / 180
function gcDistance(a: LngLat, b: LngLat) {
  const h = Math.sin(((b[1] - a[1]) * rad) / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(((b[0] - a[0]) * rad) / 2) ** 2
  return 2 * Math.asin(Math.min(1, Math.sqrt(h))) // radians
}

/** points along the great circle from a to b, longitudes kept continuous across the antimeridian */
function greatCircle(a: LngLat, b: LngLat, step = 0.01): LngLat[] {
  const d = gcDistance(a, b)
  if (d < 1e-6) return [a, b]
  const n = Math.max(2, Math.ceil(d / step))
  const out: LngLat[] = []
  const [l1, p1, l2, p2] = [a[0] * rad, a[1] * rad, b[0] * rad, b[1] * rad]
  for (let i = 0; i <= n; i++) {
    const f = i / n
    const A = Math.sin((1 - f) * d) / Math.sin(d)
    const B = Math.sin(f * d) / Math.sin(d)
    const x = A * Math.cos(p1) * Math.cos(l1) + B * Math.cos(p2) * Math.cos(l2)
    const y = A * Math.cos(p1) * Math.sin(l1) + B * Math.cos(p2) * Math.sin(l2)
    const z = A * Math.sin(p1) + B * Math.sin(p2)
    out.push([Math.atan2(y, x) / rad, Math.atan2(z, Math.hypot(x, y)) / rad])
  }
  return unwrap(out)
}

function unwrap(line: LngLat[]): LngLat[] {
  for (let i = 1; i < line.length; i++) {
    let lon = line[i][0]
    while (lon - line[i - 1][0] > 180) lon -= 360
    while (lon - line[i - 1][0] < -180) lon += 360
    line[i] = [lon, line[i][1]]
  }
  return line
}

const NM = 1 / 3440.065 // one nautical mile in radians of arc

interface Fix {
  lon: number
  lat: number
  /** 0 on the ground */
  altFt: number
}

/** how far from the runway an aircraft can be by the time it is this high */
const climbReachNm = (altFt: number) => 15 + (altFt / 1000) * 4
const CLIMB_TOP_FT = 12000

/** a published route that fits where an aircraft is now and where it is heading (no track known) */
export function routeFits(r: Route, a: Live) {
  const p = reckonNow(a)
  return plausible(r, a, [p.lon, p.lat], null, [])
}

/** true if the flight agrees with the route (see the top of the file) */
function plausible(r: Route, a: Live, at: LngLat, takeoff: Fix | null, path: LngLat[]) {
  const o: LngLat = [r.from.lon, r.from.lat]
  const d: LngLat = [r.to.lon, r.to.lat]
  const total = gcDistance(o, d)
  const fromO = gcDistance(o, at)
  const toD = gcDistance(at, d)
  if (fromO + toD > total * 1.25 + 100 * NM) return false
  if (takeoff && gcDistance([takeoff.lon, takeoff.lat], o) > climbReachNm(takeoff.altFt) * NM) return false
  if (!a.onGround && a.track != null && fromO > 80 * NM && toD > 120 * NM) {
    const off = Math.abs(((bearing({ lon: at[0], lat: at[1] }, { lon: d[0], lat: d[1] }) - a.track + 540) % 360) - 180)
    if (off > 70) return false
  }
  // the track so far: a flight from O to D only gets farther from O and closer to D. A track that
  // was once well beyond where the aircraft is now, seen from either end, belongs to another route.
  const slack = 60 * NM
  for (const p of path) {
    if (gcDistance(o, p) > fromO + slack || gcDistance(p, d) < toD - slack) return false
    if (gcDistance(o, p) + gcDistance(p, d) > total * 1.25 + 100 * NM) return false
  }
  return true
}

const line = (coords: LngLat[]) => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: coords } })
const empty = { type: 'FeatureCollection' as const, features: [] }

/** how long the flown line takes to draw itself in, from the take-off to the aircraft */
const REVEAL_MS = 900
/**
 * How long a new selection waits for OpenSky's track before it draws the dotted guess (what this
 * page has seen, led in from the origin by a great circle). The guess and the real track rarely
 * lie on each other: drawn one after the other they showed two lines side by side, apart. Most
 * tracks come in well within this; only a late one still replaces the guess, which then fades out
 * as the real line draws itself in.
 */
const TRACK_WAIT_MS = 1500
const GAP_OPACITY = 0.85
const still = () => document.documentElement.classList.contains('reduce-motion') || matchMedia('(prefers-reduced-motion: reduce)').matches
const easeOut = (k: number) => 1 - (1 - k) ** 3

/** the first fraction `f` of a line, by length (degrees, longitude scaled by latitude: enough to pace a drawing) */
function cut(coords: LngLat[], f: number): LngLat[] {
  if (f >= 1 || coords.length < 2) return coords
  const seg: number[] = []
  let total = 0
  for (let i = 1; i < coords.length; i++) {
    const [x0, y0] = coords[i - 1]
    const [x1, y1] = coords[i]
    const d = Math.hypot((x1 - x0) * Math.cos(((y0 + y1) / 2) * rad), y1 - y0)
    seg.push(d)
    total += d
  }
  let left = total * f
  const out: LngLat[] = [coords[0]]
  for (let i = 0; i < seg.length; i++) {
    if (left >= seg[i]) {
      out.push(coords[i + 1])
      left -= seg[i]
      continue
    }
    const k = seg[i] ? left / seg[i] : 0
    const [x0, y0] = coords[i]
    const [x1, y1] = coords[i + 1]
    out.push([x0 + (x1 - x0) * k, y0 + (y1 - y0) * k])
    break
  }
  return out.length > 1 ? out : [coords[0], coords[0]]
}

interface TrackPoint {
  t: number
  lat: number
  lon: number
  altFt: number | null
  onGround: boolean
}

/** a pause this long in a record is a turnaround: what came before was the flight before */
const TURNAROUND_S = 25 * 60
const LOW_FT = 1500 // below this, away from the ends, an aircraft is landing or taking off
const HIGH_FT = 5000

/**
 * OpenSky's record of the current flight, made fit to draw. Two things in it drew nonsense:
 *   - a single bad fix, hundreds of miles off between two good ones (a misdecoded position):
 *     the line ran there and back. A point is dropped when it is out of reach of the one before
 *     while the one after is in reach again.
 *   - the flight before, when the record runs on through a turnaround it did not notice (the
 *     receivers missed the landing): Porto → Amsterdam → Munich drawn as one line. The record is
 *     cut at a long pause, and where it comes down low from cruise and climbs out again.
 */
export function lastFlight(path: TrackPoint[]): TrackPoint[] {
  const reach = (a: TrackPoint, b: TrackPoint) =>
    gcDistance([a.lon, a.lat], [b.lon, b.lat]) / NM <= JUMP_SLACK_NM + (Math.max(0, b.t - a.t) / 3600) * JUMP_KT
  const ok: TrackPoint[] = []
  path.forEach((p, i) => {
    const last = ok[ok.length - 1]
    const next = path[i + 1]
    if (last && !reach(last, p) && next && reach(last, next)) return
    ok.push(p)
  })
  let start = 0
  let high = false
  for (let i = 1; i < ok.length; i++) {
    if (ok[i].t - ok[i - 1].t > TURNAROUND_S) {
      start = i
      high = false
    }
    const alt = ok[i].onGround ? 0 : ok[i].altFt
    if (alt != null && alt > HIGH_FT) high = true
    // down low after cruise, and up again later: a landing, and the take-off of this flight
    if (high && alt != null && alt < LOW_FT && ok.slice(i + 1).some((q) => (q.altFt ?? 0) > HIGH_FT)) {
      let j = i
      while (j + 1 < ok.length && !ok[j + 1].onGround && (ok[j + 1].altFt ?? 0) < LOW_FT) j++
      start = j
      high = false
      i = j
    }
  }
  return ok.slice(start)
}

export class SelectionOverlay {
  private map: MlMap
  private current: Live | null = null
  private hex = ''
  /** what it has flown: OpenSky's track, else the positions this page has seen, then any since */
  private history: { t: number; p: LngLat }[] = []
  /** true once OpenSky's track is in: the line then starts at the real take-off */
  private fullTrack = false
  private lastSeenFix = 0
  private route: Route | null = null
  /** adsbdb's answer for the callsign, before the checks; undefined until it arrives */
  private candidate: Route | null | undefined = undefined
  /** where the track shows the take-off, if it starts on or near the ground */
  private takeoff: Fix | null = null
  /** the OpenSky track, thinned, for the route checks */
  private path: LngLat[] = []
  private timer = 0
  /** the flown line drawing itself in: when it started (0 when not drawing), and its frame */
  private revealFrom = 0
  private revealFrame = 0
  /** until when the dotted guess is held back, waiting for the real track (0: not waiting) */
  private waitUntil = 0
  private waitTimer = 0
  /** called when the route for the selected flight is known (or known to be unknown) */
  onRoute?: (r: Route | null, why: 'ok' | 'none' | 'mismatch') => void

  constructor(map: MlMap, beforeId?: string) {
    this.map = map
    map.addSource('sel-track', { type: 'geojson', data: empty })
    map.addSource('sel-gap', { type: 'geojson', data: empty })
    map.addSource('sel-route', { type: 'geojson', data: empty })
    map.addSource('sel-ends', { type: 'geojson', data: empty })
    map.addLayer(
      {
        id: 'sel-route',
        type: 'line',
        source: 'sel-route',
        layout: { 'line-cap': 'round' },
        paint: { 'line-color': '#eff2f6', 'line-opacity': 0.45, 'line-width': 1.25, 'line-dasharray': [2, 3] },
      },
      beforeId,
    )
    map.addLayer(
      {
        id: 'sel-gap',
        type: 'line',
        source: 'sel-gap',
        // round caps on near-zero dashes: a row of dots
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': LIME,
          'line-opacity': GAP_OPACITY,
          'line-width': ['interpolate', ['linear'], ['zoom'], 3, 1.5, 10, 2.25],
          'line-dasharray': [0.1, 2.2],
        },
      },
      beforeId,
    )
    map.addLayer(
      {
        id: 'sel-track',
        type: 'line',
        source: 'sel-track',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': LIME, 'line-opacity': 0.9, 'line-width': ['interpolate', ['linear'], ['zoom'], 3, 1.5, 10, 2.5] },
      },
      beforeId,
    )
    map.addLayer(
      {
        id: 'sel-ends',
        type: 'circle',
        source: 'sel-ends',
        paint: { 'circle-radius': 4, 'circle-color': '#18191a', 'circle-stroke-color': '#eff2f6', 'circle-stroke-width': 1.5 },
      },
      beforeId,
    )
    map.addLayer({
      id: 'sel-ends-label',
      type: 'symbol',
      source: 'sel-ends',
      layout: {
        'text-field': ['get', 'code'],
        'text-font': ['Noto Sans Bold'],
        'text-size': 12,
        'text-offset': [0, 1.1],
        'text-anchor': 'top',
        'text-allow-overlap': true,
      },
      paint: { 'text-color': '#eff2f6', 'text-halo-color': 'rgba(16,17,19,0.95)', 'text-halo-width': 1.4 },
    })
  }

  /** feed it the selected aircraft on every update; null clears */
  set(a: Live | null, trail?: TrailPoint[]) {
    if (!a) {
      this.clear()
      return
    }
    const fresh = a.hex !== this.hex
    this.current = a
    if (fresh) {
      this.clear()
      this.current = a
      this.hex = a.hex
      if (trail?.length) {
        this.history = trail.map(([t, lon, lat]) => ({ t, p: [lon, lat] as LngLat }))
        this.lastSeenFix = trail[trail.length - 1][0]
        // what this page saw also tests the route, until OpenSky's track replaces it
        const step = Math.max(1, Math.floor(trail.length / 40))
        this.path = trail.filter((_, i) => i % step === 0).map(([, lon, lat]) => [lon, lat] as LngLat)
      }
      this.waitUntil = performance.now() + TRACK_WAIT_MS
      this.waitTimer = window.setTimeout(() => this.stopWaiting(), TRACK_WAIT_MS)
      this.loadTrack(a.hex)
      routeFor(a.callsign).then((r) => {
        if (this.hex !== a.hex) return
        this.candidate = r
        this.check()
      })
      this.timer = window.setInterval(() => this.draw(), 1000)
    }
    if (a.fixEpoch > this.lastSeenFix) {
      this.lastSeenFix = a.fixEpoch
      this.history.push({ t: a.fixEpoch, p: [a.lon, a.lat] })
    }
    this.draw()
  }

  /** the track is in, or is not coming in time: the line is drawn with what there is */
  private stopWaiting() {
    if (!this.waitUntil) return
    this.waitUntil = 0
    clearTimeout(this.waitTimer)
    this.check()
    this.draw()
  }

  /** the dotted guess goes: at once, or fading while the real line draws over it */
  private dropGuess(fade: boolean) {
    const gap = this.map.getSource('sel-gap') as GeoJSONSource
    if (!fade) {
      this.map.setPaintProperty('sel-gap', 'line-opacity-transition', { duration: 0, delay: 0 })
      this.map.setPaintProperty('sel-gap', 'line-opacity', GAP_OPACITY)
      gap.setData(empty)
      return
    }
    this.map.setPaintProperty('sel-gap', 'line-opacity-transition', { duration: REVEAL_MS * 0.6, delay: 0 })
    this.map.setPaintProperty('sel-gap', 'line-opacity', 0)
  }

  clear() {
    clearInterval(this.timer)
    clearTimeout(this.waitTimer)
    this.waitUntil = 0
    cancelAnimationFrame(this.revealFrame)
    this.revealFrom = 0
    this.current = null
    this.hex = ''
    this.history = []
    this.fullTrack = false
    this.lastSeenFix = 0
    this.route = null
    this.candidate = undefined
    this.takeoff = null
    this.path = []
    for (const id of ['sel-track', 'sel-route', 'sel-ends']) (this.map.getSource(id) as GeoJSONSource).setData(empty)
    this.dropGuess(false)
  }

  private async loadTrack(hex: string) {
    try {
      const res = await fetch(`${API}/api/track?hex=${hex}`)
      if (!res.ok) return
      const { path: raw } = (await res.json()) as { path: TrackPoint[] }
      const path = lastFlight(raw)
      if (this.hex !== hex || !path.length) return
      const lastT = path[path.length - 1].t
      // a record that ends long before the aircraft's latest position is an earlier flight
      if (this.current && !this.current.onGround && this.current.fixEpoch - lastT > 1800) return
      const first = path[0]
      const alt = first.onGround ? 0 : first.altFt
      if (alt != null && alt < CLIMB_TOP_FT) this.takeoff = { lon: first.lon, lat: first.lat, altFt: alt }
      const step = Math.max(1, Math.floor(path.length / 40))
      this.path = path.filter((_, i) => i % step === 0).map((p) => [p.lon, p.lat] as LngLat)
      this.check()
      // OpenSky's track first, then whatever we have seen after its last point
      this.history = [...path.map((p) => ({ t: p.t, p: [p.lon, p.lat] as LngLat })), ...this.history.filter((h) => h.t > lastT)]
      this.fullTrack = true
      // in time: no guess was drawn. Late: the guess fades out under the line drawing itself in
      const late = !this.waitUntil
      this.waitUntil = 0
      clearTimeout(this.waitTimer)
      this.check() // now with the take-off and the path
      if (late && !still()) this.dropGuess(true)
      else this.dropGuess(false)
      // the solid line grows over the dotted one it replaces, from the take-off to the aircraft
      if (!still()) {
        this.revealFrom = performance.now()
        const step = () => {
          this.draw()
          if (this.revealFrom) this.revealFrame = requestAnimationFrame(step)
        }
        step()
      } else this.draw()
    } catch {
      /* the local history is enough */
    } finally {
      // no track (none known, an earlier flight, an error): the guess is drawn now
      if (this.hex === hex) this.stopWaiting()
    }
  }

  /** decide on the route once adsbdb has answered; the track's take-off may change the answer */
  private check() {
    const a = this.current
    // not before the track has answered (or will not in time): its take-off often rules a route
    // out, and a route drawn on adsbdb's word alone flashed on the map and went again
    if (!a || this.candidate === undefined || this.waitUntil) return
    const now = reckonNow(a)
    const r = this.candidate && plausible(this.candidate, a, [now.lon, now.lat], this.takeoff, this.path) ? this.candidate : null
    if (r === this.route && this.route !== null) return
    this.route = r
    if (!r) for (const id of ['sel-route', 'sel-ends', 'sel-gap']) (this.map.getSource(id) as GeoJSONSource).setData(empty)
    this.onRoute?.(r, r ? 'ok' : this.candidate ? 'mismatch' : 'none')
    this.draw()
  }

  private draw() {
    const a = this.current
    if (!a) return
    const now = reckonNow(a)
    const here: LngLat = [now.lon, now.lat]
    const flown = unwrap([...this.history.map((h) => h.p), here])
    const r = this.route
    // Solid only for OpenSky's full track. Otherwise the whole line is dotted: what this page has
    // seen, led in from the origin by a great circle (where it has been, not how it flew).
    const track = this.map.getSource('sel-track') as GeoJSONSource
    const dotted = this.map.getSource('sel-gap') as GeoJSONSource
    if (this.fullTrack) {
      const k = this.revealFrom ? Math.min(1, (performance.now() - this.revealFrom) / REVEAL_MS) : 1
      const full = flown.length > 1 ? flown : [here, here]
      track.setData(line(k < 1 ? cut(full, easeOut(k)) : full))
      // the dotted line (if it was drawn) fades under the drawing, and goes once it is complete
      if (k >= 1 && this.revealFrom) {
        this.revealFrom = 0
        this.dropGuess(false)
      }
    } else {
      const start = flown[0]
      const origin: LngLat | null = r ? [r.from.lon, r.from.lat] : null
      let lead: LngLat[] = []
      if (origin && gcDistance(origin, start) > 15 * NM) {
        const gc = greatCircle(origin, start)
        const shift = start[0] - gc[gc.length - 1][0]
        lead = gc.slice(0, -1).map(([x, y]) => [x + shift, y] as LngLat)
      }
      const all = [...lead, ...flown]
      track.setData(empty)
      // held back while the real track may still come in time
      dotted.setData(this.waitUntil || all.length < 2 ? empty : line(all))
    }
    if (r) {
      // the dashes start where the aircraft is, continuous with the flown line's last longitude
      const rest = greatCircle(here, [r.to.lon, r.to.lat])
      const shift = flown[flown.length - 1][0] - rest[0][0]
      ;(this.map.getSource('sel-route') as GeoJSONSource).setData(line(rest.map(([x, y]) => [x + shift, y])))
      ;(this.map.getSource('sel-ends') as GeoJSONSource).setData({
        type: 'FeatureCollection',
        features: [r.from, r.to].map((ap) => ({
          type: 'Feature',
          properties: { code: ap.iata || ap.icao, icao: ap.icao },
          geometry: { type: 'Point', coordinates: [ap.lon, ap.lat] },
        })),
      })
    }
  }
}
