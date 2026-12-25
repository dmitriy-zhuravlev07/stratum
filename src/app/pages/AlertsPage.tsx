import { useEffect, useMemo, useState } from 'react'
import { typeName } from '../../data/aircraftTypes'
import { API } from '../../data/api'
import { loadAirlines, type Airlines } from '../../data/airlines'
import { age, altitudeParts, group, speedParts } from '../../data/format'
import { flagUrl } from '../../data/lookups'
import { airlineOf, type Alerts, type Live } from '../../data/protocol'
import type { Airport } from '../../map/context'
import { cityOf, engine, openFlightOnMap } from '../engine'
import { ScrollBox, SQUAWKS } from '../Panel'
import { NO_DATA, useApp, useNoData } from '../store'
import { Icon, Segmented } from '../ui/kit'
import { Num } from '../ui/Num'
import { ToTop } from './ToTop'

/*
 * Alerts: emergency squawks now and this session (from everything Stratum has loaded, watched in the
 * feed worker), the highest and the fastest aircraft, and the rare and very large types in the air
 * worldwide (the per-type lists of FlyItalyADSB or adsb.lol through the proxy, a quarter of an hour fresh).
 */

const REFRESH_MS = 10_000
const NOTABLE_MS = 300_000
const NOTABLE_RETRY_MS = 60_000
const NOTABLE_SOON_MS = 15_000

/** the proxy's answer: aircraft of each watched type, in the air */
interface Notable {
  at: number
  src: 'flyitaly' | 'adsb.lol'
  types: Record<string, NotableAircraft[]>
}
interface NotableAircraft {
  hex: string
  callsign: string
  reg: string
  type: string
  lat: number
  lon: number
  altFt: number | null
  speedKt: number | null
}

/** the watched types, as people call them */
const FAMILIES: { key: string; label: string; types: string[] }[] = [
  { key: 'a380', label: 'A380', types: ['A388'] },
  { key: '747', label: '747', types: ['B748', 'B744'] },
  { key: 'an124', label: 'An-124', types: ['A124'] },
  { key: 'dreamlifter', label: 'Dreamlifter', types: ['BLCF'] },
  { key: 'beluga', label: 'Beluga', types: ['A337', 'A3ST'] },
]

