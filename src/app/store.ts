import { create } from 'zustand'
import { type FeedFilter, type FeedStats, type FeedStatus, type Live, NO_FILTER } from '../data/protocol'
import type { Units } from '../data/format'
import type { Airport } from '../map/context'
import type { Projection } from '../map/projection'
import type { Route } from '../map/selection'

/*
 * App state. The map engine and the panels both read it; nothing here runs per frame. Live data
 * that changes every few seconds (status, the selected aircraft) is kept small and is read with
 * narrow selectors, so a status tick re-renders the status bar and nothing else.
 */

export type Page = 'map' | 'flights' | 'airports' | 'airport' | 'aircraft' | 'airline' | 'insights' | 'alerts' | 'about' | 'notfound'

export type AirportsMode = 'all' | 'major' | 'off'

export interface Layers {
  airports: AirportsMode
  radar: boolean
  night: boolean
  /** callsigns next to aircraft when zoomed in */
  labels: boolean
}

export const DEFAULT_LAYERS: Layers = { airports: 'all', radar: false, night: true, labels: true }

/** what the side panel shows */
export type RouteWhy = 'pending' | 'ok' | 'none' | 'mismatch'

export type Selection = { kind: 'flight'; hex: string } | { kind: 'airport'; icao: string } | null

export interface Camera {
  lon: number
  lat: number
  zoom: number
}

export interface Settings {
  units: Units
  reduceMotion: boolean
  /** the red count of emergency squawks on the Alerts tab (and the dot on the phone's menu) */
  alertCount: boolean
  /** a notice at the top when an aircraft starts squawking an emergency */
  alertNotices: boolean
}

interface State {
  page: Page
  /** the airport the airport page is about, or the airline the airline page is about */
  pageIcao: string | null
  /** the aircraft the aircraft page is about: its registration, or its Mode S address */
  pageReg: string | null
  projection: Projection
  layers: Layers
  filter: FeedFilter
  selection: Selection
  settings: Settings
  /** set by the map engine */
  camera: Camera | null
  status: FeedStatus | null
  stats: FeedStats | null
  /** the selected aircraft as of the last update; null once it has gone from the data */
  flight: Live | null
  route: Route | null
  /** why there is no route: still asking, none published, or published but not this flight */
  routeWhy: RouteWhy
  airport: Airport | null
  /** the camera keeps the selected aircraft in the middle */
  following: boolean
  /** aircraft squawking an emergency now, anywhere Stratum sees */
  emergencies: number
  /** the settings menu, which also lists the keys: open from its button or with ? */
  settingsOpen: boolean

  setPage(p: Page): void
  openAirport(icao: string): void
  openAircraft(key: string): void
  openAirline(icao: string): void
  setProjection(p: Projection): void
  setLayer<K extends keyof Layers>(k: K, v: Layers[K]): void
  setFilter(f: Partial<FeedFilter>): void
  resetFilter(): void
  select(s: Selection): void
  setSettings(s: Partial<Settings>): void
}

const SETTINGS_KEY = 'stratum.settings'

function savedSettings(): Settings {
  const system: Settings = { units: 'aviation', reduceMotion: matchMedia('(prefers-reduced-motion: reduce)').matches, alertCount: true, alertNotices: true }
  try {
    return { ...system, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') }
  } catch {
    return system
  }
}

export const useApp = create<State>()((set) => ({
  page: 'map',
  pageIcao: null,
  pageReg: null,
  projection: 'globe',
  layers: DEFAULT_LAYERS,
  filter: NO_FILTER,
  selection: null,
  settings: savedSettings(),
  camera: null,
  status: null,
  stats: null,
  flight: null,
  route: null,
  routeWhy: 'pending',
  airport: null,
  following: false,
  emergencies: 0,
  settingsOpen: false,

  setPage: (page) => set({ page }),
  openAirport: (icao) => set({ page: 'airport', pageIcao: icao.toUpperCase() }),
  openAircraft: (key) => set({ page: 'aircraft', pageReg: key.toUpperCase() }),
  // the airline page shares the code field with the airport page: only one of them is open
  openAirline: (icao) => set({ page: 'airline', pageIcao: icao.toUpperCase() }),
  setProjection: (projection) => set({ projection }),
  setLayer: (k, v) => set((s) => ({ layers: { ...s.layers, [k]: v } })),
  setFilter: (f) => set((s) => ({ filter: { ...s.filter, ...f } })),
  resetFilter: () => set({ filter: NO_FILTER }),
  select: (selection) =>
    set((s) => {
      if (JSON.stringify(s.selection) === JSON.stringify(selection)) return {}
      return { selection, flight: null, route: null, routeWhy: 'pending' as RouteWhy, airport: null, following: false }
    }),
  setSettings: (patch) =>
    set((s) => {
      const settings = { ...s.settings, ...patch }
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
      } catch {
        /* storage blocked or full (private mode): the setting still applies, for this visit */
      }
      return { settings }
    }),
}))

/**
 * No data at all: the sources do not answer and there is no snapshot. Pages then say so in place
 * of "loading…" or "nothing in the air", which would both be untrue.
 */
export const useNoData = () => useApp((s) => s.status?.mode === 'offline')
export const NO_DATA = 'No live data right now: the position sources are not answering.'

/** how many filters are applied: the number on the Filters button */
export function filterCount(f: FeedFilter) {
  return (
    (f.alt ? 1 : 0) +
    (f.categories.length ? 1 : 0) +
    (f.airlines.length ? 1 : 0) +
    (f.types.length ? 1 : 0) +
    (f.status !== 'any' ? 1 : 0) +
    (f.emergencies ? 1 : 0)
  )
}
