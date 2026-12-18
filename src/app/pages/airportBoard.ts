import { reckonNow } from '../../data/feed'
import { airlineOf, type Live } from '../../data/protocol'
import type { Lined } from '../../data/airport'
import { bearing, nmApart } from '../../data/geo'
import type { Airport } from '../../map/context'
import { type Route, routeFor } from '../../map/selection'

/*
 * The airport board without a schedule: who is arriving and who has just left, read from the live
 * positions around the airport. An arrival descends towards it and could still get down in time;
 * a departure climbs away from it. Published routes (adsbdb, by callsign) confirm a flight or move
 * it to the airport next door, and aircraft remembered from earlier refreshes stay on the board
 * after landing. Everything here is an estimate, and the page says so.
 */

export const BOARD_NM = 60
const GROUND_NM = 4
const NEIGHBOUR_NM = 80
const STALE_S = 120

export type Phase = 'landed' | 'final' | 'approach' | 'descending' | 'taxiing' | 'climbing' | 'departed'

export interface BoardRow {
  a: Live
  nm: number
  aglFt: number | null
  phase: Phase
  /** arrivals: minutes to landing; departures: minutes since take-off */
  min: number
  /** the other end of the flight, when its published route confirms this airport */
  other: Route['from'] | null
}

export interface Board {
  arrivals: BoardRow[]
  departures: BoardRow[]
  ground: number
  /** aircraft near the airport, for the scope and the runway in use */
  near: (Lined & { a: Live; kind: 'arr' | 'dep' | 'other'; nm: number })[]
}

const rad = Math.PI / 180
const NM = 1852
const diff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180)

/** what each aircraft was last time: a landing seen from the approach stays an arrival */
const memory = new Map<string, { kind: 'arr' | 'dep'; at: number; icao: string }>()
const MEMORY_S = 15 * 60

/** routes asked for so far, by callsign; a handful at a time so adsbdb isn't flooded */
const known = new Map<string, Route | null>()
const queue: string[] = []
let running = 0
let onRoutes: (() => void) | null = null

function ask(callsign: string) {
  if (known.has(callsign) || queue.includes(callsign)) return
  queue.push(callsign)
  pump()
}

function pump() {
  while (running < 3 && queue.length) {
    const cs = queue.shift()!
    running++
    routeFor(cs)
      .then((r) => known.set(cs, r))
      .finally(() => {
        running--
        onRoutes?.()
        pump()
      })
  }
}

/** called when more routes have come in: the page sorts the board again */
export const whenRoutes = (f: (() => void) | null) => void (onRoutes = f)

export function readBoard(list: Live[], ap: Airport): Board {
  const now = Date.now() / 1000
  const elev = ap.elevFt ?? 0
  const cos = Math.cos(ap.lat * rad)
  const arrivals: BoardRow[] = []
  const departures: BoardRow[] = []
  const near: Board['near'] = []
  let ground = 0

  for (const raw of list) {
    // minutes-old positions (the world layer) say little about an approach: leave them out
    if (now - raw.fixEpoch > STALE_S) continue
    const p = reckonNow(raw)
    const a = { ...raw, lat: p.lat, lon: p.lon }
    const nm = nmApart(ap, a)
    const agl = a.altFt == null ? null : Math.max(0, a.altFt - elev)
    const route = a.callsign ? (known.get(a.callsign) ?? null) : null
    if (a.callsign && airlineOf(a.callsign) && nm < BOARD_NM) ask(a.callsign)
    const toHere = route?.to.icao === ap.icao
    const fromHere = route?.from.icao === ap.icao
    // a route to or from an airport next door: that flight is theirs, not ours
    const neighbour = (r: Route['to'] | undefined) => r && r.icao !== ap.icao && nmApart(ap, r) < NEIGHBOUR_NM
    const mem = memory.get(a.hex)
    const remembered = mem && mem.icao === ap.icao && now - mem.at < MEMORY_S ? mem.kind : null

    const onGround = a.onGround || (agl != null && agl < 150 && (a.speedKt ?? 0) < 60)
    if (onGround) {
      if (nm > GROUND_NM) continue
      ground++
      const moving = (a.speedKt ?? 0) >= 6
      // parked aircraft aren't news: a landing seen on the approach, or taxiing in or out
      const kind = remembered ?? (moving ? (toHere ? 'arr' : fromHere ? 'dep' : null) : null)
      if (kind === 'arr') arrivals.push({ a, nm, aglFt: 0, phase: 'landed', min: 0, other: toHere ? route!.from : null })
      else if (kind === 'dep' && moving) departures.push({ a, nm, aglFt: 0, phase: 'taxiing', min: 0, other: fromHere ? route!.to : null })
      continue
    }
    if (nm > BOARD_NM || agl == null) continue

    const track = a.track ?? 0
    const inbound = Math.cos(diff(track, bearing(a, ap)) * rad) // 1 straight at the airport, -1 straight away
    const v = a.vRateFpm ?? 0
    const gs = Math.max(a.speedKt ?? 0, 120)
    // could it still get down here? 700 ft per nm is about twice a normal approach
    const reachable = agl <= nm * 700 + 1500
    const pattern = nm < 8 && agl < 3000 && v < 500 // circling to land, whichever way it points

    let kind: 'arr' | 'dep' | null = null
    if (toHere || (!neighbour(route?.to) && reachable && agl < 30000 && ((inbound > 0.5 && (v < -200 || agl < 8000)) || pattern))) kind = 'arr'
    else if (fromHere || (!neighbour(route?.from) && inbound < 0.3 && v > 300 && agl < 20000 && agl <= nm * 1500 + 3000)) kind = 'dep'
    // a published route elsewhere outweighs the geometry once the flight is out of the circuit
    if (kind === 'arr' && route && !toHere && fromHere) kind = 'dep'
    if (!kind && remembered && nm < 15) kind = remembered

    near.push({
      a,
      nm,
      kind: kind ?? 'other',
      x: (a.lon - ap.lon) * 60 * NM * cos,
      y: (a.lat - ap.lat) * 60 * NM,
      aglFt: agl,
      track,
    })
    if (!kind) continue
    memory.set(a.hex, { kind, at: now, icao: ap.icao })
    if (kind === 'arr') {
      const phase: Phase = nm < 10 && agl < 4000 ? 'final' : nm < 30 || agl < 10000 ? 'approach' : 'descending'
      arrivals.push({ a, nm, aglFt: agl, phase, min: (nm / gs) * 60, other: toHere ? route!.from : null })
    } else {
      departures.push({ a, nm, aglFt: agl, phase: agl < 10000 ? 'climbing' : 'departed', min: (nm / gs) * 60, other: fromHere ? route!.to : null })
    }
  }

  for (const [hex, m] of memory) if (now - m.at > MEMORY_S) memory.delete(hex)
  // landed first, then by time to landing; departures most recent first
  arrivals.sort((x, y) => (x.phase === 'landed' ? -1 : 0) - (y.phase === 'landed' ? -1 : 0) || x.min - y.min)
  departures.sort((x, y) => (x.phase === 'taxiing' ? -1 : 0) - (y.phase === 'taxiing' ? -1 : 0) || x.min - y.min)
  return { arrivals, departures, ground, near }
}