const clock = (t: number) => new Date(t * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

/** "Around Frankfurt": the nearest large airport names a stretch of sky */
function useAround(points: { key: string; lat: number; lon: number }[]) {
  const [names, setNames] = useState<Map<string, Airport>>(new Map())
  const want = points.map((p) => `${p.key}@${p.lat.toFixed(1)},${p.lon.toFixed(1)}`).join('|')
  useEffect(() => {
    let live = true
    const e = engine()
    if (!e || !points.length) return
    void Promise.all(points.map(async (p) => [p.key, await e.nearestLarge(p.lat, p.lon)] as const)).then((list) => {
      if (live) setNames(new Map(list.filter((x): x is readonly [string, Airport] => x[1] != null)))
    })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want])
  return names
}

function Around({ ap }: { ap: Airport | undefined }) {
  if (!ap) return <span className="board__muted">–</span>
  return (
    <>
      {flagUrl(ap.cc) && <img className="flag" src={flagUrl(ap.cc)} alt="" />}
      <span className="apspage__city">Around {cityOf(ap.city) || ap.name}</span>
    </>
  )
}

export function AlertsPage() {
  const units = useApp((s) => s.settings.units)
  const [data, setData] = useState<Alerts | null>(null)
  const [notable, setNotable] = useState<Notable | null | undefined>(undefined)
  const [airlines, setAirlines] = useState<Airlines | null>(null)
  const [since] = useState(() => Date.now() / 1000)

  useEffect(() => {
    void loadAirlines().then(setAirlines, () => {})
    let live = true
    let t = 0
    const load = async () => {
      const e = engine()
      if (!e) return void (t = window.setTimeout(load, 100))
      const a = await e.feed.alerts()
      if (!live) return
      setData(a)
      t = window.setTimeout(load, a.highest ? REFRESH_MS : 1500)
    }
    load()
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [])

  useEffect(() => {
    let live = true
    let t = 0
    const load = async () => {
      const res = await fetch(`${API}/api/notable`).catch(() => null)
      const body = (await res?.json().catch(() => null)) as (Notable & { partial?: boolean }) | null | undefined
      if (!live) return
      if (res?.ok && body) setNotable(body)
      // the proxy is still collecting the lists: they are on their way, not missing
      else setNotable((had) => had ?? (body?.partial ? undefined : null))
      t = window.setTimeout(load, res?.ok ? NOTABLE_MS : body?.partial ? NOTABLE_SOON_MS : NOTABLE_RETRY_MS)
    }
    void load()
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [])

  const airlineName = (cs: string) => airlines?.byIcao.get(airlineOf(cs))?.name ?? ''

  return (
    <main className="page page--wide">
      <div className="page__inner" data-units={units}>
        <header className="page__head">
          <div>
            <h1 className="page__title">Alerts</h1>
            <p className="page__sub label">Emergency squawks, records and rare aircraft, as Stratum sees them now</p>
          </div>
        </header>

        <Emergencies list={data?.now ?? null} airlineName={airlineName} />

        <div className="ins__grid">
          <Records data={data} airlineName={airlineName} />
          <Session seen={data?.seen ?? []} since={since} />
        </div>

        <Rare notable={notable} airlineName={airlineName} />
      </div>
      <ToTop />
    </main>
  )
}

/* ---------------- emergencies now ---------------- */

function Emergencies({ list, airlineName }: { list: Live[] | null; airlineName: (cs: string) => string }) {
  const down = useNoData()
  const around = useAround((list ?? []).map((a) => ({ key: a.hex, lat: a.lat, lon: a.lon })))
  return (
    <section className={`apanel board alrt__now${list?.length ? ' alrt__now--on' : ''}`}>
      <h2 className="card__sec label">
        Emergencies now
        <span className="card__sec-end">squawk 7700, 7600 or 7500</span>
      </h2>
      {down ? (
        <p className="board__empty label">{NO_DATA}</p>
      ) : !list ? (
        <p className="board__empty label">Waiting for the first picture…</p>
      ) : !list.length ? (
        <div className="alrt__calm">
          <p className="alrt__calm-head">No emergency squawks in the current picture</p>
          <dl className="alrt__codes">
            {Object.entries(SQUAWKS)
              .reverse()
              .map(([code, what]) => (
                <div key={code}>
                  <dt className="code">{code}</dt>
                  <dd className="label">{what}</dd>
                </div>
              ))}
          </dl>
        </div>
      ) : (
        <div className="board__table" role="table" aria-label="Emergency squawks now">
          <div className="board__row board__row--head" role="row">
            <span role="columnheader">Flight</span>
            <span role="columnheader">Squawk</span>
            <span role="columnheader">Where</span>
            <span role="columnheader" className="board__num">
              Altitude <span className="ftable__hunit">{altitudeParts(1000).unit}</span>
            </span>
            <span role="columnheader" className="board__num">
              Speed <span className="ftable__hunit">{speedParts(100).unit}</span>
            </span>
            <span role="columnheader" className="board__num">
              Seen
            </span>
          </div>
          {list.map((a) => (
            <button key={a.hex} className="board__row" type="button" role="row" onClick={() => openFlightOnMap(a.hex, a.lat, a.lon)}>
              <span role="cell" className="board__flight">
                <span className="code">{a.callsign || a.reg || a.hex.toUpperCase()}</span>
                <span className="board__muted">{airlineName(a.callsign) || a.type}</span>
              </span>
              <span role="cell" className="board__place" data-l="Squawk">
                <span className="alrt__sq code">{a.squawk || '—'}</span>
                <span className="alrt__what">{SQUAWKS[a.squawk] ?? 'Emergency declared'}</span>
              </span>
              <span role="cell" className="board__place">
                <Around ap={around.get(a.hex)} />
              </span>
              <span role="cell" className="board__num num" data-l="Altitude" data-u={a.onGround ? undefined : altitudeParts(1000).unit}>
                {altitudeParts(a.altFt, a.onGround).value}
              </span>
              <span role="cell" className="board__num num" data-l="Speed" data-u={a.speedKt == null ? undefined : speedParts(100).unit}>
                {speedParts(a.speedKt).value}
              </span>
              <span role="cell" className="board__num num board__muted">
                {age(Date.now() / 1000 - a.fixEpoch)}
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  )
}

/* ---------------- the highest and the fastest ---------------- */

function Records({ data, airlineName }: { data: Alerts | null; airlineName: (cs: string) => string }) {
  const rec = (label: string, a: Live | null | undefined, parts: { value: string; unit: string } | null) => (
    <div className="alrt__rec">
      <div className="label">{label}</div>
      <div className="value num">
        <Num text={parts ? parts.value : '–'} />
        {parts?.unit && <span className="unit">{parts.unit}</span>}
      </div>
      {a && (
        <button className="card__link alrt__who" type="button" onClick={() => openFlightOnMap(a.hex, a.lat, a.lon)} title="Open the flight on the map">
          {[a.callsign || a.reg || a.hex.toUpperCase(), airlineName(a.callsign) || a.type].filter(Boolean).join(' · ')}
        </button>
      )}
    </div>
  )
  return (
    <section className="apanel">
      <h2 className="card__sec label">
        Records now
        <span className="card__sec-end">in the air, worldwide</span>
      </h2>
      <div className="figures alrt__recs">
        {rec('Highest', data?.highest, data?.highest ? altitudeParts(data.highest.altFt) : null)}
        {rec('Fastest over the ground', data?.fastest, data?.fastest ? speedParts(data.fastest.speedKt) : null)}
      </div>
      <p className="label ins__note">Readings beyond 60,000 ft or 750 kt are left out: at those numbers it is a glitch, not an aircraft. Ground speed includes the wind.</p>
    </section>
  )
}

/* ---------------- this session ---------------- */

function Session({ seen, since }: { seen: Alerts['seen']; since: number }) {
  const around = useAround(seen.map((e) => ({ key: e.hex, lat: e.lat, lon: e.lon })))
  return (
    <section className="apanel">
      <h2 className="card__sec label">
        This session
        <span className="card__sec-end">emergencies seen since {clock(seen.length ? Math.min(since, seen[seen.length - 1].from) : since)}</span>
      </h2>
      {!seen.length ? (
        <p className="label alrt__none">None so far. Worldwide there are usually only a handful a day; the list keeps every one seen while Stratum is open.</p>
      ) : (
        <ScrollBox className="alrt__scroll">
        <ol className="alrt__log">
          {seen.map((e) => (
            <li key={`${e.hex}${e.from}`}>
              <button className="alrt__event" type="button" onClick={() => openFlightOnMap(e.hex, e.lat, e.lon)}>
                <span className="alrt__time num">{clock(e.from)}</span>
                <span className={`alrt__dot${e.ongoing ? ' alrt__dot--on' : ''}`} aria-hidden="true" />
                <span className="alrt__body">
                  <span>
                    <b className="code">{e.callsign || e.hex.toUpperCase()}</b> {SQUAWKS[e.squawk] ? SQUAWKS[e.squawk].toLowerCase() : 'emergency declared'}
                    {e.squawk && <span className="board__muted"> · {e.squawk}</span>}
                  </span>
                  <span className="label">
                    {[around.get(e.hex) ? `Around ${cityOf(around.get(e.hex)!.city) || around.get(e.hex)!.name}` : '', e.ongoing ? 'still on' : `over by ${clock(e.to)}`].filter(Boolean).join(' · ')}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ol>
        </ScrollBox>
      )}
    </section>
  )
}

/* ---------------- rare and very large aircraft ---------------- */

function Rare({ notable, airlineName }: { notable: Notable | null | undefined; airlineName: (cs: string) => string }) {
  const down = useNoData()
  const [family, setFamily] = useState('all')
  const all = useMemo(() => Object.values(notable?.types ?? {}).flat(), [notable])
  const counts = new Map(FAMILIES.map((f) => [f.key, f.types.reduce((n, t) => n + (notable?.types[t]?.length ?? 0), 0)]))
  const picked = FAMILIES.find((f) => f.key === family)
  const rows = all.filter((a) => !picked || picked.types.includes(a.type)).sort((x, y) => (x.callsign || x.reg).localeCompare(y.callsign || y.reg))
  const around = useAround(rows.map((a) => ({ key: a.hex, lat: a.lat, lon: a.lon })))

  return (
    <section className="apanel board board--sticky alrt__rare">
      <h2 className="card__sec card__sec--stack label">
        Rare and very large aircraft in the air
        <span className="card__sec-end">{notable ? `${notable.src === 'flyitaly' ? 'FlyItalyADSB' : 'adsb.lol'} network · list from ${age(Date.now() / 1000 - notable.at)} ago` : ''}</span>
      </h2>
      {notable === undefined ? (
        <p className="board__empty label">Asking for the lists…</p>
      ) : notable === null ? (
        <p className="board__empty label">The per-type lists are not available right now. They come back on their own; nothing to do.</p>
      ) : (
        <>
          <div className="alpage__tools">
            <Segmented
              label="Type"
              fit
              value={family}
              options={[
                { value: 'all', label: <>All <span className="alrt__n num">{group(all.length)}</span></> },
                ...FAMILIES.map((f) => ({
                  value: f.key,
                  label: (
                    <>
                      {f.label} <span className="alrt__n num">{group(counts.get(f.key) ?? 0)}</span>
                    </>
                  ),
                  title: f.types.map((t) => typeName.get(t) ?? t).join(', '),
                })),
              ]}
              onChange={setFamily}
            />
          </div>
          <div className="board__table" role="table" aria-label="Rare and very large aircraft in the air">
            <div className="board__row board__row--head" role="row">
              <span role="columnheader">Flight</span>
              <span role="columnheader">Type</span>
              <span role="columnheader">Where</span>
              <span role="columnheader" className="board__num">
                Altitude <span className="ftable__hunit">{altitudeParts(1000).unit}</span>
              </span>
              <span role="columnheader" className="board__num">
                Speed <span className="ftable__hunit">{speedParts(100).unit}</span>
              </span>
            </div>
            {rows.map((a) => (
              <button key={a.hex} className="board__row" type="button" role="row" onClick={() => openFlightOnMap(a.hex, a.lat, a.lon)}>
                <span role="cell" className="board__flight">
                  <span className="code">{a.callsign || a.reg || a.hex.toUpperCase()}</span>
                  <span className="board__muted">{[airlineName(a.callsign), a.callsign ? a.reg : ''].filter(Boolean).join(' · ')}</span>
                </span>
                <span role="cell" className="board__place" data-l="Type">
                  <span className="code">{a.type}</span>
                  <span className="board__muted">{typeName.get(a.type) ?? ''}</span>
                </span>
                <span role="cell" className="board__place">
                  <Around ap={around.get(a.hex)} />
                </span>
                <span role="cell" className="board__num num" data-l="Altitude" data-u={a.altFt == null ? undefined : altitudeParts(1000).unit}>
                  {altitudeParts(a.altFt).value}
                </span>
                <span role="cell" className="board__num num" data-l="Speed" data-u={a.speedKt == null ? undefined : speedParts(100).unit}>
                  {speedParts(a.speedKt).value}
                </span>
              </button>
            ))}
          </div>
          {!rows.length && (
            <p className="board__empty label">
              {down ? NO_DATA : 'None in the air right now.'}
              {!down && picked && ` There are only a few ${picked.label === 'An-124' ? 'An-124s' : picked.label === 'Beluga' ? 'Belugas' : picked.label + 's'} flying, and not every day.`}
            </p>
          )}
          <p className="label apspage__note">
            <Icon name="arrow-ur" sm /> A row opens the flight on the map. When Stratum doesn’t have it yet, the map flies to where the list last saw it and opens the flight once the area’s data arrives.
          </p>
        </>
      )}
    </section>
  )
}
