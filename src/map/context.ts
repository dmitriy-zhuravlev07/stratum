import type { GeoJSONSource, Map as MlMap } from 'maplibre-gl'

/*
 * Context layers under the aircraft: airports, precipitation radar, day and night.
 * Each is added once and switched with visibility, so toggling is instant.
 */

/* ---------------- airports ---------------- */

interface AirportsFile {
  n: number
  icao: string[]
  iata: string[]
  name: string[]
  city: string[]
  country: string[] // ISO 3166-1 alpha-2
  countries: Record<string, string>
  lat: number[]
  lon: number[]
  size: number[]
  sched: number[]
  rwy: string[] // "09L/27R 12799 ASP;…"
  elev: (number | null)[]
  wiki?: string[]
}

/** lower draws first: size class, then scheduled service, then runway count and length (hubs) */
function airportRank(f: AirportsFile, i: number) {
  const runways = f.rwy[i] ? f.rwy[i].split(';') : []
  const longest = Math.max(0, ...runways.map((r) => Number(r.split(' ')[1]) || 0))
  return f.size[i] * 10 - f.sched[i] * 3 - Math.min(runways.length, 6) * 0.6 - longest / 6000
}

// the brand blue (--primary): airports are the only coloured places on the map
const AIRPORT = '#4b42f0'

export interface Airport {
  icao: string
  iata: string
  name: string
  city: string
  country: string
  /** ISO 3166-1 alpha-2 */
  cc: string
  lon: number
  lat: number
  /** 0 large, 1 medium, 2 small */
  size: number
  runways: number
  /** longest runway, ft; 0 if unknown */
  longestFt: number
  /** "09L/27R 12799 ASP;…": idents, length in ft, surface */
  rwy: string
  elevFt: number | null
  /** English Wikipedia article name */
  wiki: string
}

/** runways without helipads ("08H/26H") */
export const runwayList = (rwy: string) => (rwy ? rwy.split(';') : []).filter((r) => !/H(\/|\s)/.test(r.split(' ')[0] + ' '))

const runwaysOf = (rwy: string) => {
  const list = runwayList(rwy)
  return { runways: list.length, longestFt: Math.max(0, ...list.map((r) => Number(r.split(' ')[1]) || 0)) }
}

const canvasAt = (cssW: number, cssH: number, ratio = 2) => {
  const c = new OffscreenCanvas(Math.round(cssW * ratio), Math.round(cssH * ratio))
  const g = c.getContext('2d')!
  g.scale(ratio, ratio)
  return { c, g, done: () => ({ image: g.getImageData(0, 0, c.width, c.height), pixelRatio: ratio }) }
}

/** far out an airport is a small blue dot: it says "there is an airport here" and nothing more */
function airportDot() {
  const { g, done } = canvasAt(8, 8)
  g.beginPath()
  g.arc(4, 4, 2.6, 0, Math.PI * 2)
  g.fillStyle = AIRPORT
  g.fill()
  g.lineWidth = 1.2
  g.strokeStyle = '#18191a'
  g.stroke()
  return done()
}

/**
 * Closer in, a marker: a rounded pin in the brand blue with a white control tower, its point on
 * the airport. No code next to it; the name comes on hover. `ring` draws the hovered version.
 */
function airportPin(ring: boolean) {
  const w = 18
  const h = 23
  const { g, done } = canvasAt(w, h)
  const cx = w / 2
  const r = 7.6
  const cy = r + 1.2
  const pin = () => {
    g.beginPath()
    g.moveTo(cx, h - 1)
    // from the point up the left side into the circle, round, and back down to the point
    g.bezierCurveTo(cx - 2.6, h - 5, cx - r, cy + 4.6, cx - r, cy)
    g.arc(cx, cy, r, Math.PI, 0)
    g.bezierCurveTo(cx + r, cy + 4.6, cx + 2.6, h - 5, cx, h - 1)
    g.closePath()
  }
  pin()
  g.fillStyle = AIRPORT
  g.fill()
  g.lineWidth = ring ? 1.6 : 1
  g.strokeStyle = ring ? '#ffffff' : 'rgba(16,17,19,0.9)'
  g.stroke()
  // the tower: cab on a tapering shaft
  g.fillStyle = '#ffffff'
  g.beginPath()
  g.moveTo(cx - 3.4, cy - 3.2)
  g.lineTo(cx + 3.4, cy - 3.2)
  g.lineTo(cx + 2.4, cy - 0.6)
  g.lineTo(cx - 2.4, cy - 0.6)
  g.closePath()
  g.fill()
  g.fillRect(cx - 1.1, cy - 0.6, 2.2, 0.6)
  g.beginPath()
  g.moveTo(cx - 1.1, cy)
  g.lineTo(cx + 1.1, cy)
  g.lineTo(cx + 1.7, cy + 4.2)
  g.lineTo(cx - 1.7, cy + 4.2)
  g.closePath()
  g.fill()
  return done()
}

