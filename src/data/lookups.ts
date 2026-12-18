import { API } from './api'

/*
 * Details fetched for one selected thing, once per session: the aircraft's model and owner
 * (adsbdb), a photo of it (Planespotters, with the photographer's credit) and an airport's
 * latest weather report (METAR, through the proxy). All free, no keys; a failure is "unknown".
 */

function once<T>(cache: Map<string, Promise<T | null>>, key: string, load: () => Promise<T | null>) {
  let p = cache.get(key)
  if (!p) {
    p = load().catch(() => null)
    cache.set(key, p)
  }
  return p
}

export interface AircraftInfo {
  /** Mode S address, lower case */
  hex: string
  registration: string
  /** ICAO type designator: "A388" */
  icaoType: string
  /** "Boeing 777-236ER" */
  model: string
  owner: string
  country: string
  /** ISO 3166-1 alpha-2 of the country of registration */
  cc: string
}

/** a country's flag (3:2 SVG), or '' for codes without one */
export const flagUrl = (cc: string) => (/^[A-Z]{2}$/.test(cc) ? `/flags/${cc}.svg` : '')

const aircraft = new Map<string, Promise<AircraftInfo | null>>()

/** by Mode S address or by registration: adsbdb answers to either */
export const aircraftInfo = (key: string) =>
  once(aircraft, key.toLowerCase(), async () => {
    const r = await fetch(`https://api.adsbdb.com/v0/aircraft/${encodeURIComponent(key)}`)
    if (!r.ok) return null
    const a = (await r.json())?.response?.aircraft
    if (!a || typeof a !== 'object') return null
    // "777 236ER" → "777-236ER": the variant joins the model with a hyphen
    const type = String(a.type ?? '').replace(' ', '-')
    return {
      hex: String(a.mode_s ?? '').toLowerCase(),
      registration: String(a.registration ?? ''),
      icaoType: String(a.icao_type ?? ''),
      model: [a.manufacturer, type].filter(Boolean).join(' '),
      owner: String(a.registered_owner ?? ''),
      country: String(a.registered_owner_country_name ?? ''),
      cc: String(a.registered_owner_country_iso_name ?? '').toUpperCase(),
    }
  })

export interface Photo {
  src: string
  width: number
  height: number
  /** the photo's page on Planespotters */
  link: string
  by: string
}

const photos = new Map<string, Promise<Photo | null>>()

export const photoOf = (hex: string) =>
  once(photos, hex, async () => {
    const r = await fetch(`https://api.planespotters.net/pub/photos/hex/${hex}`)
    if (!r.ok) return null
    const p = (await r.json())?.photos?.[0]
    if (!p?.thumbnail_large?.src) return null
    return { src: p.thumbnail_large.src, width: p.thumbnail_large.size.width, height: p.thumbnail_large.size.height, link: p.link, by: p.photographer }
  })

export interface Metar {
  id: string
  obsTime: number
  raw: string
  tempC: number | null
  dewpC: number | null
  windDir: number | 'VRB' | null
  windKt: number | null
  gustKt: number | null
  visibility: string | null
  qnh: number | null
  category: 'VFR' | 'MVFR' | 'IFR' | 'LIFR' | null
  clouds: { cover: string; baseFt: number | null }[]
}

// weather changes: cached for five minutes rather than the session
const metars = new Map<string, { at: number; p: Promise<Metar | null> }>()

export function metarOf(icao: string) {
  const hit = metars.get(icao)
  if (hit && Date.now() - hit.at < 300_000) return hit.p
  const p = fetch(`${API}/api/metar?ids=${icao}`)
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => (j?.metars?.[0] as Metar | undefined) ?? null)
    .catch(() => null)
  metars.set(icao, { at: Date.now(), p })
  return p
}
