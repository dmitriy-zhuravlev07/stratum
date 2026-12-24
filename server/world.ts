/*
 * Where the world layer looks when it has to be put together from circles of 500 km (app.ts): Europe
 * and North America covered whole, elsewhere wherever the volunteer receivers hear aircraft. Every
 * circle costs a request each time the layer is refreshed, so there are no more than it takes: these
 * hold 98.5% of the aircraft in the recorded snapshot. Mid-ocean there is nobody to hear anything.
 */

/** centres of circles that leave no gaps over a box: a honeycomb, for a radius of 4.45° of latitude */
function honeycomb(south: number, north: number, west: number, east: number) {
  const R = 4.45
  const out: [number, number][] = []
  for (let row = 0, lat = south + R / 2; lat - R / 2 < north; row++, lat += R * 1.5) {
    // as wide apart as the edge nearer the pole allows: a degree of longitude is shortest there
    const step = (R * Math.sqrt(3)) / Math.cos((lat * Math.PI) / 180)
    for (let lon = west + (row % 2 ? 0 : step / 2); lon - step / 2 < east; lon += step) out.push([lat, lon])
  }
  return out
}

type Centre = readonly [number, number]

const BUSY: readonly Centre[] = [
  ...honeycomb(36, 60, -10, 30), // Europe
  ...honeycomb(26, 49, -123, -70), // the United States and southern Canada
  [39, 35], [25.2, 55.3], [24.7, 46.7], [28.6, 77.1], [19.1, 72.9], // Turkey, the Gulf, India
  [13.7, 100.7], [1.4, 104], [22.3, 114], [31.2, 121.5], [37.5, 127], [35.6, 138], // East Asia
  [-33.9, 151.2], [-37.7, 144.8], [-23.4, -46.5], [19.4, -99.1], [-26.1, 28.2], // the south, Mexico
]

// quieter skies, refreshed less often; chosen by what each adds to the ones before it
const QUIET: readonly Centre[] = [
  [14, 79], [30, -13], [25, 121], [35, 111], [24, 84], [32, 34], [64, 19], [41, 29], [22, -78], [38, 113],
  [-33, -58], [14, 121], [-16, -44], [36, -11], [-10, -78], [64, -20], [-27, -51], [-31, 117], [31, 130], [41, 43],
  [11, 79], [38, -28], [17, -25], [58, -145], [25, -105], [21, 106], [-6, 107], [20, 85], [19, -83], [39, -81],
  [6, -76], [-8, -40], [24, 60], [19, 99], [19, -67], [53, -111], [32, -81], [48, 17], [-34, 19], [29, 48],
]

export const WORLD_CIRCLES: readonly Centre[] = [...BUSY, ...QUIET]
export const isQuiet = (i: number) => i >= BUSY.length
