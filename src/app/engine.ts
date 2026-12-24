import { Map as MlMap, setWorkerUrl } from 'maplibre-gl'
import { gsap } from 'gsap'
// MapLibre's worker is a separate module; Vite's dependency bundling loses its relative path
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import 'maplibre-gl/dist/maplibre-gl.css'
import '../map/map.css'

/*
 * The camera's curves. MapLibre's default is CSS "ease", which starts with a jolt and stops on a
 * long crawl. A flight across the map lifts off gently and lands gently (in-out); a short move
 * the reader asked for (a zoom button, the glide onto a followed aircraft) answers at once and
 * comes to rest softly (out).
 */
const cameraInOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2)
const cameraOut = (t: number) => 1 - (1 - t) ** 4
import { mapStyle } from '../map/style'
import { AircraftLayer } from '../map/aircraftLayer'
import { type Feed, reckonNow, startFeed, viewOf } from '../data/feed'
import type { Live, Sim } from '../data/protocol'
import { altitude, nameOf, setUnits, speed } from '../data/format'
import { aircraftInteraction } from '../map/interaction'
import { AircraftTags, escapeHtml } from '../map/labels'
import { flagUrl } from '../data/lookups'
import { SelectionOverlay } from '../map/selection'
import { addAirports, type Airport, type Airports, dayNightLayer, globeRim, radarLayer } from '../map/context'
import { fitMinZoom, setProjection } from '../map/projection'
import { type Camera, type Layers, useApp } from './store'
import { homeRegion } from './region'

/*
 * The map and everything drawn on it, outside React. It reads the app state (layers, filters,
 * selection, projection) and writes back what only it knows (camera, feed status, the selected
 * aircraft as it moves). React components talk to it through the few methods below.
 */

setWorkerUrl(workerUrl)

const motion = () => !useApp.getState().settings.reduceMotion

/** the card on the right (360 px and the edge) covers that much of the map on a wider screen */
const SIDE = 376

const tipHtml = (a: Live) =>
  `<strong>${escapeHtml(nameOf(a))}</strong>${a.type ? `<span>${escapeHtml(a.type)}</span>` : ''}<em>${altitude(a)} · ${speed(a)}</em>`

/** "Paris (Roissy-en-France, Val-d'Oise)" → "Paris": the tooltip has one line for the place */
export const cityOf = (city: string) => city.replace(/\s*\(.*\)\s*/g, '').split(/\s*[/,]\s*/)[0].trim()

/* Two lines next to the code: the name, then the place and the ICAO code. The code sits in a
   blue block, the colour of the marker it belongs to. */
const airportHtml = (p: Airport) => {
  const place = [cityOf(p.city), p.country].filter(Boolean).join(', ')
  return (
    `<b class="ptip__code">${escapeHtml(p.iata || p.icao)}</b>` +
    `<strong class="ptip__name">${escapeHtml(p.name.split(' / ')[0])}</strong>` +
    `<em class="ptip__place">${flagUrl(p.cc) ? `<img class="flag" src="${flagUrl(p.cc)}" alt="">` : ''}${escapeHtml(place)}</em>` +
    (p.iata ? `<span class="ptip__icao">${escapeHtml(p.icao)}</span>` : '')
  )
}

export class MapEngine {
  readonly map: MlMap
  readonly feed: Feed
  private layer = new AircraftLayer()
  private tags: AircraftTags | null = null
  private selection: SelectionOverlay | null = null
  private airports: Airports | null = null
  private airportsReady: Promise<Airports>
  private airportsLoaded!: (a: Airports) => void
  private night: { setVisible(on: boolean): void } | null = null
  private radar: { setVisible(on: boolean): void } | null = null
  private interaction: ReturnType<typeof aircraftInteraction<Airport>>
  private lastLabels: Live[] = []
  private sentHex: string | null = null
  private hoveredAirport: string | null = null
  /** follow mode: the frame loop, and when the camera may start locking on (after its glide in) */
  private followFrame = 0
  private followFrom = 0
  private lastMoved = 0
  /** counts airline framing requests, so a slow older one does not win over a newer one */
  private framing = 0