/**
 * The airports file, however long it takes: much of the app waits on it (airport pages, the
 * Airports list, deep links to an airport, the place names of emergencies), so a dropped request
 * is tried again, a little later each time, instead of leaving them all waiting for good.
 */
async function loadAirportsFile(): Promise<unknown> {
  for (let wait = 2000; ; wait = Math.min(wait * 2, 30_000)) {
    try {
      const res = await fetch('/data/airports.json')
      if (res.ok) return await res.json()
    } catch {
      /* offline or cut short: try again below */
    }
    await new Promise((r) => setTimeout(r, wait))
  }
}

/**
 * Airports from the reference file, by importance: large from the continent view on, medium from
 * regional zoom, small with an IATA code close in. Far out a dot, closer a marker; they give way to
 * each other by rank, so a region shows its hubs first and the map never fills up with them.
 * Replaces the tile-based airport codes of the base style.
 */
export async function addAirports(map: MlMap, beforeId?: string) {
  const f = (await loadAirportsFile()) as AirportsFile
  const features = []
  for (let i = 0; i < f.n; i++) {
    features.push({
      type: 'Feature' as const,
      properties: {
        icao: f.icao[i],
        iata: f.iata[i],
        name: f.name[i],
        city: f.city[i],
        country: f.countries[f.country[i]] ?? f.country[i],
        size: f.size[i],
        ...runwaysOf(f.rwy[i]),
        rank: airportRank(f, i),
      },
      geometry: { type: 'Point' as const, coordinates: [f.lon[i] / 1e4, f.lat[i] / 1e4] },
    })
  }
  if (map.getLayer('airport-codes')) map.removeLayer('airport-codes')
  map.addSource('airports', { type: 'geojson', data: { type: 'FeatureCollection', features } })
  const dot = airportDot()
  map.addImage('airport-dot', dot.image, { pixelRatio: dot.pixelRatio })
  for (const ring of [false, true]) {
    const pin = airportPin(ring)
    map.addImage(ring ? 'airport-pin-hover' : 'airport-pin', pin.image, { pixelRatio: pin.pixelRatio })
  }

  const tiers = [
    { size: 0, from: 3.5, pinFrom: 5.5, scale: 1 },
    { size: 1, from: 6.5, pinFrom: 8, scale: 0.86 },
    { size: 2, from: 9, pinFrom: 10, scale: 0.76 },
  ]
  const ids: string[] = []
  // small first, so the large airports end up on top: MapLibre places the upper layers' symbols
  // first, and a hub must win over the small fields around it
  for (const t of [...tiers].reverse()) {
    const filter = ['==', ['get', 'size'], t.size] as never
    map.addLayer(
      {
        id: `airports-${t.size}`,
        type: 'symbol',
        source: 'airports',
        minzoom: t.from,
        maxzoom: t.pinFrom,
        filter,
        layout: {
          'icon-image': 'airport-dot',
          'icon-size': t.scale,
          'icon-padding': ['interpolate', ['linear'], ['zoom'], 3.5, 12, 7, 4] as never,
          'symbol-sort-key': ['get', 'rank'],
        },
        paint: { 'icon-opacity': ['interpolate', ['linear'], ['zoom'], t.from, 0, t.from + 0.3, t.size === 2 ? 0.7 : 1] },
      },
      beforeId,
    )
    map.addLayer(
      {
        id: `airports-${t.size}-pin`,
        type: 'symbol',
        source: 'airports',
        minzoom: t.pinFrom,
        filter,
        layout: {
          'icon-image': 'airport-pin',
          'icon-size': t.scale,
          'icon-anchor': 'bottom',
          // generous spacing: a few clear markers rather than a carpet of them
          'icon-padding': ['interpolate', ['linear'], ['zoom'], 5.5, 16, 10, 6] as never,
          'symbol-sort-key': ['get', 'rank'],
        },
        paint: { 'icon-opacity': ['interpolate', ['linear'], ['zoom'], t.pinFrom, 0, t.pinFrom + 0.25, 1] },
      },
      beforeId,
    )
    ids.push(`airports-${t.size}`, `airports-${t.size}-pin`)
  }
  // the hovered airport, drawn again on top: a touch bigger, with a white ring
  map.addLayer(
    {
      id: 'airports-hover',
      type: 'symbol',
      source: 'airports',
      filter: ['==', ['get', 'icao'], ''],
      layout: {
        'icon-image': ['step', ['zoom'], 'airport-dot', 5.5, 'airport-pin-hover'],
        'icon-size': ['step', ['zoom'], 1.6, 5.5, 1.15],
        'icon-anchor': ['step', ['zoom'], 'center', 5.5, 'bottom'] as never,
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
    },
    beforeId,
  )
  ids.push('airports-hover')

  const airportAt = (i: number): Airport => ({
    icao: f.icao[i],
    iata: f.iata[i],
    name: f.name[i],
    city: f.city[i],
    country: f.countries[f.country[i]] ?? f.country[i],
    cc: f.country[i],
    lon: f.lon[i] / 1e4,
    lat: f.lat[i] / 1e4,
    size: f.size[i],
    ...runwaysOf(f.rwy[i]),
    rwy: f.rwy[i],
    elevFt: f.elev[i] ?? null,
    wiki: f.wiki?.[i] ?? '',
  })
  const index = new Map(f.icao.map((icao, i) => [icao, i]))
  const ranks = Float32Array.from({ length: f.n }, (_, i) => airportRank(f, i))
  const folded = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  let names: string[] | null = null // folded "name city", built on the first search
  let all: Airport[] | null = null

  let hovered: string | null = null
  let selected: string | null = null
  const ringed = () => map.setFilter('airports-hover', ['in', ['get', 'icao'], ['literal', [hovered ?? '', selected ?? '']]])
  return {
    setVisible(on: boolean) {
      for (const id of ids) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none')
    },
    /** all airports, only the large ones, or none */
    setMode(mode: 'all' | 'major' | 'off') {
      for (const id of ids) {
        const on = mode === 'all' || (mode === 'major' && (id.startsWith('airports-0') || id === 'airports-hover'))
        map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none')
      }
    },
    /** every airport, the most important first */
    all(): Airport[] {
      all ??= [...Array(f.n).keys()].sort((a, b) => ranks[a] - ranks[b]).map(airportAt)
      return all
    },
    byIcao(icao: string): Airport | null {
      const i = index.get(icao.toUpperCase())
      return i == null ? null : airportAt(i)
    },
    /** the large airport nearest a point: names a stretch of sky ("around Frankfurt") */
    nearestLarge(lat: number, lon: number): Airport | null {
      const cos = Math.cos((lat * Math.PI) / 180)
      let best = -1
      let bestD = Infinity
      for (let i = 0; i < f.n; i++) {
        if (f.size[i] !== 0) continue
        const dx = (((f.lon[i] / 1e4 - lon + 540) % 360) - 180) * cos
        const dy = f.lat[i] / 1e4 - lat
        const d = dx * dx + dy * dy
        if (d < bestD) {
          bestD = d
          best = i
        }
      }
      return best < 0 ? null : airportAt(best)
    },
    /** by IATA or ICAO code first, then by name or city; bigger airports first */
    search(q: string, limit = 5): Airport[] {
      const s = q.trim()
      if (s.length < 2) return []
      names ??= f.name.map((n, i) => folded(`${n} ${f.city[i]}`))
      const up = s.toUpperCase()
      const low = folded(s)
      const hits: { i: number; score: number }[] = []
      for (let i = 0; i < f.n; i++) {
        let score = 0
        if (f.iata[i] === up || f.icao[i] === up) score = 100
        else if (s.length >= 3 && f.icao[i].startsWith(up)) score = 40
        else {
          // three letters are usually a code: by name, only airports people would mean
          const at = low.length > 3 || f.size[i] < 2 ? names[i].indexOf(low) : -1
          if (at === 0 || (at > 0 && names[i][at - 1] === ' ')) score = 30
          else if (at > 0 && low.length >= 4) score = 10
        }
        if (score) hits.push({ i, score: score - ranks[i] })
      }
      return hits
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
        .map((h) => airportAt(h.i))
    },
    /** the chosen airport keeps its ring while its card is open */
    select(icao: string | null) {
      selected = icao
      ringed()
    },
    /** the airport marker under a screen point, if any */
    at(point: { x: number; y: number }): Airport | null {
      // the ends of a selected flight's route sit on (and hide) their airport's pin: they count too
      const layers = [...ids, 'sel-ends', 'sel-ends-label'].filter((id) => map.getLayer(id))
      const box: [[number, number], [number, number]] = [
        [point.x - 6, point.y - 6],
        [point.x + 6, point.y + 6],
      ]
      const hit = map.queryRenderedFeatures(box, { layers })[0]
      if (!hit || hit.geometry.type !== 'Point') return null
      const i = index.get(String(hit.properties.icao ?? '').toUpperCase())
      return i == null ? null : airportAt(i)
    },
    hover(a: Airport | null) {
      const icao = a?.icao ?? null
      if (icao === hovered) return
      hovered = icao
      ringed()
    },
  }
}

export type Airports = Awaited<ReturnType<typeof addAirports>>

/* ---------------- precipitation radar (RainViewer) ---------------- */

const RADAR_EVERY = 10 * 60_000

/** The latest radar picture. RainViewer serves tiles up to zoom 7; MapLibre scales them beyond. */
export function radarLayer(map: MlMap, beforeId?: string) {
  let timer = 0
  let path = ''
  let on = false

  async function refresh() {
    try {
      const j = await (await fetch('https://api.rainviewer.com/public/weather-maps.json')).json()
      const frame = j.radar?.past?.at(-1)
      if (!frame || frame.path === path) return
      path = frame.path
      const tiles = [`${j.host}${frame.path}/256/{z}/{x}/{y}/2/1_1.png`]
      const src = map.getSource('radar') as { setTiles?: (t: string[]) => void } | undefined
      if (src?.setTiles) src.setTiles(tiles)
      else {
        map.addSource('radar', { type: 'raster', tiles, tileSize: 256, maxzoom: 7, attribution: 'Radar © RainViewer' })
        map.addLayer(
          { id: 'radar', type: 'raster', source: 'radar', paint: { 'raster-opacity': 0.5, 'raster-fade-duration': 300 } },
          beforeId,
        )
      }
      map.setLayoutProperty('radar', 'visibility', on ? 'visible' : 'none')
    } catch {
      /* radar is a nice-to-have; try again at the next refresh */
    }
  }

  return {
    setVisible(v: boolean) {
      on = v
      // the timer is set (or cleared) at once, not after the first answer: switching on and off
      // quickly then leaves no timer behind, and switching on twice leaves only one
      clearInterval(timer)
      timer = v ? window.setInterval(refresh, RADAR_EVERY) : 0
      if (v) void refresh() // shows the layer itself once the picture is in
      if (map.getLayer('radar')) map.setLayoutProperty('radar', 'visibility', v ? 'visible' : 'none')
    },
  }
}

/* ---------------- day and night ---------------- */

const rad = Math.PI / 180

/** where the sun is overhead (degrees), from the low-precision formulas of the Astronomical Almanac */
export function subsolarPoint(date = new Date()) {
  const n = date.getTime() / 86_400_000 + 2440587.5 - 2451545.0
  const L = (280.46 + 0.9856474 * n) % 360
  const g = ((357.528 + 0.9856003 * n) % 360) * rad
  const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad
  const eps = (23.439 - 0.0000004 * n) * rad
  const decl = Math.asin(Math.sin(eps) * Math.sin(lambda))
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda))
  const gmst = (18.697374558 + 24.06570982441908 * n) % 24
  let lon = ra / rad - gmst * 15
  lon = ((((lon + 180) % 360) + 360) % 360) - 180
  return { lat: decl / rad, lon }
}

