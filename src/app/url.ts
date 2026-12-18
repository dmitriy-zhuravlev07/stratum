import { NO_FILTER, type FeedFilter } from '../data/protocol'
import { SILHOUETTE_ORDER, type Silhouette } from '../map/silhouettes'
import { type Camera, DEFAULT_LAYERS, type Layers, type Page, type Selection, useApp } from './store'

/*
 * Everything worth sharing lives in the address: the page, the camera, globe or flat map, layers
 * that differ from the defaults, filters, and the selected flight or airport. Moving the map or
 * changing a filter replaces the entry; going to another page adds one, so Back works as expected.
 *
 *   /                          map
 *   /flight/4ca7b3             map with a flight's card open
 *   /?airport=LSZH             map with an airport's card open
 *   /airport/LSZH              the airport's page
 *   /aircraft/G-XLEA           an aircraft's page, by registration (or by Mode S address)
 *   /airline/BAW               an airline's page
 *   /flights, /airports, /insights, /alerts, /about
 *
 *   ll=48.104,2.083  z=5.2  view=map  layers=radar,-night,airports-major
 *
 * The camera joins the address only once it has left the view the app opened on (a link with ll
 * keeps it from the start), so a fresh visit reads just "/".
 *   alt=10000-40000  cat=heavy,light  airline=RYR,EZY  type=A320  on=air|ground  emergency=1
 */

const PAGES: Page[] = ['flights', 'airports', 'insights', 'alerts', 'about']

export const pathOf = (page: Page) => (page === 'map' ? '/' : `/${page}`)

export interface UrlState {
  page: Page
  /** the airport page's airport, or the airline page's airline */
  icao: string | null
  /** the aircraft page's aircraft */
  reg: string | null
  selection: Selection
  camera: Camera | null
  projection: 'globe' | 'mercator'
  layers: Layers
  filter: FeedFilter
}

const list = (v: string | null) => (v ? v.split(',').filter(Boolean) : [])

