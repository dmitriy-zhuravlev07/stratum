import type { Aircraft, SourceId } from '../../shared/feed.ts'
import type { AircraftBuffers } from '../map/pack'
import type { Silhouette } from '../map/silhouettes'

/* Messages between the page and the feed worker. */

export interface View {
  lat: number
  lon: number
  /** radius that covers the whole visible map, nautical miles */
  nm: number
  zoom: number
}

/** an aircraft with the epoch time of its position, so the page can move it on */
export type Live = Aircraft & { fixEpoch: number }

/** What the map shows. Empty lists and nulls mean "any". The selected aircraft is always shown. */
export interface FeedFilter {
  /** barometric altitude, ft; aircraft on the ground count as 0 */
  alt: [number, number] | null
  categories: Silhouette[]
  /** ICAO airline designators, from the callsign (RYR 4KD → RYR) */
  airlines: string[]
  /** ICAO type designators */
  types: string[]
  status: 'any' | 'air' | 'ground'
  emergencies: boolean
}

export const NO_FILTER: FeedFilter = { alt: null, categories: [], airlines: [], types: [], status: 'any', emergencies: false }

/** What is in the data right now, before filters: feeds the filter menu and its counts. */
export interface FeedStats {
  total: number
  /** aircraft per 2,500 ft band from 0 to 45,000 (the last band takes everything above) */
  alt: number[]
  categories: Record<Silhouette, number>
  /** [ICAO designator, aircraft], most first */
  airlines: [string, number][]
  types: [string, number][]
}

/** RYR4KD → RYR: three letters and a digit is an airline flight; anything else (G-ABCD, N123AB) is not */
export const airlineOf = (callsign: string) => (/^[A-Z]{3}\d/.test(callsign) ? callsign.slice(0, 3) : '')

/** The Insights page: everything known, counted (filters don't apply: it is the whole sky). */
export interface Insights {
  /** newest picture among the layers (epoch s) */
  at: number
  air: number
  ground: number
  /** distinct airline prefixes and states of registration among aircraft in the air (no aircraft
   *  types: the world picture has none, only the areas looked at do) */
  airlineCount: number
  countryCount: number
  /** aircraft in the air, most first: [code, aircraft] */
  airlines: [string, number][]
  countries: [string, number][]
  /** aircraft in the air per ALT_BIN_FT band, 0 to ALT_MAX_FT (the last band takes everything above) */
  alt: number[]
  /** aircraft in the air per SPEED_BIN_KT of ground speed, the last bin takes everything above */
  speed: number[]
  /** the busiest SQUARE_DEG squares: the middle of their traffic, aircraft now and at the first
   *  sample of the session */
  squares: { lat: number; lon: number; n: number; first: number | null }[]
  /** aircraft in the air at each new world picture this session: [epoch s, aircraft] */
  history: [number, number][]
  /** aircraft in the air by the time of day where each one is (solar time from its longitude),
   *  in HOUR_BINS bins from midnight: the world's daily rhythm in one picture */
  hours: number[]
}

export const SPEED_BIN_KT = 50
export const SPEED_MAX_KT = 650
export const HOUR_BINS = 24

/** an airport's traffic now: aircraft in the air within BUSY_NM and below BUSY_FT above it */
export interface Busy {
  icao: string
  /** in the air near it, low */
  air: number
  arriving: number
  departing: number
  ground: number
}
/** an emergency seen this session: from its first picture to its last (or still on) */
export interface EmergencySeen {
  hex: string
  callsign: string
  squawk: string
  lat: number
  lon: number
  /** epoch s */
  from: number
  to: number
  ongoing: boolean
}

export interface Alerts {
  /** squawking an emergency in the current picture */
  now: Live[]
  /** the highest and the fastest in the air, within what an airliner or a business jet can do */
  highest: Live | null
  fastest: Live | null
  /** every emergency seen since the page opened, the latest first */
  seen: EmergencySeen[]
}