  constructor(container: HTMLElement, camera: Camera | null) {
    const start = camera ?? homeRegion()
    this.map = new MlMap({
      container,
      style: mapStyle,
      center: [start.lon, start.lat],
      zoom: start.zoom,
      attributionControl: { compact: true },
      maxPitch: 0,
    })
    const map = this.map
    this.airportsReady = new Promise((done) => (this.airportsLoaded = done))
    map.dragRotate.disable()
    map.touchZoomRotate.disableRotation()
    map.keyboard.disableRotation()

    const app = useApp.getState
    setUnits(app().settings.units)

    this.feed = startFeed(
      this.layer.clockBase,
      {
        frame: (buffers) => {
          this.layer.setData(buffers)
          // the hovered aircraft may have gone (or been filtered out)
          const h = this.interaction.hovered
          if (h && !buffers.hex.includes(h.hex)) this.interaction.leave()
        },
        status: (status) => useApp.setState({ status }),
        stats: (stats) => useApp.setState({ stats }),
        selected: (a, trail) => {
          // an answer the worker sent before it heard of a newer selection: not ours any more
          const s = app().selection
          if (a && !(s?.kind === 'flight' && s.hex === a.hex)) return
          this.selection?.set(a, trail)
          // keep the last known state in the card when the aircraft leaves the data
          if (a) useApp.setState({ flight: a })
        },
        labels: (list) => {
          this.lastLabels = list
          if (app().layers.labels) this.tags?.setLabels(list, nameOf)
        },
      },
      new URLSearchParams(location.search).has('offline'), // ?offline shows the recorded snapshot
      // development: ?sim=nodata (nothing answers, no snapshot either), ?sim=delayed (old pictures)
      import.meta.env.DEV ? ((new URLSearchParams(location.search).get('sim') as Sim | null) ?? undefined) : undefined,
    )
    this.feed.filter(app().filter)
    this.layer.setGroundFocus(app().filter.status === 'ground')

    this.interaction = aircraftInteraction(
      map,
      this.feed,
      {
        hover: (a) => {
          this.layer.setHover(a?.hex ?? null)
          this.tags?.setTip(a, a ? tipHtml(a) : '')
        },
        select: (a) => {
          app().select(a ? { kind: 'flight', hex: a.hex } : null)
          if (a) useApp.setState({ flight: a })
        },
      },
      () => this.airportHover,
      // the store holds the selection; applySelection tells the feed, and Esc is handled below
      { appOwnsSelection: true },
    )

    map.on('load', async () => {
      // bottom to top: night shading and radar over land and sea, then roads, borders and labels,
      // then airports, the selected flight's lines and the aircraft
      globeRim(map)
      this.night = dayNightLayer(map, 'roads')
      this.radar = radarLayer(map, 'night-0')
      map.addLayer(this.layer)
      this.selection = new SelectionOverlay(map, 'aircraft')
      this.selection.onRoute = (route, routeWhy) => useApp.setState({ route, routeWhy })
      this.tags = new AircraftTags(map)
      this.applyLayers(app().layers)
      this.moved()
      this.airports = await addAirports(map, 'aircraft')
      this.airportsLoaded(this.airports)
      this.applyLayers(app().layers)
      this.applySelection()
    })
    map.on('style.load', () => setProjection(map, app().projection))
    map.on('resize', () => fitMinZoom(map, app().projection))
    map.on('moveend', () => this.moved())
    // taking the map by hand ends follow mode; zooming doesn't
    map.on('dragstart', () => app().following && useApp.setState({ following: false }))

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && app().selection && app().page === 'map') app().select(null)
    }
    addEventListener('keydown', onKey)

    // A click focuses the map, and once a key is pressed (G, F…) the browser rings it like a
    // keyboard focus, around the whole screen. The ring is only for those who reached it with Tab.
    let tabbing = false
    addEventListener('keydown', (e: KeyboardEvent) => e.key === 'Tab' && (tabbing = true), true)
    addEventListener('pointerdown', () => (tabbing = false), true)
    const canvas = map.getCanvas()
    canvas.addEventListener('focus', () => canvas.toggleAttribute('data-tabbed', tabbing))

    useApp.subscribe((s, prev) => {
      if (s.projection !== prev.projection) {
        setProjection(map, s.projection)
        if (motion()) gsap.fromTo(map.getCanvas(), { opacity: 0.25 }, { opacity: 1, duration: 0.5, ease: 'power2.out' })
      }
      if (s.layers !== prev.layers) this.applyLayers(s.layers)
      if (s.filter !== prev.filter) {
        this.feed.filter(s.filter)
        this.layer.setGroundFocus(s.filter.status === 'ground')
      }
      if (s.selection !== prev.selection) this.applySelection()
      if (s.settings.units !== prev.settings.units) {
        setUnits(s.settings.units)
        this.interaction.leave()
      }
      if (s.page !== prev.page) this.layer.setPaused(s.page !== 'map')
      if (s.following !== prev.following || (s.following && s.page !== prev.page)) this.setFollow(s.following && s.page === 'map')
    })
    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).map = map // for the console
  }

  /** airports answer to hover with a ring and a card above the marker, and to a click with their card */
  private airportHover = {
    at: (pt: { x: number; y: number }) => this.airports?.at(pt) ?? null,
    hover: (p: Airport | null) => {
      // called on every pointer move: only a change of airport touches the card
      if ((p?.icao ?? null) === this.hoveredAirport) return
      this.hoveredAirport = p?.icao ?? null
      this.airports?.hover(p)
      // a marker stands ~23 px tall at full size; far out the airport is a dot
      const lift = this.map.getZoom() >= 5.5 ? 26 : 6
      // the airport whose card is open needs no card over its marker as well
      const s = useApp.getState().selection
      const open = p && s?.kind === 'airport' && s.icao === p.icao
      this.tags?.setPlaceTip(open ? null : p, p ? airportHtml(p) : '', lift)
    },
    click: (p: Airport | null) => {
      const app = useApp.getState()
      if (p) {
        this.tags?.setPlaceTip(null)
        app.select({ kind: 'airport', icao: p.icao })
        useApp.setState({ airport: p })
      } else if (app.selection) app.select(null)
    },
  }

  /*
   * Follow mode. The camera glides to where the aircraft will be in half a second, then sits on
   * it every frame, reckoned the same way the aircraft layer draws it, so the aircraft stays still
   * in the middle while the world slides under it. Zoom stays the reader's, around the middle.
   */
  private setFollow(on: boolean) {
    cancelAnimationFrame(this.followFrame)
    this.followFrame = 0
    const map = this.map
    if (!on) {
      map.scrollZoom.enable()
      this.moved()
      return
    }
    const a = useApp.getState().flight
    if (!a) return void useApp.setState({ following: false })
    map.scrollZoom.enable({ around: 'center' })
    // on a phone the sheet folds as following starts: a frame later it has said how low it is
    // going, so the camera glides once, straight to the middle above the folded sheet, instead of
    // to the middle above the open one and then drifting down again
    if (map.getContainer().clientWidth <= 640) this.followFrame = requestAnimationFrame(() => this.glideOnto(a))
    else this.glideOnto(a)
  }

  private glideOnto(a: Live) {
    const map = this.map
    const glide = motion() ? 700 : 0
    const p = reckonNow(a, Date.now() / 1000 + glide / 1000)
    // the middle of the window: the aircraft followed is the centre of the picture. On a phone the
    // card is a sheet over the lower part, so there it is the middle of the map above the sheet;
    // the sheet folds and unfolds, and the aircraft eases to the new middle.
    const offset = this.aboveSheet()
    map.easeTo({ center: [p.lon, p.lat], offset, zoom: Math.max(map.getZoom(), 7), duration: glide, easing: cameraOut, essential: true })
    this.followFrom = performance.now() + glide
    const tick = () => {
      this.followFrame = requestAnimationFrame(tick)
      if (performance.now() < this.followFrom) return
      const f = useApp.getState().flight
      if (!f) return void useApp.setState({ following: false })
      const q = reckonNow(f)
      offset[1] += (this.aboveSheet()[1] - offset[1]) * 0.12
      map.easeTo({ center: [q.lon, q.lat], offset, duration: 0 })
    }
    this.followFrame = requestAnimationFrame(tick)
  }

  private moved() {
    // while following, the camera moves every frame: tell the feed and the address once a second
    const now = performance.now()
    if (this.followFrame && now - this.lastMoved < 1000) return
    this.lastMoved = now
    this.feed.setView(viewOf(this.map))
    const c = this.map.getCenter()
    useApp.setState({ camera: { lon: c.lng, lat: c.lat, zoom: this.map.getZoom() } })
  }

  private applyLayers(l: Layers) {
    this.airports?.setMode(l.airports)
    this.night?.setVisible(l.night)
    this.radar?.setVisible(l.radar)
    this.tags?.setLabels(l.labels ? this.lastLabels : [], nameOf)
  }

  private applySelection() {
    const s = useApp.getState().selection
    const hex = s?.kind === 'flight' ? s.hex : null
    // the selection may have changed on the map (interaction) or elsewhere (search, address, close)
    this.interaction.follow(hex)
    if (hex !== this.sentHex) {
      this.sentHex = hex
      this.feed.select(hex)
    }
    if (!hex) this.selection?.set(null)
    this.airports?.select(s?.kind === 'airport' ? s.icao : null)
    if (s?.kind === 'airport' && this.airports && useApp.getState().airport?.icao !== s.icao) {
      const ap = this.airports.byIcao(s.icao)
      if (ap) useApp.setState({ airport: ap })
      else useApp.getState().select(null)
    }
  }

  /* ---------------- for the controls ---------------- */

  /**
   * The middle of the window, or on a phone the middle of the map above the sheet: above where the
   * sheet is going when it is folding or opening (it says so in data-to), so the camera does not
   * chase it frame by frame.
   */
  private aboveSheet(): [number, number] {
    const el = this.map.getContainer()
    if (el.clientWidth > 640) return [0, 0]
    const side = document.querySelector<HTMLElement>('.side')
    if (!side || side.hidden) return [0, 0]
    const r = side.getBoundingClientRect()
    const to = Number(side.dataset.to)
    const cover = el.getBoundingClientRect().bottom - (to ? r.bottom - to : r.top)
    return [0, -Math.max(0, cover) / 2]
  }

  /** the middle of the map the card leaves open, as an offset from the middle of the window */
  besideCard(): [number, number] {
    const el = this.map.getContainer()
    if (el.clientWidth > 640) return [-SIDE / 2, 0]
    // a phone: the card is a sheet over the lower part of the map (up to 56 % of it)
    return [0, -(el.clientHeight * 0.56) / 2]
  }

  /**
   * Fly the camera there: a short hop is quick, a crossing of the world takes longer but never
   * drags (MapLibre paces the flight by distance; capped). `beside` aims at the open map beside
   * the card the flight or airport is about to open.
   */
  flyTo(lon: number, lat: number, zoom?: number, beside = false) {
    const z = zoom ?? this.map.getZoom()
    const offset = beside ? this.besideCard() : ([0, 0] as [number, number])
    if (motion()) this.map.flyTo({ center: [lon, lat], zoom: z, offset, speed: 1.4, curve: 1.42, maxDuration: 2400, easing: cameraInOut, essential: true })
    else this.map.easeTo({ center: [lon, lat], zoom: z, offset, duration: 0 })
  }

  /** an aircraft from search: select it and bring it into view where it is now */
  showFlight(a: Live) {
    useApp.getState().select({ kind: 'flight', hex: a.hex })
    useApp.setState({ flight: a })
    const p = reckonNow(a)
    this.flyTo(p.lon, p.lat, Math.max(this.map.getZoom(), 7), true)
  }

  showAirport(p: Airport) {
    useApp.getState().select({ kind: 'airport', icao: p.icao })
    useApp.setState({ airport: p })
    this.flyTo(p.lon, p.lat, Math.max(this.map.getZoom(), p.size === 0 ? 9 : 10), true)
  }

  /**
   * An airline from search: show only its flights, drop the selection and bring the map to where
   * most of them are (the busiest 15° square and whatever of the fleet is within ~2,000 km of it).
   */
  async showAirline(code: string) {
    const app = useApp.getState()
    app.select(null)
    app.setFilter({ airlines: [code] })
    await this.frameAirlines([code])
  }

  /** bring the map to where most of these airlines' flights are (an airline picked in the filters) */
  async frameAirlines(codes: string[]) {
    // the queries can take a while (the world may load first): only the latest request moves the map
    const mine = ++this.framing
    const lists = await Promise.all(codes.map((code) => this.feed.query({ airline: code })))
    if (mine !== this.framing) return
    const list = lists.flat().filter((a) => !a.onGround || a.speedKt)
    if (!list.length) return
    const cells = new Map<string, Live[]>()
    for (const a of list) {
      const k = `${Math.floor(a.lon / 15)},${Math.floor(a.lat / 15)}`
      cells.set(k, [...(cells.get(k) ?? []), a])
    }
    const core = [...cells.values()].sort((x, y) => y.length - x.length)[0]
    const c = { lon: core.reduce((s, a) => s + a.lon, 0) / core.length, lat: core.reduce((s, a) => s + a.lat, 0) / core.length }
    const near = list.filter((a) => Math.hypot((a.lon - c.lon) * Math.cos((c.lat * Math.PI) / 180), a.lat - c.lat) < 18)
    const lons = near.map((a) => a.lon)
    const lats = near.map((a) => a.lat)
    const bounds: [[number, number], [number, number]] = [
      [Math.min(...lons), Math.min(...lats)],
      [Math.max(...lons), Math.max(...lats)],
    ]
    const padding = { top: 120, bottom: 90, left: 60, right: 60 }
    const cam = this.map.cameraForBounds(bounds, { padding, maxZoom: 7 })
    if (!cam?.center) return
    const ll = cam.center as { lng: number; lat: number }
    this.flyTo(ll.lng, ll.lat, cam.zoom)
  }

  home() {
    const r = homeRegion()
    this.flyTo(r.lon, r.lat, r.zoom)
  }

  zoomBy(d: number) {
    this.map.easeTo({ zoom: this.map.getZoom() + d, duration: motion() ? 360 : 0, easing: cameraOut })
  }

  /** an airport by ICAO code, once the reference file is in (the airport page may open first) */
  async airport(icao: string): Promise<Airport | null> {
    return (await this.airportsReady).byIcao(icao)
  }

  /** every airport in the reference file, the most important first */
  async allAirports() {
    return (await this.airportsReady).all()
  }

  /** the large airport nearest a point, once the reference file is in */
  async nearestLarge(lat: number, lon: number) {
    return (await this.airportsReady).nearestLarge(lat, lon)
  }

  searchAirports(q: string) {
    return this.airports?.search(q) ?? []
  }
}

/* one map for the life of the page: it is never taken down, so it has no teardown */
let current: MapEngine | null = null

/** the one map of the app; created by the map view, used by the controls */
export const engine = () => current

export function mountEngine(container: HTMLElement, camera: Camera | null) {
  current ??= new MapEngine(container, camera)
  return current
}

/** a flight from a list: on the map if Stratum has it, else the map flies to where it was */
export async function openFlightOnMap(hex: string, lat: number, lon: number) {
  const e = current
  useApp.getState().setPage('map')
  if (!e) return
  const find = async () => (await e.feed.search(hex)).find((a) => a.hex === hex)
  const found = await find()
  if (found) return e.showFlight(found)
  // not in the picture yet: fly there; the area loads as the map arrives, and with it, often, the aircraft
  e.flyTo(lon, lat, 7, true)
  // an earlier selection may still be open: keep looking until the reader picks something else
  const before = useApp.getState().selection
  for (let i = 0; i < 5; i++) {
    await new Promise((r) => setTimeout(r, 2000))
    const s = useApp.getState()
    if (s.page !== 'map' || s.selection !== before) return
    const later = await find()
    if (later) return e.showFlight(later)
  }
}
