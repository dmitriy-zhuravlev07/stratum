/* Distances and directions on the globe, shared by the map, the worker and the pages. */

const rad = Math.PI / 180

/** the Earth's mean radius, in nautical miles */
export const R_NM = 3440.065

interface Point {
  lat: number
  lon: number
}

/** great-circle distance in nautical miles (haversine) */
export function nmBetween(lat1: number, lon1: number, lat2: number, lon2: number) {
  const h = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2
  return 2 * R_NM * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** the same, between two points */
export const nmApart = (a: Point, b: Point) => nmBetween(a.lat, a.lon, b.lat, b.lon)

/** initial bearing from one point to another, degrees from north, 0–360 */
export function bearing(from: Point, to: Point) {
  const f1 = from.lat * rad
  const f2 = to.lat * rad
  const dl = (to.lon - from.lon) * rad
  const y = Math.sin(dl) * Math.cos(f2)
  const x = Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl)
  return (Math.atan2(y, x) / rad + 360) % 360
}

/** faster than this over the ground, with some slack for timing, is a bad fix and not a flight */
export const JUMP_KT = 900
export const JUMP_SLACK_NM = 15
