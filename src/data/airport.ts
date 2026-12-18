import type { Metar } from './lookups'
import { API } from './api'

/*
 * What the airport page knows about an airport beyond the reference file: runway geometry (loaded
 * only here), the forecast (TAF, through the proxy), and which runway is in use, from the
 * aircraft lined up on it or else from the wind.
 */

const rad = Math.PI / 180
const FT = 0.3048

/* ---------------- runways ---------------- */

export interface RunwayEnd {
  ident: string
  /** threshold, metres east and north of the airport's reference point */
  x: number
  y: number
  /** true heading of a landing or take-off in this direction */
  hdg: number
}

export interface Runway {
  ends: [RunwayEnd, RunwayEnd]
  lengthFt: number
  widthFt: number | null
  surface: string
  /** false: laid out from its heading, the file had no coordinates for its ends */
  surveyed: boolean
}

type Row = [string, string, number, number | null, string, number | null, number | null, number | null, number | null, number | null]

let file: Promise<Record<string, Row[]>> | null = null

const norm = (deg: number) => ((deg % 360) + 360) % 360

/** "27L" → 270 (magnetic, close enough where the file has no true heading) */
const identHeading = (ident: string) => {
  const n = Number(/^\d{1,2}/.exec(ident)?.[0])
  return Number.isFinite(n) ? norm(n * 10) : null
}

function build([le, he, lengthFt, widthFt, surface, lx, ly, hx, hy, hdgT]: Row): Runway | null {
  if (lx != null && ly != null && hx != null && hy != null && (lx !== hx || ly !== hy)) {
    const hdg = norm(Math.atan2(hx - lx, hy - ly) / rad)
    return {
      ends: [
        { ident: le, x: lx, y: ly, hdg },
        { ident: he, x: hx, y: hy, hdg: norm(hdg + 180) },
      ],
      lengthFt,
      widthFt,
      surface,
      surveyed: true,
    }
  }
  const hdg = hdgT ?? identHeading(le)
  if (hdg == null) return null
  // parallel runways side by side: L to the left of the direction of travel, R to the right
  const side = /L$/.test(le) ? -1 : /R$/.test(le) ? 1 : 0
  const d = { x: Math.sin(hdg * rad), y: Math.cos(hdg * rad) }
  const c = { x: d.y * side * 350, y: -d.x * side * 350 }
  const half = (lengthFt * FT) / 2
  return {
    ends: [
      { ident: le, x: c.x - d.x * half, y: c.y - d.y * half, hdg },
      { ident: he, x: c.x + d.x * half, y: c.y + d.y * half, hdg: norm(hdg + 180) },
    ],
    lengthFt,
    widthFt,
    surface,
    surveyed: false,
  }
}

export function runwaysAt(icao: string): Promise<Runway[]> {
  file ??= fetch('/data/runways.json')
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then((j) => j.airports as Record<string, Row[]>)
    .catch(() => {
      file = null // try again next time
      return {}
    })
  return file.then((all) => (all[icao] ?? []).map(build).filter((r): r is Runway => r != null))
}

/* ---------------- forecast ---------------- */

export interface TafPart {
  from: number
  to: number
  change: string | null
  probability: number | null
  windDir: number | 'VRB' | null
  windKt: number | null
  gustKt: number | null
  visibility: string | null
  weather: string | null
  clouds: { cover: string; baseFt: number | null }[]
}

export interface Taf {
  id: string
  issued: number
  from: number
  to: number
  raw: string
  parts: TafPart[]
}

const tafs = new Map<string, { at: number; p: Promise<Taf | null> }>()

export function tafOf(icao: string) {
  const hit = tafs.get(icao)
  if (hit && Date.now() - hit.at < 900_000) return hit.p
  const p = fetch(`${API}/api/taf?ids=${icao}`)
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => (j?.tafs?.[0] as Taf | undefined) ?? null)
    .catch(() => null)
  tafs.set(icao, { at: Date.now(), p })
  return p
}

/* ---------------- runway in use ---------------- */

/** wind along and across a heading: head > 0 is a headwind, cross > 0 blows from the right */
export function windOn(hdg: number, windDir: number, windKt: number) {
  const a = (windDir - hdg) * rad
  return { head: windKt * Math.cos(a), cross: windKt * Math.sin(a) }
}

export interface InUse {
  /** idents of the runway ends in use */
  ends: Set<string>
  /** traffic: aircraft are lined up on them; wind: the ends most into the wind; calm: no telling */
  why: 'traffic' | 'wind' | 'calm' | 'none'
  /** how many aircraft were seen lined up, when `why` is traffic */
  seen: number
}

/** an aircraft near the airport: metres east and north of it, height above it, true track */
export interface Lined {
  x: number
  y: number
  aglFt: number
  track: number
}

const diff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180)

/**
 * The ends aircraft are using: arrivals on final line up behind a threshold, departures lift off
 * along the runway and climb out beyond its far end. Traffic tells the truth when there is some;
 * the wind is the fallback (airports land and take off into it).
 */
export function runwayInUse(runways: Runway[], metar: Metar | null | undefined, near: Lined[]): InUse {
  const votes = new Map<string, number>()
  for (const r of runways)
    for (const [i, e] of r.ends.entries()) {
      const far = r.ends[1 - i]
      const d = { x: Math.sin(e.hdg * rad), y: Math.cos(e.hdg * rad) }
      for (const a of near) {
        if (a.aglFt > 4000 || diff(a.track, e.hdg) > 12) continue
        // along the centreline from this threshold, and how far off it
        const vx = a.x - e.x
        const vy = a.y - e.y
        const along = vx * d.x + vy * d.y
        const off = Math.abs(vx * d.y - vy * d.x)
        const runwayLength = Math.hypot(far.x - e.x, far.y - e.y)
        // on final, over the runway (touching down or lifting off), or climbing out beyond it
        const onFinal = along < 0 && along > -20_000 && off < 900
        const onRunway = along >= 0 && along <= runwayLength && off < 300
        const climbing = along > runwayLength && along < runwayLength + 15_000 && off < 1500
        if (onFinal || onRunway || climbing) votes.set(e.ident, (votes.get(e.ident) ?? 0) + 1)
      }
    }
  if (votes.size) return { ends: new Set(votes.keys()), why: 'traffic', seen: [...votes.values()].reduce((s, n) => s + n, 0) }

  const w = metar && typeof metar.windDir === 'number' && metar.windKt != null && metar.windKt >= 4 ? { dir: metar.windDir, kt: metar.windKt } : null
  if (!runways.length) return { ends: new Set(), why: 'none', seen: 0 }
  if (!w) return { ends: new Set(), why: metar ? 'calm' : 'none', seen: 0 }
  const all = runways.flatMap((r) => r.ends)
  const best = all.reduce((b, e) => (windOn(e.hdg, w.dir, w.kt).head > windOn(b.hdg, w.dir, w.kt).head ? e : b))
  // the best end and the ends parallel to it: parallel runways work the same direction
  return { ends: new Set(all.filter((e) => diff(e.hdg, best.hdg) < 25).map((e) => e.ident)), why: 'wind', seen: 0 }
}
