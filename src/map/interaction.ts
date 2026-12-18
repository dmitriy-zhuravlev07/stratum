import type { Map as MlMap, MapMouseEvent } from 'maplibre-gl'
import type { Feed } from '../data/feed'
import type { Live } from '../data/protocol'

/*
 * Hover and click on aircraft. The worker knows where every aircraft is drawn, so the map only
 * asks it "what is near this point?" at most once a frame. Click selects, Esc or a click on empty
 * map clears.
 */

const TOLERANCE_PX = 12

/** metres per CSS pixel at a latitude (MapLibre uses 512 px tiles) */
const metresPerPx = (lat: number, zoom: number) => (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** zoom)

export interface InteractionHandlers {
  hover: (a: Live | null) => void
  select: (a: Live | null) => void
}

/** other things on the map that answer to the pointer when no aircraft is under it (airports) */
export interface Hoverable<T> {
  at(point: { x: number; y: number }): T | null
  hover(t: T | null): void
  /** a click on the map that found no aircraft: the place under it, or null for empty map */
  click?(t: T | null): void
}

/**
 * `appOwnsSelection`: the app keeps the selection in its own state and tells the feed and this
 * module about it (`follow`), and handles Esc itself (only on the map page). Without it, as on
 * the prototype page, this module does both.
 */
export function aircraftInteraction<P>(
  map: MlMap,
  feed: Feed,
  on: InteractionHandlers,
  places?: () => Hoverable<P> | null,
  { appOwnsSelection = false } = {},
) {
  const canvas = map.getCanvasContainer()
  let pending: MapMouseEvent | null = null
  let frame = 0
  let hovered: Live | null = null
  let selected: string | null = null
  // bumped when the pointer leaves the map: a pick still on its way then has nothing to show
  let round = 0

  const pickAt = (e: MapMouseEvent) => {
    const { lng, lat } = e.lngLat
    const nm = (TOLERANCE_PX * metresPerPx(lat, map.getZoom())) / 1852
    return feed.pick(((lng + 540) % 360) - 180, lat, nm)
  }

  const onMove = (e: MapMouseEvent) => {
    pending = e
    if (frame) return
    frame = requestAnimationFrame(async () => {
      frame = 0
      const ev = pending
      pending = null
      if (!ev) return
      const mine = round
      const a = await pickAt(ev)
      if (mine !== round) return
      // aircraft first: they are drawn on top; otherwise maybe an airport
      const p = places?.()
      const place = a || !p ? null : p.at(ev.point)
      p?.hover(place)
      canvas.style.cursor = a || place ? 'pointer' : ''
      if ((a?.hex ?? null) !== (hovered?.hex ?? null)) {
        hovered = a
        on.hover(a)
      }
    })
  }

  const setSelected = (a: Live | null) => {
    selected = a?.hex ?? null
    if (!appOwnsSelection) feed.select(selected)
    on.select(a)
  }

  const onClick = async (e: MapMouseEvent) => {
    const a = await pickAt(e)
    if (a) return setSelected(a.hex === selected ? null : a)
    if (selected) setSelected(null)
    const p = places?.()
    p?.click?.(p.at(e.point))
  }

  const onLeave = () => {
    round++
    pending = null
    cancelAnimationFrame(frame)
    frame = 0
    places?.()?.hover(null)
    if (hovered) {
      hovered = null
      canvas.style.cursor = ''
      on.hover(null)
    }
  }

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && selected) setSelected(null)
  }

  map.on('mousemove', onMove)
  map.on('click', onClick)
  map.on('mouseout', onLeave)
  // a drag is not a hover
  map.on('dragstart', onLeave)
  if (!appOwnsSelection) window.addEventListener('keydown', onKey)

  return {
    select: setSelected,
    /** follow a selection made elsewhere (search, the address, a close button) without calling back */
    follow(hex: string | null) {
      selected = hex
    },
    /** let go of the hovered aircraft (it is no longer drawn) */
    leave: onLeave,
    get hovered() {
      return hovered
    },
    get selected() {
      return selected
    },
  }
}

// formatting lives with the units setting; re-exported for the prototype page
export { altitude, nameOf, speed } from '../data/format'
