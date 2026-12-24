import { useEffect, useState } from 'react'
import { API } from '../../data/api'
import { group } from '../../data/format'
import { PageLink } from '../Header'
import { useApp } from '../store'

/*
 * About the data: where every number comes from (with the proxy's own view of each source, live),
 * how the estimates are made, and what the data cannot tell. Short on purpose.
 */

/** the proxy's /api/status */
interface ProxyStatus {
  sources: Record<string, { up?: boolean; off?: boolean; restingS?: number; lastError?: string; leftToday?: number; creditsLeftToday?: number; account?: boolean }>
  global: { ageS: number; aircraft: number } | null
}

interface Source {
  name: string
  href: string
  gives: string
  terms: string
  /** the proxy's key for it; sources the browser asks directly have none */
  key?: string
  /** a reference file prepared when Stratum is built, not asked at all while it runs */
  bundled?: boolean
  allowance?: (s: ProxyStatus['sources'][string]) => string
}

const SOURCES: Source[] = [
  {
    name: 'FlyItalyADSB',
    href: 'https://flyitalyadsb.com',
    gives: 'Positions around what you look at, the world picture and rare types',
    terms: 'CC BY-SA 4.0',
    key: 'flyitaly',
    allowance: (s) => (s.leftToday != null ? `${group(s.leftToday)} requests left today` : ''),
  },
  {
    name: 'adsb.fi',
    href: 'https://adsb.fi',
    gives: 'Positions around what you look at, every few seconds',
    terms: 'Open data API, one request a second',
    key: 'adsb.fi',
  },
  {
    name: 'adsb.lol',
    href: 'https://adsb.lol',
    gives: 'Fallback positions, rare types and the recorded snapshot',
    terms: 'ODbL 1.0',
    key: 'adsb.lol',
    allowance: (s) => (s.leftToday != null ? `${group(s.leftToday)} requests left today` : ''),
  },
  {
    name: 'OpenSky Network',
    href: 'https://opensky-network.org',
    gives: 'The whole world at once, and the track a flight has flown',
    terms: 'Free for non-commercial use',
    key: 'opensky',
    allowance: (s) => (s.creditsLeftToday != null ? `${group(s.creditsLeftToday)} credits left today` : ''),
  },
  {
    name: 'adsbdb',
    href: 'https://www.adsbdb.com',
    gives: 'Routes by callsign; the aircraft’s model, owner and registration',
    terms: 'Free API, asked from your browser',
  },
  {
    name: 'Planespotters.net',
    href: 'https://www.planespotters.net',
    gives: 'Aircraft photos, each credited to its photographer',
    terms: 'Free API, photos stay their authors’',
  },
  {
    name: 'aviationweather.gov',
    href: 'https://aviationweather.gov',
    gives: 'METAR and TAF for airports',
    terms: 'US public data',
    key: 'aviationweather',
  },
  {
    name: 'OurAirports',
    href: 'https://ourairports.com',
    gives: 'Airports, runways and their ends',
    terms: 'Public domain',
    bundled: true,
  },
  {
    name: 'OpenFlights',
    href: 'https://openflights.org',
    gives: 'Airline names behind callsign prefixes',
    terms: 'ODbL',
    bundled: true,
  },
  {
    name: 'OpenFreeMap · OpenStreetMap',
    href: 'https://openfreemap.org',
    gives: 'The base map',
    terms: '© OpenStreetMap contributors, ODbL',
  },
  {
    name: 'RainViewer',
    href: 'https://www.rainviewer.com',
    gives: 'The precipitation radar layer',
    terms: 'Free API',
  },
]

const ESTIMATES: { term: string; how: string }[] = [
  {
    term: 'Arrivals and departures',
    how: 'There is no schedule. An aircraft descending towards an airport, steep enough still to land, is arriving; one climbing away is departing. A published route confirms the flight and names the other end.',
  },
  {
    term: 'Runway in use',
    how: 'First by traffic: aircraft low on a runway’s extended centreline. Without any, by the wind in the latest METAR: the end with the most headwind.',
  },
  {
    term: 'Routes',
    how: 'Looked up by callsign in a public database. Callsigns get reused, so a route that doesn’t fit where the aircraft is and where it’s heading isn’t shown.',
  },
  {
    term: 'Busiest airports',
    how: 'Each aircraft below 10,000 ft above an airport and within 20 nm counts for the nearest large airport, once.',
  },
  {
    term: 'Time of day',
    how: 'Each aircraft in the air at its own local solar time, from its longitude: one picture of the world shows the whole daily cycle.',
  },
  {
    term: 'Positions between updates',
    how: 'Aircraft move on from their last position by their speed and track, so the map stays smooth. A position older than a minute is dropped.',
  },
]

