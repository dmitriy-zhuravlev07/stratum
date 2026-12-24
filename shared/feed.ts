/*
 * One model for aircraft from every source, and the compact form the proxy sends it in.
 *
 * Shared by the proxy (Node), the browser worker and the snapshot script, so it imports nothing
 * and uses only syntax Node can run straight from a .ts file.
 *
 * Wire format: columns, not objects. Every column is a plain array of the same length; numbers
 * are rounded integers (positions to ~1 m, track to 0.1°) so gzip has repeated digits to work
 * with. A missing value is null.
 */

export type SourceId = 'flyitaly' | 'adsb.fi' | 'adsb.lol' | 'opensky' | 'snapshot'

/** One aircraft, normalised. Units: degrees, feet, knots, feet per minute, seconds. */
export interface Aircraft {
  hex: string // ICAO 24-bit address, lower case
  callsign: string // trimmed, '' if unknown
  reg: string // registration, '' if unknown
  type: string // ICAO type designator (A320, B77W), '' if unknown
  squawk: string // '' if unknown
  lon: number
  lat: number
  altFt: number | null // barometric, null if unknown
  speedKt: number | null // ground speed
  track: number | null // degrees from true north
  vRateFpm: number | null
  /** ADS-B emitter category in OpenSky numbering: 2 light … 6 heavy, 8 rotorcraft, 9 glider, 0 unknown */
  category: number
  ageS: number // how old the position was when the source answered
  onGround: boolean
  emergency: boolean
  /** position from multilateration or a ground relay rather than the aircraft's own ADS-B */
  estimated: boolean
}

export const FLAG = { ground: 1, emergency: 2, estimated: 4 } as const

export interface Feed {
  v: 1
  src: SourceId
  /** when the source took this picture (epoch s) */
  t: number
  /** when the proxy sent it (epoch s); with `t` the client knows how old the picture is */
  sent: number
  /** the world put together from circles, with some still missing: ask again soon */
  partial?: boolean
  n: number
  hex: string[]
  cs: string[]
  reg: string[]
  type: string[]
  sq: string[]
  lon: number[] // × 1e5
  lat: number[] // × 1e5
  alt: (number | null)[]
  gs: (number | null)[]
  trk: (number | null)[] // × 10
  vr: (number | null)[]
  cat: number[]
  age: number[] // × 10
  f: number[] // FLAG bits
}

const int = (v: number | null, k = 1) => (v == null || !Number.isFinite(v) ? null : Math.round(v * k))

export function encodeFeed(src: SourceId, t: number, list: Aircraft[]): Feed {
  const f: Feed = {
    v: 1, src, t, sent: Date.now() / 1000, n: list.length,
    hex: [], cs: [], reg: [], type: [], sq: [], lon: [], lat: [], alt: [], gs: [], trk: [], vr: [], cat: [], age: [], f: [],
  }
  for (const a of list) {
    f.hex.push(a.hex)
    f.cs.push(a.callsign)
    f.reg.push(a.reg)
    f.type.push(a.type)
    f.sq.push(a.squawk)
    f.lon.push(Math.round(a.lon * 1e5))
    f.lat.push(Math.round(a.lat * 1e5))
    f.alt.push(int(a.altFt))
    f.gs.push(int(a.speedKt))
    f.trk.push(int(a.track, 10))
    f.vr.push(int(a.vRateFpm))
    f.cat.push(a.category)
    f.age.push(Math.max(0, Math.round(a.ageS * 10)))
    f.f.push((a.onGround ? FLAG.ground : 0) | (a.emergency ? FLAG.emergency : 0) | (a.estimated ? FLAG.estimated : 0))
  }
  return f
}

export function decodeFeed(f: Feed): Aircraft[] {
  const out: Aircraft[] = new Array(f.n)
  for (let i = 0; i < f.n; i++) {
    const trk = f.trk[i]
    out[i] = {
      hex: f.hex[i],
      callsign: f.cs[i],
      reg: f.reg[i],
      type: f.type[i],
      squawk: f.sq[i],
      lon: f.lon[i] / 1e5,
      lat: f.lat[i] / 1e5,
      altFt: f.alt[i],
      speedKt: f.gs[i],
      track: trk == null ? null : trk / 10,
      vRateFpm: f.vr[i],
      category: f.cat[i],
      ageS: f.age[i] / 10,
      onGround: (f.f[i] & FLAG.ground) !== 0,
      emergency: (f.f[i] & FLAG.emergency) !== 0,
      estimated: (f.f[i] & FLAG.estimated) !== 0,
    }
  }
  return out
}

/* ---------------- shared helpers for the parsers ---------------- */

/** "A3" → 4, "B1" → 9, "C2" → 17 (OpenSky numbering) */
export function categoryFromCode(code: string | undefined): number {
  if (!code || code.length !== 2) return 0
  const n = Number(code[1])
  if (!Number.isInteger(n)) return 0
  switch (code[0]) {
    case 'A': return n === 0 ? 1 : 1 + n
    case 'B': return n === 0 ? 1 : 8 + n
    case 'C': return n === 0 ? 1 : 15 + n
    default: return 0
  }
}

export const EMERGENCY_SQUAWKS = new Set(['7500', '7600', '7700'])

/** surface vehicles and obstacles: categories C1–C5 */
export const isGroundVehicle = (category: number) => category >= 16 && category <= 20
