import type { Aircraft } from '../../shared/feed.ts'
import { SILHOUETTE_ORDER, silhouetteFor } from './silhouettes'

/*
 * What the aircraft layer uploads to the GPU, packed from the shared aircraft model.
 * Pure: runs in the feed worker, so the main thread only receives finished typed arrays.
 */

export const STATE = { airborne: 0, ground: 1, selected: 2, emergency: 3 } as const
/** atlas cell after the silhouettes: a plain dot for aircraft not yet shown as silhouettes */
export const DOT = SILHOUETTE_ORDER.length

export interface AircraftBuffers {
  count: number
  /** lon, lat in degrees */
  pos: Float32Array
  /** speed m/s, track radians, fix time (s on the layer clock), altitude ft */
  kin: Float32Array
  /** where the aircraft was being drawn before this update: lon, lat, speed m/s, track radians */
  prev: Float32Array
  /** previous fix time, time the glide from old to new position starts (-1: no glide) */
  blend: Float32Array
  /** icon index, state, zoom the silhouette is shown from */
  meta: Float32Array
  /** which aircraft each instance is, for picking and labels */
  hex: string[]
}

export interface Motion {
  lon: number
  lat: number
  speed: number // m/s
  track: number // radians
  fix: number // layer clock
}

export interface Packed {
  a: Aircraft
  fix: number // layer clock
  /** zoom the silhouette is shown from (below it: a dot in the middle zooms, nothing further out) */
  showFrom: number
  selected: boolean
  /** the motion it was drawn with before, and when the glide to the new one started */
  from?: Motion
  start?: number
}

export const motionOf = (a: Aircraft, fix: number): Motion => {
  const moving = a.speedKt != null && a.track != null && !a.onGround
  return { lon: a.lon, lat: a.lat, speed: moving ? a.speedKt! * 0.514444 : 0, track: ((a.track ?? 0) * Math.PI) / 180, fix }
}

export function packAircraft(list: readonly Packed[]): AircraftBuffers {
  const n = list.length
  const pos = new Float32Array(n * 2)
  const kin = new Float32Array(n * 4)
  const prev = new Float32Array(n * 4)
  const blend = new Float32Array(n * 2)
  const meta = new Float32Array(n * 3)
  const hex: string[] = new Array(n)
  for (let i = 0; i < n; i++) {
    const p = list[i]
    const a = p.a
    const m = motionOf(a, p.fix)
    pos[i * 2] = m.lon
    pos[i * 2 + 1] = m.lat
    kin[i * 4] = m.speed
    kin[i * 4 + 1] = m.track
    kin[i * 4 + 2] = m.fix
    kin[i * 4 + 3] = a.altFt ?? 0
    if (p.from && p.start != null) {
      prev[i * 4] = p.from.lon
      prev[i * 4 + 1] = p.from.lat
      prev[i * 4 + 2] = p.from.speed
      prev[i * 4 + 3] = p.from.track
      blend[i * 2] = p.from.fix
      blend[i * 2 + 1] = p.start
    } else blend[i * 2 + 1] = -1
    meta[i * 3] = SILHOUETTE_ORDER.indexOf(silhouetteFor(a.category))
    meta[i * 3 + 1] = p.selected ? STATE.selected : a.emergency ? STATE.emergency : a.onGround ? STATE.ground : STATE.airborne
    meta[i * 3 + 2] = p.showFrom
    hex[i] = a.hex
  }
  return { count: n, pos, kin, prev, blend, meta, hex }
}
