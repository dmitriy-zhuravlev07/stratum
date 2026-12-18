import type { Map as MlMap } from 'maplibre-gl'
import type { AircraftBuffers } from '../map/pack'
import type { Alerts, Busy, FeedFilter, FeedQuery, FeedStats, FeedStatus, FromWorker, Insights, Live, Sim, TablePage, TableRequest, ToWorker, TrailPoint, View } from './protocol'

/* The page's side of the feed worker. */

export interface FeedHandlers {
  frame: (b: AircraftBuffers) => void
  status: (s: FeedStatus) => void
  /** the selected aircraft after each update, null once it has gone */
  selected?: (a: Live | null, trail?: TrailPoint[]) => void
  /** aircraft to label by callsign (empty below zoom 8) */
  labels?: (list: Live[]) => void
  /** what is in the data before filters, after each update */
  stats?: (s: FeedStats) => void
}

export interface Feed {
  setView(view: View): void
  select(hex: string | null): void
  /** the aircraft drawn nearest to a point, within `nm` nautical miles */
  pick(lon: number, lat: number, nm: number): Promise<Live | null>
  stress(n: number): void
  filter(f: FeedFilter): void
  /** aircraft matching a callsign, registration, hex or type */
  search(q: string): Promise<Live[]>
  /** everything loaded for an airline, or near a point */
  query(q: FeedQuery): Promise<Live[]>
  /** a window of the Flights table */
  table(req: TableRequest): Promise<TablePage>
  /** the Insights page's numbers */
  insights(): Promise<Insights>
  /** the busiest of the given airports now, most traffic first */
  busiest(airports?: [string, number, number, number][]): Promise<Busy[]>
  /** emergencies now and this session, the highest and the fastest */
  alerts(): Promise<Alerts>
  stop(): void
}

export function startFeed(clockBase: number, on: FeedHandlers, offline = false, sim?: Sim): Feed {
  const worker = new Worker(new URL('./feed.worker.ts', import.meta.url), { type: 'module', name: 'feed' })
  const send = (m: ToWorker) => worker.postMessage(m)
  const picks = new Map<number, (a: Live | null) => void>()
  const finds = new Map<number, (list: Live[]) => void>()
  const tables = new Map<number, (p: TablePage) => void>()
  const insights = new Map<number, (i: Insights) => void>()
  const busy = new Map<number, (l: Busy[]) => void>()
  const alertsAsked = new Map<number, (a: Alerts) => void>()
  let pickId = 0

  worker.onmessage = (e: MessageEvent<FromWorker>) => {
    const m = e.data
    switch (m.type) {
      case 'frame':
        on.frame(m.buffers)
        break
      case 'status':
        on.status(m.status)
        break
      case 'selected':
        on.selected?.(m.aircraft, m.trail)
        break
      case 'labels':
        on.labels?.(m.list)
        break
      case 'stats':
        on.stats?.(m.stats)
        break
      case 'found':
        finds.get(m.id)?.(m.list)
        finds.delete(m.id)
        break
      case 'table':
        tables.get(m.id)?.(m.page)
        tables.delete(m.id)
        break
      case 'insights':
        insights.get(m.id)?.(m.insights)
        insights.delete(m.id)
        break
      case 'busiest':
        busy.get(m.id)?.(m.list)
        busy.delete(m.id)
        break
      case 'alerts':
        alertsAsked.get(m.id)?.(m.alerts)
        alertsAsked.delete(m.id)
        break
      case 'picked':
        picks.get(m.id)?.(m.aircraft)
        picks.delete(m.id)
        break
    }
  }
  const onVisibility = () => send({ type: 'visible', visible: document.visibilityState === 'visible' })
  document.addEventListener('visibilitychange', onVisibility)
  send({ type: 'start', clockBase, offline, sim })
  onVisibility()

  return {
    setView: (view) => send({ type: 'view', view }),
    select: (hex) => send({ type: 'select', hex }),
    pick: (lon, lat, nm) =>
      new Promise((resolve) => {
        const id = ++pickId
        picks.set(id, resolve)
        send({ type: 'pick', id, lon, lat, nm })
      }),
    stress: (n) => send({ type: 'stress', n }),
    filter: (filter) => send({ type: 'filter', filter }),
    search: (q) =>
      new Promise((resolve) => {
        const id = ++pickId
        finds.set(id, resolve)
        send({ type: 'search', id, q })
      }),
    query: (q) =>
      new Promise((resolve) => {
        const id = ++pickId
        finds.set(id, resolve)
        send({ type: 'query', id, q })
      }),
    table: (req) =>
      new Promise((resolve) => {
        const id = ++pickId
        tables.set(id, resolve)
        send({ type: 'table', id, req })
      }),
    insights: () =>
      new Promise((resolve) => {
        const id = ++pickId
        insights.set(id, resolve)
        send({ type: 'insights', id })
      }),
    busiest: (airports) =>
      new Promise((resolve) => {
        const id = ++pickId
        busy.set(id, resolve)
        send({ type: 'busiest', id, airports })
      }),
    alerts: () =>
      new Promise((resolve) => {
        const id = ++pickId
        alertsAsked.set(id, resolve)
        send({ type: 'alerts', id })
      }),
    stop: () => {
      document.removeEventListener('visibilitychange', onVisibility)
      worker.terminate()
    },
  }
}

/** The circle that covers everything on screen: centre of the map and the distance to its farthest corner. */
export function viewOf(map: MlMap): View {
  const c = map.getCenter().wrap()
  const b = map.getBounds()
  const corners = [b.getNorthWest(), b.getNorthEast(), b.getSouthWest(), b.getSouthEast()]
  const nm = Math.max(...corners.map((p) => c.distanceTo(p) / 1852))
  return { lat: c.lat, lon: c.lng, nm: Math.max(5, Math.min(nm, 10_800)), zoom: map.getZoom() }
}

/** Where an aircraft is now, moving on from its last fix (same maths as the shader). */
export function reckonNow(a: Live, nowEpoch = Date.now() / 1000) {
  if (a.onGround || a.speedKt == null || a.track == null) return { lon: a.lon, lat: a.lat }
  const R = 6371008.8
  const rad = Math.PI / 180
  const d = a.speedKt * 0.514444 * Math.min(Math.max(nowEpoch - a.fixEpoch, 0), 1800)
  const lat = a.lat + ((d * Math.cos(a.track * rad)) / R) / rad
  const lon = a.lon + ((d * Math.sin(a.track * rad)) / (R * Math.max(Math.cos(lat * rad), 0.05))) / rad
  return { lon, lat }
}
