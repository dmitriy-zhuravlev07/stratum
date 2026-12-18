import type { StyleSpecification, ExpressionSpecification } from 'maplibre-gl'

// Stratum's own map style on OpenFreeMap vector tiles (OpenMapTiles schema, no key).
// Quiet graphite land, darker sea, hairline borders; aviation features (runways, airports)
// are the only ones allowed a little more contrast. Colours mirror src/styles/tokens.css.

const C = {
  sea: '#101113',
  land: '#222326',
  ice: '#2a2b2e',
  border: 'rgba(255,255,255,0.3)',
  borderSoft: 'rgba(255,255,255,0.12)',
  road: 'rgba(255,255,255,0.08)',
  runway: 'rgba(255,255,255,0.26)',
  label: 'rgba(236,237,235,0.86)',
  labelQuiet: 'rgba(236,237,235,0.64)',
  halo: 'rgba(16,17,19,0.95)',
}

const FONT = ['Noto Sans Regular']
const FONT_BOLD = ['Noto Sans Bold']
const z = (stops: [number, number][]): ExpressionSpecification => ['interpolate', ['linear'], ['zoom'], ...stops.flat()]

export const mapStyle: StyleSpecification = {
  version: 8,
  name: 'Stratum',
  projection: { type: 'globe' },
  // a faint grey haze around the globe, gone once you are close
  sky: {
    'sky-color': C.sea,
    'horizon-color': '#1c1d20',
    'fog-color': C.sea,
    'atmosphere-blend': z([
      [0, 0.8],
      [4, 0.5],
      [6, 0],
    ]),
  },
  // the atmosphere is lit by this light: from the viewer it stays an even haze at the edge instead of
  // a bright side and a dark side (the crisp edge itself is drawn by globeRim in context.ts)
  light: { anchor: 'viewport', position: [1.5, 0, 0] },
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: {
    omt: { type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: '© OpenStreetMap contributors · OpenFreeMap' },
  },
  layers: [
    { id: 'land', type: 'background', paint: { 'background-color': C.land } },
    { id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water', paint: { 'fill-color': C.sea, 'fill-antialias': false } },
    {
      id: 'ice',
      type: 'fill',
      source: 'omt',
      'source-layer': 'landcover',
      filter: ['==', ['get', 'class'], 'ice'],
      paint: { 'fill-color': C.ice },
    },
    {
      id: 'roads',
      type: 'line',
      source: 'omt',
      'source-layer': 'transportation',
      minzoom: 7,
      filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary']]],
      paint: { 'line-color': C.road, 'line-width': z([[7, 0.5], [12, 1.5]]) },
    },
    {
      id: 'borders-state',
      type: 'line',
      source: 'omt',
      'source-layer': 'boundary',
      minzoom: 4,
      filter: ['all', ['==', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]],
      paint: { 'line-color': C.borderSoft, 'line-width': 0.6, 'line-dasharray': [2, 2] },
    },
    {
      id: 'borders-country',
      type: 'line',
      source: 'omt',
      'source-layer': 'boundary',
      filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1], ['!=', ['get', 'disputed'], 1]],
      paint: { 'line-color': C.border, 'line-width': z([[2, 0.5], [8, 1]]) },
    },
    {
      id: 'runways',
      type: 'line',
      source: 'omt',
      'source-layer': 'aeroway',
      minzoom: 9,
      filter: ['==', ['get', 'class'], 'runway'],
      paint: { 'line-color': C.runway, 'line-width': z([[9, 1], [14, 18]]) },
    },
    {
      id: 'country-names',
      type: 'symbol',
      source: 'omt',
      'source-layer': 'place',
      maxzoom: 7,
      filter: ['==', ['get', 'class'], 'country'],
      layout: {
        'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
        'text-font': FONT,
        'text-size': z([[2, 11], [6, 14]]),
        'text-transform': 'uppercase',
        'text-letter-spacing': 0.12,
        'text-max-width': 8,
      },
      paint: { 'text-color': C.labelQuiet, 'text-halo-color': C.halo, 'text-halo-width': 1.4, 'text-halo-blur': 0.4 },
    },
    {
      id: 'city-names',
      type: 'symbol',
      source: 'omt',
      'source-layer': 'place',
      minzoom: 5,
      filter: ['==', ['get', 'class'], 'city'],
      layout: {
        'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
        'text-font': FONT,
        'text-size': z([[5, 12], [10, 15]]),
      },
      paint: { 'text-color': C.label, 'text-halo-color': C.halo, 'text-halo-width': 1.4, 'text-halo-blur': 0.4 },
    },
    {
      id: 'airport-codes',
      type: 'symbol',
      source: 'omt',
      'source-layer': 'aerodrome_label',
      minzoom: 7,
      filter: ['all', ['has', 'iata'], ['in', ['get', 'class'], ['literal', ['international', 'public']]]],
      layout: {
        'text-field': ['get', 'iata'],
        'text-font': FONT_BOLD,
        'text-size': 12,
        'text-letter-spacing': 0.06,
      },
      paint: { 'text-color': C.label, 'text-halo-color': C.halo, 'text-halo-width': 1.4, 'text-halo-blur': 0.4 },
    },
  ],
}