/** decodeURIComponent that never throws: a broken escape (/aircraft/%zz) is kept as typed */
export function safeDecode(s: string) {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

export function readUrl(loc: Location = location): UrlState {
  const q = new URLSearchParams(loc.search)
  const parts = loc.pathname.split('/').filter(Boolean)
  // an address with more parts than any page has leads nowhere
  const two = parts.length === 2
  let page: Page = 'map'
  let selection: Selection = null
  let icao: string | null = null
  let reg: string | null = null
  if (parts[0] === 'airport' && two && /^[A-Z0-9]{3,4}$/i.test(parts[1])) {
    page = 'airport'
    icao = parts[1].toUpperCase()
  } else if (parts[0] === 'airline' && two && /^[A-Z]{3}$/i.test(parts[1])) {
    page = 'airline'
    icao = parts[1].toUpperCase()
  } else if (parts[0] === 'aircraft' && two && /^[A-Z0-9-]{2,10}$/i.test(safeDecode(parts[1]))) {
    page = 'aircraft'
    reg = safeDecode(parts[1]).toUpperCase()
  } else if (parts[0] === 'flight' && two && /^[0-9a-f]{6}$/i.test(parts[1])) selection = { kind: 'flight', hex: parts[1].toLowerCase() }
  else if (parts.length === 1 && PAGES.includes(parts[0] as Page)) page = parts[0] as Page
  else if (parts.length) page = 'notfound'
  const ap = q.get('airport')
  if (page === 'map' && !selection && ap && /^[A-Z0-9]{3,4}$/i.test(ap)) selection = { kind: 'airport', icao: ap.toUpperCase() }

  let camera: Camera | null = null
  const ll = list(q.get('ll')).map(Number)
  const z = Number(q.get('z'))
  if (ll.length === 2 && ll.every(Number.isFinite) && Number.isFinite(z) && q.get('z'))
    camera = { lat: Math.max(-85, Math.min(85, ll[0])), lon: ll[1], zoom: Math.max(0, Math.min(18, z)) }

  const layers = { ...DEFAULT_LAYERS }
  for (const t of list(q.get('layers'))) {
    if (t === 'airports-major' || t === 'airports-off' || t === 'airports') layers.airports = t === 'airports' ? 'all' : (t.slice(9) as Layers['airports'])
    else {
      const k = t.replace(/^-/, '')
      if (k === 'radar' || k === 'night' || k === 'labels') layers[k] = !t.startsWith('-')
    }
  }

  const filter: FeedFilter = { ...NO_FILTER }
  const alt = (q.get('alt') ?? '').split('-')
  if (alt.length === 2) {
    const [lo, hi] = alt.map(Number)
    if (Number.isFinite(lo) && Number.isFinite(hi) && lo < hi) filter.alt = [lo, hi]
  }
  filter.categories = list(q.get('cat')).filter((c): c is Silhouette => SILHOUETTE_ORDER.includes(c as Silhouette))
  filter.airlines = list(q.get('airline')).map((s) => s.toUpperCase()).filter((s) => /^[A-Z]{3}$/.test(s))
  filter.types = list(q.get('type')).map((s) => s.toUpperCase()).filter((s) => /^[A-Z0-9]{2,4}$/.test(s))
  const on = q.get('on')
  if (on === 'air' || on === 'ground') filter.status = on
  filter.emergencies = q.get('emergency') === '1'

  return { page, icao, reg, selection, camera, projection: q.get('view') === 'map' ? 'mercator' : 'globe', layers, filter }
}

/** a number with at most `digits` decimals and no trailing zeros: 49.000 → 49, 4.20 → 4.2 */
const short = (v: number, digits: number) => String(Number(v.toFixed(digits)))

export function urlOf(s: UrlState, withCamera = true): string {
  const q = new URLSearchParams()
  if (s.page === 'map') {
    if (s.camera && withCamera) {
      q.set('ll', `${short(s.camera.lat, 3)},${short(((s.camera.lon + 540) % 360) - 180, 3)}`)
      q.set('z', short(s.camera.zoom, 2))
    }
    if (s.selection?.kind === 'airport') q.set('airport', s.selection.icao)
  }
  if (s.projection === 'mercator') q.set('view', 'map')
  const layers: string[] = []
  if (s.layers.airports !== DEFAULT_LAYERS.airports) layers.push(s.layers.airports === 'all' ? 'airports' : `airports-${s.layers.airports}`)
  for (const k of ['radar', 'night', 'labels'] as const) if (s.layers[k] !== DEFAULT_LAYERS[k]) layers.push(s.layers[k] ? k : `-${k}`)
  if (layers.length) q.set('layers', layers.join(','))
  const f = s.filter
  if (f.alt) q.set('alt', `${f.alt[0]}-${f.alt[1]}`)
  if (f.categories.length) q.set('cat', f.categories.join(','))
  if (f.airlines.length) q.set('airline', f.airlines.join(','))
  if (f.types.length) q.set('type', f.types.join(','))
  if (f.status !== 'any') q.set('on', f.status)
  if (f.emergencies) q.set('emergency', '1')
  const path =
    s.page === 'map' && s.selection?.kind === 'flight'
      ? `/flight/${s.selection.hex}`
      : s.page === 'airport' && s.icao
        ? `/airport/${s.icao}`
        : s.page === 'airline' && s.icao
          ? `/airline/${s.icao}`
          : s.page === 'aircraft' && s.reg
          ? `/aircraft/${encodeURIComponent(s.reg)}`
          : s.page === 'notfound'
            ? location.pathname
            : pathOf(s.page)
  const query = q.toString().replace(/%2C/g, ',')
  return query ? `${path}?${query}` : path
}

/** keep the address in step with the app, and the app with Back and Forward */
export function syncUrl() {
  const initial = readUrl()
  useApp.setState({
    page: initial.page,
    pageIcao: initial.icao,
    pageReg: initial.reg,
    selection: initial.selection,
    projection: initial.projection,
    layers: initial.layers,
    filter: initial.filter,
  })

  let timer = 0
  const pageKey = (page: Page, icao: string | null, reg: string | null) => (page === 'airport' || page === 'airline' ? `${page}/${icao}` : page === 'aircraft' ? `aircraft/${reg}` : page)
  let lastPage = pageKey(initial.page, initial.icao, initial.reg)
  let opening: Camera | null = null
  let moved = initial.camera != null
  const write = () => {
    const s = useApp.getState()
    if (!moved && s.camera) {
      opening ??= s.camera
      const c = s.camera
      moved = Math.abs(c.lat - opening.lat) > 0.01 || Math.abs(c.lon - opening.lon) > 0.01 || Math.abs(c.zoom - opening.zoom) > 0.05
    }
    const url = urlOf({ ...s, icao: s.pageIcao, reg: s.pageReg }, moved)
    const key = pageKey(s.page, s.pageIcao, s.pageReg)
    if (url === location.pathname + location.search) return
    // a pushed entry is marked: Back on a phone then knows there is a page of Stratum to go back to
    if (key !== lastPage) history.pushState({ stratum: true }, '', url)
    else history.replaceState(history.state, '', url)
    lastPage = key
  }
  useApp.subscribe((s, prev) => {
    if (s.page !== prev.page || s.pageIcao !== prev.pageIcao || s.pageReg !== prev.pageReg) {
      clearTimeout(timer)
      write()
      return
    }
    if (s.camera !== prev.camera || s.selection !== prev.selection || s.projection !== prev.projection || s.layers !== prev.layers || s.filter !== prev.filter) {
      // the camera moves in bursts: write once it settles
      clearTimeout(timer)
      timer = window.setTimeout(write, s.camera !== prev.camera ? 400 : 0)
    }
  })
  addEventListener('popstate', () => {
    const u = readUrl()
    lastPage = pageKey(u.page, u.icao, u.reg)
    useApp.setState({ page: u.page, pageIcao: u.icao, pageReg: u.reg, selection: u.selection, projection: u.projection, layers: u.layers, filter: u.filter })
  })
  return initial.camera
}