/**
 * The region where the sun is lower than `elevation` degrees. Along each meridian the sun's height
 * rises to a peak and falls towards the dark pole, so the boundary is found by bisection between
 * the peak and that pole: no closed-form root picking, no jumps at any longitude.
 */
function darkRegion(sun: { lat: number; lon: number }, elevation: number) {
  const d = sun.lat * rad
  const target = Math.sin(elevation * rad)
  const darkPole = sun.lat >= 0 ? -Math.PI / 2 : Math.PI / 2 // the pole in polar night
  const lim = 89.9
  const ring: [number, number][] = []
  for (let lon = -180; lon <= 180; lon += 1.5) {
    const H = (lon - sun.lon) * rad
    const A = Math.sin(d)
    const B = Math.cos(d) * Math.cos(H)
    const f = (phi: number) => A * Math.sin(phi) + B * Math.cos(phi) - target // > 0: sun higher than the band
    const peak = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, Math.atan2(A, B)))
    let lat: number
    if (f(peak) <= 0) lat = -darkPole // dark all along this meridian: the band reaches the far pole
    else if (f(darkPole) > 0) lat = darkPole // lit all along: nothing dark on this meridian
    else {
      let lo = peak
      let hi = darkPole
      for (let k = 0; k < 32; k++) {
        const mid = (lo + hi) / 2
        if (f(mid) > 0) lo = mid
        else hi = mid
      }
      lat = (lo + hi) / 2
    }
    ring.push([lon, Math.max(-lim, Math.min(lim, lat / rad))])
  }
  const pole = darkPole > 0 ? lim : -lim
  ring.push([180, pole], [-180, pole], ring[0])
  return { type: 'Feature' as const, properties: {}, geometry: { type: 'Polygon' as const, coordinates: [ring] } }
}

