<div align="center">

# Stratum: Live Civil Aviation Monitor

**A live map of the world's air traffic, built on open data:** about ten thousand aircraft on a 3D globe or a flat map, flight cards with routes and photos, estimated airport boards, weather, statistics and alerts. Built as a front-end portfolio piece.

**[Live demo: stratum.dzlabs.workers.dev](https://stratum.dzlabs.workers.dev)**

![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-8-646CFF?style=flat-square&logo=vite&logoColor=white)
![MapLibre GL](https://img.shields.io/badge/MapLibre%20GL-6-396CB2?style=flat-square&logo=maplibre&logoColor=white)
![WebGL 2](https://img.shields.io/badge/WebGL-2-990000?style=flat-square&logo=webgl&logoColor=white)
![Zustand](https://img.shields.io/badge/Zustand-5-443E38?style=flat-square)
![GSAP](https://img.shields.io/badge/GSAP-3-0AE448?style=flat-square&logo=greensock&logoColor=black)
![Hono](https://img.shields.io/badge/Hono-5-E36002?style=flat-square&logo=hono&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-22.18+-5FA04E?style=flat-square&logo=nodedotjs&logoColor=white)
[![Code: All rights reserved](https://img.shields.io/badge/code-All%20rights%20reserved-ddf5e8?style=flat-square)](LICENSE)

![The live map over Europe: thousands of aircraft as silhouettes on a dark basemap](docs/screenshots/overview.webp)

</div>

## About

Stratum shows civil aviation as it is right now, using only open sources. It runs locally with no accounts, no API keys and no payment. Positions come from community ADS-B networks (adsb.fi, adsb.lol, FlyItalyADSB) and the OpenSky Network. The live demo uses FlyItalyADSB alone, with a free key, because the others limit or refuse the shared addresses of its host. Routes, aircraft details and photos are added on demand, and airport weather comes from aviationweather.gov. A small proxy sits in front of those services. It keeps the app within each source's free limits and gives everyone who looks at the same area one shared answer.

The goal was a monitor that behaves like a real product. It does more than draw dots: it estimates who is arriving and departing at an airport without a schedule, picks out squawks 7700, 7600 and 7500 as they appear, follows a selected aircraft along its route, and keeps working when a source fails. The whole state of the interface sits in the address bar: the page, the selected flight, the camera, the filters and the layers. Any view can be shared as a link.

The visual direction is a calm instrument rather than a radar screen: a dark graphite basemap, light silhouettes, and a single violet-to-lime accent for what is selected or live. Red is kept for emergencies only.

> This is a portfolio project, not a flight-safety tool. The data is crowd-sourced and can be late, incomplete or wrong. Airport boards are estimates made from positions, not official schedules.

## Highlights

- **The whole world at once.** Around ten thousand aircraft are drawn as silhouettes by category (airliners, heavies, light aircraft, helicopters, gliders) in a single WebGL draw call, on a globe or a flat map. Between updates every aircraft keeps moving along its track by dead reckoning, and corrections glide in over two seconds instead of jumping.
- **Flight card.** Callsign and airline, the route with progress and time to go, altitude, speed, heading, vertical rate and squawk. It also shows model, registration, owner and country of registration, a photo credited to its photographer, the track flown so far, and a follow mode that keeps the camera on the aircraft.
- **Airports.** A directory of every airport with a code passengers know, and a page for each one. The page has an estimated arrivals and departures board built from live positions, the runways in use worked out from the wind, and current METAR weather with the TAF forecast.
- **Airlines and aircraft.** An airline page shows its aircraft in the air right now: their share of all traffic, the types flying, the airports they connect and every flight with its route. An aircraft page, opened by registration or Mode S address, describes the airframe and where it is now.
- **Flights table.** Every aircraft in the data, sortable and searchable by callsign, registration, ICAO hex or type. The same filters apply here and on the map.
- **Filters.** Altitude range, aircraft category, airline, type, in the air or on the ground, and emergencies only. All of them live in the URL.
- **Insights.** Traffic by local time of day, the busiest skies right now and their trend, altitude and speed distributions, and the number of airlines and countries of registration in the air.
- **Alerts.** Emergency squawks as they happen, with a session log and optional notices. The page also shows current altitude and speed records, and the rare and very large types in the air: A380, 747, An-124, Dreamlifter, Beluga.
- **Map layers.** Airports by size, callsign labels, the day and night terminator, and a live precipitation radar.
- **Search everywhere.** One search box (`Ctrl K` or `/`) finds flights, airports and airlines, using code, name or city.
- **Settings.** Aviation, metric or imperial units, reduced motion, and the alert badge and notices. Settings are saved in the browser.
- **Every screen size.** A desktop layout, and a phone layout where the flight card becomes a bottom sheet that folds away while you follow an aircraft.

## Screenshots

| | |
|---|---|
| ![A selected Lufthansa flight from Porto to Frankfurt with its route on the map and the flight card](docs/screenshots/flight.webp) | ![London Heathrow: arrivals board estimated from live positions](docs/screenshots/airport.webp) |
| **Flight card**: route, progress, photo and live data | **Airport**: estimated board, runways in use and wind |
| ![Insights: aircraft in the air by local time of day and the busiest skies](docs/screenshots/insights.webp) | ![Alerts: emergency squawks, records and rare aircraft](docs/screenshots/alerts.webp) |
| **Insights**: worldwide traffic at a glance | **Alerts**: emergencies, records and rare types |

<p align="center">
  <img src="docs/screenshots/flights.webp" alt="Flights: a sortable table of every aircraft in the data" width="74%" />
  &nbsp;
  <img src="docs/screenshots/phone.webp" alt="The phone layout: the flight card as a bottom sheet over the map" width="22%" />
</p>

## Tech stack

| Area | Choice | Why |
|---|---|---|
| UI | [React 19](https://react.dev) + [TypeScript](https://www.typescriptlang.org) (strict) | Many pages and panels driven by one shared state, with one data model typed from the proxy to the GPU |
| Build | [Vite 8](https://vite.dev) | Fast dev server that also hosts the proxy; MapLibre is split into its own long-cached chunk |
| Map | [MapLibre GL JS 6](https://maplibre.org) | Vector basemap with globe and Mercator projections |
| Aircraft layer | Custom WebGL 2 layer (instancing, GLSL) | Ten thousand moving aircraft in one draw call, with motion computed on the GPU |
| Data pipeline | Web Worker + a compact column format (`shared/feed.ts`) | Fetching, merging, filtering and packing GPU buffers all happen off the main thread |
| State | [Zustand 5](https://zustand.docs.pmnd.rs) | Small store with selectors, kept in sync with the URL |
| Animation | [GSAP 3](https://gsap.com) + `@gsap/react` | Page entrances, panels, number tweens; camera curves are tuned separately |
| Proxy | [Hono 5](https://hono.dev) on [Node.js](https://nodejs.org) | One small app, mounted inside Vite in development and run standalone in production |
| Styling | Plain CSS + design tokens | One palette, type scale and spacing in `src/styles/tokens.css` |
| Fonts | [Manrope](https://fonts.google.com/specimen/Manrope) via Fontsource | Self-hosted variable font, with no third-party font requests |

## Architecture

```text
 FlyItaly ─┐
 adsb.fi ──┤
 adsb.lol ─┤                     ┌───────────── browser ──────────────┐
 OpenSky ──┼──►  proxy (Hono)  ──┼──►  feed worker  ──►  WebGL layer  │
 NOAA AWC ─┘   cache · limits ·  │    merge · filter     (MapLibre)    │
               fallbacks · 429   │    trails · pack         ▲          │
                                 │         │                │          │
                                 │         └──► React UI ◄──┘          │
                                 │      (Zustand store ⇄ URL)          │
                                 └─────────────────────────────────────┘
 adsbdb, Planespotters, RainViewer, OpenFreeMap: called by the browser directly
```

- **The proxy shares one answer among everyone.** `/api/area` serves what is around the camera, trying FlyItalyADSB if it has a key, then adsb.fi, adsb.lol and OpenSky. A picture of an area is cached for 4 seconds (8 with FlyItalyADSB), so a hundred visitors over Europe cost one upstream request. Each source has its own pace, daily quota and backoff. If all sources fail, the proxy serves its last good answer when available. If neither traffic layer has positions, the client shows the bundled adsb.lol recording with a **Recorded snapshot** notice and keeps trying the live feeds. The proxy also limits each visitor's requests per minute.
- **Two layers of traffic.** The world layer (`/api/global`, from OpenSky) is refreshed every 90 seconds with an OpenSky account, every 10 minutes without. Where OpenSky is off or down, the proxy puts the world together from FlyItalyADSB instead (see below). The area under the camera refreshes every 5 seconds from the faster networks. The worker merges both by ICAO address, keeps the freshest fix, and drops impossible readings: values beyond 60,000 ft or 750 kt, and jumps no aircraft could fly.
- **A whole world out of 500 km circles.** FlyItalyADSB's free plan answers for circles of up to 500 km, 30 requests a minute. The proxy covers the busy parts of the world with 100 of them and refreshes each every 8 to 12 minutes, nearest to the viewer first, so the picture appears at once and is complete in about 7 minutes. The minute is split: the area under the camera and the world layer each have a share the other cannot take, and when several places are watched at once each refreshes a little less often instead of freezing.
- **The main thread does almost nothing per frame.** The worker packs positions, tracks, speeds and fix times into typed arrays and transfers them. The vertex shader moves every aircraft from its last fix in time, so between updates JavaScript only sets a clock uniform. Silhouettes come from one texture atlas, and dense areas are thinned on a screen-space grid by zoom level.
- **The URL is the state.** Page, selection, camera, filters and layers are read from the address on load and written back as they change, so links, the back button and reloads all restore the exact view.
- **Graceful failure.** If WebGL 2 is missing, the app explains why and the data pages keep working. An error boundary around every page shows a calm "Something went wrong" with a way back instead of a blank screen. Reference files retry in the background, and a broken link lands on a 404 page that guesses what you meant, for example `/lhr` → London Heathrow.

## Getting started

**Requirements:** Node.js `22.18+`. The proxy runs TypeScript directly through Node's type stripping, and Vite 8 needs a current Node.

```bash
git clone https://github.com/dmitriy-zhuravlev07/stratum.git
cd stratum
npm ci
npm run dev        # http://localhost:5190 (the proxy runs inside the dev server)
```

No keys are needed. Two free ones add to what the proxy can use (see [`.env.example`](.env.example)):

- **FlyItalyADSB**: get a key at [flyitalyadsb.com](https://flyitalyadsb.com/data/api/) and set `FLYITALYADSB_API_KEY`. The proxy then asks it first for the area under the camera and for the rare types. Its limits go by the key rather than the address, so it also works from hosts with shared addresses.
- **OpenSky**: create an API client at [opensky-network.org](https://opensky-network.org) and set `OPENSKY_CLIENT_ID` and `OPENSKY_CLIENT_SECRET` to raise its allowance.

| Script | What it does |
|---|---|
| `npm run dev` | Start the dev server with hot reload, with the proxy at `/api` |
| `npm run build` | Type-check, then build the static site into `dist/` |
| `npm run preview` | Serve the production build locally, with the proxy |
| `npm run typecheck` | Type-check without building |
| `npm run server` | Run the proxy on its own (reads `.env` if present) |
| `npm run refdata` | Rebuild `public/data/airports.json`, `runways.json` and `airlines.json` from OurAirports and OpenFlights |
| `npm run snapshot` | Refresh the bundled snapshot from the adsb.lol API using a selection of common civil aircraft types |
| `npm run brand` | Render the icons and the link-preview picture with headless Chrome (needs the dev server running, Python and Pillow) |

### Environment variables

All of them are optional. See [`.env.example`](.env.example).

| Variable | Used by | Purpose |
|---|---|---|
| `PORT` | proxy | Port of the standalone proxy (default `8787`) |
| `ALLOWED_ORIGIN` | proxy | The site allowed to call the proxy (CORS); any origin by default |
| `FLYITALYADSB_API_KEY` | proxy | A free [FlyItalyADSB](https://flyitalyadsb.com/data/api/) key: asked first when set, and needed on hosts with shared addresses |
| `KEYLESS_SOURCES` | proxy | `0` leaves out adsb.fi, adsb.lol and OpenSky, which limit or refuse some hosts by address |
| `OPENSKY_CLIENT_ID`, `OPENSKY_CLIENT_SECRET` | proxy | A free OpenSky account: ten times the allowance, and the world layer every 90 s instead of every 10 min |
| `RATE_LIMIT_PER_MIN` | proxy | Requests per visitor per minute before `429` (default `120`) |
| `TRUST_PROXY` | proxy | `1` behind a reverse proxy, to read the visitor's address from `X-Forwarded-For` |
| `VITE_API_BASE` | build | The proxy's address when it is hosted apart from the site |
| `SITE_URL` | build | The site's public address, used for absolute `og:image`, `canonical` and `sitemap.xml`; by default `homepage` in `package.json` |

### Keyboard shortcuts

| Key | Action |
|---|---|
| `Ctrl K` / `/` | Search flights, airports and airlines |
| `?` | Settings and the list of keys |
| `G` | Globe ↔ flat map |
| `F` | Follow the selected aircraft |
| `Esc` | Close the card or search |

### Deployment

Stratum has two parts.

1. **The site** is a static folder. Build it with `SITE_URL=https://your.site VITE_API_BASE=https://your.api npm run build` and serve `dist/` from any static host. It is a single-page app, so configure the host to answer unknown paths with `index.html` (the app shows its own 404 page).
2. **The proxy** is a small Node server: `npm run server` (or `node server/node.ts`) on any host that runs Node 22.18+. Set `ALLOWED_ORIGIN` to the site's address. Behind a platform's load balancer, also set `TRUST_PROXY=1` so the per-visitor limit sees real addresses.

If the site and the proxy share an origin (the proxy behind `/api`), leave `VITE_API_BASE` empty.

**Cloudflare Workers** hosts both parts on one address: [`wrangler.jsonc`](wrangler.jsonc) serves `dist/` and runs the proxy at `/api` in a single Durable Object. The build command is `npm run build`, the deploy command `npx wrangler deploy`. The [live demo](https://stratum.dzlabs.workers.dev) runs this way. For another address, change `homepage` in `package.json` and `ALLOWED_ORIGIN` in `wrangler.jsonc`.

Live data there needs `FLYITALYADSB_API_KEY`, added in the Worker's settings under **Runtime variables and secrets** as a secret: a plain variable is lost at the next deploy. The other networks limit or refuse Cloudflare's shared addresses, so `KEYLESS_SOURCES=0` turns them off, and with them OpenSky's recorded tracks: a flight's track starts when you open the map. The proxy stays within the free plan's 300,000 requests a month; if a day's share runs out, updates stop until 00:00 UTC.

OpenSky requires a written license for operational use of its REST API. [OpenSky data terms](https://opensky-network.org/about/terms-of-use)

## Project structure

```text
stratum/
├── index.html              # app shell, meta and Open Graph tags
├── wrangler.jsonc          # Cloudflare Workers: static site and proxy
├── vite.config.ts          # mounts the proxy in dev/preview, SITE_URL extras, chunk split
├── public/
│   ├── data/               # airports, runways, airlines and recorded traffic (generated)
│   ├── flags/              # country flags (country-flag-icons)
│   └── icons/, og.png      # app icons and the link-preview picture
├── docs/screenshots/       # images for this README
├── shared/feed.ts          # the aircraft model and compact column format, shared by proxy and app
├── server/
│   ├── app.ts              # Hono routes: /api/area, global, metar, taf, track, notable, status
│   ├── sources.ts          # FlyItalyADSB, adsb.fi, adsb.lol, OpenSky (with optional OAuth), aviationweather.gov
│   ├── world.ts            # the circles the world layer is put together from
│   ├── limits.ts           # cache, pacing gate, per-minute and daily quotas, backoff, per-visitor limit
│   ├── node.ts             # standalone entry
│   └── worker.ts           # Cloudflare Workers entry
├── scripts/                # refdata, snapshot and brand generators
└── src/
    ├── main.tsx            # entry: fonts, styles, top-level error boundary
    ├── app/
    │   ├── App.tsx         # layout, routing by page, keyboard shortcuts
    │   ├── engine.ts       # the map engine: camera, selection, follow mode, URL sync
    │   ├── store.ts        # Zustand store: page, selection, filters, layers, settings
    │   ├── url.ts          # the address bar ⇄ state
    │   ├── Panel.tsx       # flight and airport cards
    │   ├── Search.tsx, Filters.tsx, Header.tsx, MapChrome.tsx, Notices.tsx
    │   ├── pages/          # Flights, Airports, Airport, Airline, Aircraft, Insights, Alerts, About, 404
    │   └── ui/             # small shared components and motion helpers
    ├── data/
    │   ├── feed.worker.ts  # polling, merging, filtering, trails, GPU packing
    │   ├── lookups.ts      # routes, aircraft details and photos (adsbdb, Planespotters)
    │   ├── registry.ts     # country of registration from the ICAO 24-bit address
    │   └── geo.ts, format.ts, airlines.ts, airport.ts, …
    ├── map/
    │   ├── aircraftLayer.ts  # the instanced WebGL 2 layer and its shaders
    │   ├── pack.ts           # aircraft → typed arrays for the GPU (runs in the worker)
    │   ├── silhouettes.ts    # aircraft shapes for the atlas and the UI
    │   ├── style.ts, context.ts, selection.ts, labels.ts, projection.ts
    └── styles/             # design tokens, base and component styles
```

## Accessibility

- Every page can be used from the keyboard. Controls are native buttons and inputs, icon-only buttons are labelled, and single-letter shortcuts never fire while typing.
- Search follows the combobox/listbox pattern. Data tables expose real table semantics with sortable column headers. The altitude filter is a keyboard-operable slider.
- When a page is open over the map, the map is made `inert`: it leaves the tab order and is not read out.
- Live changes (emergencies, loading and error states) are announced through status and alert regions.
- Reduced motion follows `prefers-reduced-motion` by default and can be switched in Settings. Interface animations finish at once, and camera moves become cuts.

## Browser support

Current evergreen browsers (Chrome, Edge, Firefox and Safari) on desktop and mobile. The map needs WebGL 2; without it, the data pages still work.

## Data sources and credits

| Source | Used for | Terms |
|---|---|---|
| [FlyItalyADSB](https://flyitalyadsb.com) | With a key: positions around the camera, the world layer from circles, rare-type lists | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| [adsb.fi](https://adsb.fi) | Positions around the camera | Open data API |
| [adsb.lol](https://adsb.lol) | Fallback positions, rare-type lists and the recorded snapshot | ODbL 1.0 |
| [OpenSky Network](https://opensky-network.org) | The world layer, tracks | [Data terms](https://opensky-network.org/about/terms-of-use) |
| [adsbdb](https://www.adsbdb.com) | Routes by callsign, aircraft details | Free API |
| [Planespotters.net](https://www.planespotters.net) | Aircraft photos, credited to their photographers | Free API; photos stay their authors' |
| [aviationweather.gov](https://aviationweather.gov) | METAR and TAF | US public data |
| [OurAirports](https://ourairports.com) | Airports and runways | Public domain |
| [OpenFlights](https://openflights.org/data) | Airline names and callsigns | ODbL |
| [OpenFreeMap](https://openfreemap.org) · [OpenStreetMap](https://www.openstreetmap.org/copyright) | The basemap | © OpenStreetMap contributors, ODbL |
| [RainViewer](https://www.rainviewer.com/api.html) | Precipitation radar | Free API |
| [country-flag-icons](https://gitlab.com/catamphetamine/country-flag-icons) | Flags | MIT |

The same credits are shown on the app's About page, together with the live status of each source.

The [recorded snapshot](public/data/snapshot.json) contains aircraft positions from adsb.lol and is available under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). It combines responses for selected civil aircraft types and retains the latest observation per aircraft. Open the map with `?offline` to preview the recording. [adsb.lol API and data license](https://www.adsb.lol/docs/open-data/api)

## License

All rights are reserved for Stratum's original source code, name, logo, written copy and visual assets. [Copyright notice](LICENSE)

Third-party material keeps its own license. `public/data/airlines.json` is derived from OpenFlights and is available under the [Open Database License](https://opendatacommons.org/licenses/odbl/). Airport and runway data comes from OurAirports (public domain). Flags are from country-flag-icons under the [MIT License](public/flags/LICENSE.txt), and the Manrope font is under the SIL Open Font License 1.1. The npm dependencies are listed in `package.json`.

**[Open the live demo →](https://stratum.dzlabs.workers.dev)**
