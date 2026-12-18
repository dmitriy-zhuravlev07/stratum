import { LngLat, type Map as MlMap, type TransformConstrainFunction } from 'maplibre-gl'

/* Flat map limits. Mercator blows up the poles (Antarctica ends up bigger than every other
   continent together) and nobody flies there, so the view stops at 80° N and 60° S. It can't be
   zoomed out past the point where one world fills the screen's width, so continents never show
   twice side by side. Panning east–west still wraps around. */
const FLAT_NORTH = 80
const FLAT_SOUTH = -60
const TILE = 512
const mercY = (lat: number) => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2
const latOf = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI

export const flatConstrain =
  (el: HTMLElement): TransformConstrainFunction =>
  (center, zoom) => {
    const w = el.clientWidth
    const h = el.clientHeight
    const top = mercY(FLAT_NORTH)
    const bottom = mercY(FLAT_SOUTH)
    const minZoom = Math.max(Math.log2(w / TILE), Math.log2(h / (TILE * (bottom - top))))
    const z = Math.max(zoom, minZoom)
    const half = h / (2 * TILE * 2 ** z) // half the screen height, in world units
    const y = Math.min(Math.max(mercY(center.lat), top + half), bottom - half)
    return { center: new LngLat(center.lng, latOf(y)), zoom: z }
  }

/* Globe limit: zoomed out, the globe stays at least ~55 % of the screen's shorter side across,
   so it never shrinks to a coin in the middle of an empty screen. Its radius is about
   73 px × 2^zoom (measured: MapLibre's globe is a little smaller than the flat world's
   512 px × 2^zoom / 2π, from perspective). */
const GLOBE_R0 = 73
const GLOBE_MIN_SHARE = 0.55
export const globeMinZoom = (el: HTMLElement) =>
  Math.log2((GLOBE_MIN_SHARE * Math.min(el.clientWidth, el.clientHeight)) / 2 / GLOBE_R0)

export type Projection = 'globe' | 'mercator'

/** globe or flat map; the globe still flattens by itself when you zoom in close */
export function setProjection(map: MlMap, view: Projection) {
  map.setProjection({ type: view })
  map.setTransformConstrain(view === 'mercator' ? flatConstrain(map.getContainer()) : null)
  fitMinZoom(map, view)
  map.jumpTo({ center: map.getCenter(), zoom: map.getZoom() }) // apply the limits right away
}

/** the globe's floor depends on the screen: set it again when the window changes size */
export function fitMinZoom(map: MlMap, view: Projection) {
  map.setMinZoom(view === 'globe' ? Math.max(0, globeMinZoom(map.getContainer())) : null)
}