export const BUSY_NM = 20
export const BUSY_FT = 10_000
export const SQUARE_DEG = 5

export const ALT_BIN_FT = 2500
export const ALT_MAX_FT = 45000

export type ToWorker =
  | { type: 'start'; clockBase: number; offline?: boolean; sim?: Sim } // offline: skip the proxy, show the snapshot (demo and tests)
  | { type: 'view'; view: View }
  | { type: 'visible'; visible: boolean }
  | { type: 'stress'; n: number } // prototype: pad the data with jittered copies up to n
  | { type: 'select'; hex: string | null }
  /** the aircraft drawn nearest to a point, within `nm` */
  | { type: 'pick'; id: number; lon: number; lat: number; nm: number }
  | { type: 'filter'; filter: FeedFilter }
  /** aircraft whose callsign, registration, hex or type match, from everything loaded */
  | { type: 'search'; id: number; q: string }
  /** everything loaded that flies for an airline, or that is within `nm` of a point (an airport) */
  | { type: 'query'; id: number; q: FeedQuery }
  | { type: 'table'; id: number; req: TableRequest }
  | { type: 'insights'; id: number }
  /** the airports to rank, [icao, lat, lon, elevation ft]: sent once, the worker keeps them */
  | { type: 'busiest'; id: number; airports?: [string, number, number, number][] }
  | { type: 'alerts'; id: number }

/** the Flights table: one window of everything known, filtered by the map's filter, searched and sorted */
export type TableSort = 'flight' | 'type' | 'reg' | 'alt' | 'speed' | 'vrate' | 'squawk' | 'seen'

export interface TableRequest {
  q: string
  sort: TableSort
  /** 1 ascending, -1 descending */
  dir: 1 | -1
  offset: number
  limit: number
}

export interface TablePage {
  /** rows after filter and search */
  total: number
  /** everything known, before filter and search */
  all: number
  offset: number
  rows: Live[]
}

/** `fresh`: ask the sources about that circle now, whatever the map is looking at (the airport page) */
export type FeedQuery = { airline: string } | { near: { lat: number; lon: number; nm: number }; fresh?: boolean }

export type Mode = 'loading' | 'live' | 'delayed' | 'snapshot' | 'offline'

export interface LayerStatus {
  src: SourceId
  /** age of the picture when it arrived, s */
  ageS: number
  /** when it arrived (epoch s) */
  at: number
  aircraft: number
  /** the world with parts still missing (see Feed) */
  partial?: boolean
}

/** development only: sources that never answer (and no snapshot), or answer with old pictures */
export type Sim = 'nodata' | 'delayed'

export interface FeedStatus {
  mode: Mode
  /** fresh data for the visible area */
  area: LayerStatus | null
  /** the whole world, when zoomed out */
  global: LayerStatus | null
  aircraft: number
  /** of those, how many pass the filter */
  shown: number
  error: string | null
}

export type TrailPoint = [t: number, lon: number, lat: number]

export type FromWorker =
  | { type: 'frame'; buffers: AircraftBuffers }
  | { type: 'status'; status: FeedStatus }
  | { type: 'picked'; id: number; aircraft: Live | null }
  /**
   * the selected aircraft after every update; null once it is gone from the data. trail: the
   * positions this page has seen for it, [epoch s, lon, lat], sent with the first answer after a
   * selection (and again when it comes back into the data)
   */
  | { type: 'selected'; aircraft: Live | null; trail?: TrailPoint[] }
  /** aircraft to label by callsign: on screen, close enough to read (zoom 8 and in), at most 60 */
  | { type: 'labels'; list: Live[] }
  | { type: 'stats'; stats: FeedStats }
  | { type: 'found'; id: number; list: Live[] }
  | { type: 'table'; id: number; page: TablePage }
  | { type: 'insights'; id: number; insights: Insights }
  | { type: 'busiest'; id: number; list: Busy[] }
  | { type: 'alerts'; id: number; alerts: Alerts }