/**
 * Night shading built from many faint bands, from just above the horizon down to astronomical
 * twilight, so darkness grows gradually over ~2,000 km instead of stepping. Total darkness stays
 * moderate: the night side must still read as part of the globe against the background.
 */
const NIGHT_BANDS = Array.from({ length: 12 }, (_, i) => 2 - i * 1.6) // sun elevation: +2° … −15.6°
const NIGHT_BAND_OPACITY = 0.04 // 12 bands → about 0.4 at full night

export function dayNightLayer(map: MlMap, beforeId?: string) {
  const bands = NIGHT_BANDS
  const draw = () => {
    const sun = subsolarPoint()
    bands.forEach((h, i) => (map.getSource(`night-${i}`) as GeoJSONSource | undefined)?.setData(darkRegion(sun, h)))
  }
  const sun = subsolarPoint()
  bands.forEach((h, i) => {
    map.addSource(`night-${i}`, { type: 'geojson', data: darkRegion(sun, h) })
    map.addLayer({ id: `night-${i}`, type: 'fill', source: `night-${i}`, paint: { 'fill-color': '#000', 'fill-opacity': NIGHT_BAND_OPACITY, 'fill-antialias': false } }, beforeId)
  })
  const timer = window.setInterval(draw, 60_000)
  return {
    setVisible(on: boolean) {
      bands.forEach((_, i) => map.setLayoutProperty(`night-${i}`, 'visibility', on ? 'visible' : 'none'))
    },
    destroy: () => clearInterval(timer),
  }
}