const LIMITS = [
  'Coverage depends on volunteer receivers: dense over Europe and North America, thin over oceans, Africa and parts of Asia.',
  'The world picture is minutes old. From OpenSky it has no aircraft types or registrations, and Stratum fills them in for aircraft it has seen up close; from FlyItalyADSB it is put together piece by piece, nearest first, so faraway places fill in after a few minutes.',
  'Routes and airline names come from public lists and can be out of date.',
  'When both traffic layers have no positions, the map shows a recorded sample from adsb.lol and labels it as a snapshot.',
]

function useProxyStatus() {
  const [s, set] = useState<ProxyStatus | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    const load = () =>
      fetch(`${API}/api/status`)
        .then((r) => (r.ok ? (r.json() as Promise<ProxyStatus>) : null))
        .catch(() => null)
        .then((v) => live && set(v))
    load()
    const t = setInterval(load, 30_000)
    return () => {
      live = false
      clearInterval(t)
    }
  }, [])
  return s
}

function SourceState({ src, status }: { src: Source; status: ProxyStatus | null | undefined }) {
  if (src.bundled) return <span className="board__muted">Built into Stratum</span>
  if (!src.key) return <span className="board__muted">Asked by your browser</span>
  if (status === undefined) return <span className="board__muted">…</span>
  const s = status?.sources[src.key]
  if (!s) return <span className="board__muted">Unknown</span>
  if (s.off) return <span className="board__muted">Not used here</span>
  const more = src.allowance?.(s)
  return s.up ? (
    <span className="about__state">
      <span className="dot dot--live" />
      <span>
        Answering{more && <span className="board__muted"> · {more}</span>}
      </span>
    </span>
  ) : (
    <span className="about__state" title={s.lastError ? `Last error: ${s.lastError}` : undefined}>
      <span className="dot dot--delayed" />
      <span>
        Resting <span className="board__muted">· back in {s.restingS} s</span>
      </span>
    </span>
  )
}

export function AboutPage() {
  const status = useProxyStatus()
  const feed = useApp((s) => s.status)

  return (
    <main className="page page--wide">
      <div className="page__inner about">
        <header className="page__head">
          <div>
            <h1 className="page__title">About the data</h1>
            <p className="page__sub label">
              Stratum shows civil aviation live, on open data only: nothing to sign up for, nothing paid.
            </p>
          </div>
          <PageLink page="map" className="btn btn--quiet">
            Back to the map
          </PageLink>
        </header>

        <section className="apanel board">
          <h2 className="card__sec label">
            Sources
            <span className="card__sec-end">
              {feed && feed.aircraft > 0 ? `${group(feed.aircraft)} aircraft in the data now` : 'state of each, as the proxy sees it'}
            </span>
          </h2>
          <div className="board__table" role="table" aria-label="Data sources">
            <div className="board__row board__row--head" role="row">
              <span role="columnheader">Source</span>
              <span role="columnheader">Gives</span>
              <span role="columnheader">Terms</span>
              <span role="columnheader">Now</span>
            </div>
            {SOURCES.map((s) => (
              <div key={s.name} className="board__row" role="row">
                <span role="cell">
                  <a className="card__link" href={s.href} target="_blank" rel="noopener noreferrer">
                    {s.name}
                  </a>
                </span>
                <span role="cell" className="about__gives">
                  {s.gives}
                </span>
                <span role="cell" className="board__muted">
                  {s.terms}
                </span>
                <span role="cell">
                  <SourceState src={s} status={status} />
                </span>
              </div>
            ))}
          </div>
          <p className="label apspage__note">
            Positions go through a small proxy that keeps within each source’s free limits and shares one answer among everyone looking at the same area. Flags: country-flag-icons, MIT.
          </p>
          <p className="label apspage__note">
            The recorded positions come from adsb.lol.{' '}
            <a className="card__link" href="/data/snapshot.json" download>Download the snapshot</a>{' · '}
            <a className="card__link" href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noopener noreferrer">ODbL 1.0</a>
          </p>
        </section>

        <div className="ins__grid about__grid">
          <section className="apanel">
            <h2 className="card__sec label">How the estimates work</h2>
            <dl className="about__defs">
              {ESTIMATES.map((e) => (
                <div key={e.term}>
                  <dt>{e.term}</dt>
                  <dd className="label">{e.how}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section className="apanel">
            <h2 className="card__sec label">What the data can’t tell</h2>
            <ul className="about__limits">
              {LIMITS.map((l) => (
                <li key={l} className="label">
                  {l}
                </li>
              ))}
            </ul>
            <p className="about__not">Not for navigation or any operational use.</p>
          </section>
        </div>
      </div>
    </main>
  )
}
