// Aircraft silhouettes, seen from above, nose up, in a 24 × 24 box.
// One set feeds both the SVG marks in the UI and the texture atlas of the map layer.

export type Silhouette = 'jet' | 'heavy' | 'light' | 'rotor' | 'glider'

export const SILHOUETTES: Record<Silhouette, { label: string; path: string; size: number }> = {
  // narrow-body airliners and business jets: swept wing, engines under it
  jet: {
    label: 'Jet',
    size: 1,
    path: 'M12 1.6c.75 0 1.25.9 1.25 2v5.5l8.25 4.65v2.05l-8.25-2.45v4.55l2.4 1.8v1.4L12 20.1l-3.65 1v-1.4l2.4-1.8v-4.55L2.5 15.8v-2.05l8.25-4.65V3.6c0-1.1.5-2 1.25-2z',
  },
  // wide-body: longer, wider, with engine pods ahead of the wing
  heavy: {
    label: 'Heavy',
    size: 1.25,
    path:
      'M12 .8c.9 0 1.45 1 1.45 2.3v5.6l9.3 5.25v2.3l-9.3-2.55v4.7l2.75 2v1.5L12 21.15l-4.2.75v-1.5l2.75-2v-4.7L1.25 16.25v-2.3l9.3-5.25V3.1C10.55 1.8 11.1.8 12 .8z' +
      'M6.1 10.2h1.7v3H6.1zM16.2 10.2h1.7v3h-1.7z',
  },
  // light aircraft: straight high wing, slim body
  light: {
    label: 'Light',
    size: 0.8,
    path: 'M11.2 3.6c0-.9.36-1.6.8-1.6s.8.7.8 1.6V7.2h8.3c.5 0 .9.4.9.9v1.1c0 .45-.36.8-.8.8h-8.4v6.3l2.9 1v1.5H8.3v-1.5l2.9-1V10H2.8a.8.8 0 0 1-.8-.8V8.1c0-.5.4-.9.9-.9h8.3z',
  },
  // helicopters: body, tail boom, two crossing blades
  rotor: {
    label: 'Rotorcraft',
    size: 0.9,
    path:
      'M12 5.6a2.9 2.9 0 0 1 2.9 2.9v2.6a2.9 2.9 0 0 1-2.1 2.8v5.6h2v1.3H9.2v-1.3h2v-5.6a2.9 2.9 0 0 1-2.1-2.8V8.5A2.9 2.9 0 0 1 12 5.6z' +
      'M4.4 2.3l.75-.75 14.4 14.4-.75.75zM18.85 1.55l.75.75-14.4 14.4-.75-.75z',
  },
  // gliders: very long thin wing
  glider: {
    label: 'Glider',
    size: 0.9,
    path: 'M11.45 4c0-1 .25-1.8.55-1.8s.55.8.55 1.8v4.3l10.45.9v1.2l-10.45.6v8.2l2.6.5v1.1H8.85v-1.1l2.6-.5v-8.2L1 10.4V9.2l10.45-.9z',
  },
}

export const SILHOUETTE_ORDER: Silhouette[] = ['jet', 'heavy', 'light', 'rotor', 'glider']

// ADS-B emitter category (OpenSky's numeric form) → silhouette.
// 0–1 unknown, 2 light, 3 small, 4 large, 5 high vortex, 6 heavy, 7 high performance, 8 rotorcraft,
// 9 glider, 10 lighter than air, 11 parachutist, 12 ultralight, 14 UAV, 15 space, 16–20 surface, 17+ obstacles.
export function silhouetteFor(category: number): Silhouette {
  switch (category) {
    case 2:
    case 12:
    case 14:
      return 'light'
    case 6:
      return 'heavy'
    case 8:
      return 'rotor'
    case 9:
      return 'glider'
    default:
      return 'jet'
  }
}