/* ---------------- the globe's edge ---------------- */

/**
 * A thin lit rim around the globe, so its night side never melts into the background.
 * MapLibre's own atmosphere is lit from one direction and leaves the far side dark; this ring is
 * even all round. The camera sees a little less than a hemisphere, so the visible edge is found by
 * projecting points towards the horizon and keeping the farthest one from the centre.
 */
export function globeRim(map: MlMap) {
  const el = document.createElement('div')
  el.className = 'globe-rim round'
  map.getContainer().appendChild(el)
  const place = () => {
    const globe = map.getProjection()?.type === 'globe'
    const fade = Math.max(0, Math.min(1, (5.2 - map.getZoom()) / 1.2))
    if (!globe || fade === 0) {
      el.style.opacity = '0'
      return
    }
    const c = map.getCenter()
    const mid = map.project(c)
    const lat1 = (c.lat * Math.PI) / 180
    let r = 0
    // along the great circle due east of the centre (bearing 90°)
    for (let deg = 70; deg <= 90; deg += 1) {
      const d = (deg * Math.PI) / 180
      const lat = Math.asin(Math.sin(lat1) * Math.cos(d))
      const lon = c.lng + (Math.atan2(Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat)) * 180) / Math.PI
      const p = map.project([lon, (lat * 180) / Math.PI])
      r = Math.max(r, Math.hypot(p.x - mid.x, p.y - mid.y))
    }
    el.style.opacity = String(fade)
    el.style.width = el.style.height = `${r * 2}px`
    el.style.transform = `translate3d(${mid.x - r}px, ${mid.y - r}px, 0)`
  }
  map.on('render', place)
  place()
  return { destroy: () => (map.off('render', place), el.remove()) }
}
