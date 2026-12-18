import { useEffect, useId, useMemo, useState } from 'react'
import { type InUse, type Runway, type Taf, type TafPart, runwayInUse, runwaysAt, tafOf, windOn } from '../../data/airport'
import { loadAirlines, type Airlines } from '../../data/airlines'
import { distance, group, length, visibility, wind } from '../../data/format'
import { flagUrl, type Metar, metarOf } from '../../data/lookups'
import { airlineOf, type Live } from '../../data/protocol'
import type { Airport } from '../../map/context'
import { cityOf, engine } from '../engine'
import { AIRPORT_SIZE, CLOUDS, Figure, ScrollBox, SURFACE, useLoad, useNow, Weather } from '../Panel'
import { NO_DATA, useApp, useNoData } from '../store'
import { Icon, Segmented, useEdgeFadeRef } from '../ui/kit'
import { BOARD_NM, type Board, type BoardRow, type Phase, readBoard, whenRoutes } from './airportBoard'
import { ToTop } from './ToTop'
import { Back } from './Back'

/*
 * An airport: who is arriving and leaving now (estimated from live positions, there is no
 * schedule), the traffic around it on a scope, and the weather with its runways (the one in use)
 * and the forecast. Refreshed every ten seconds from the sources directly, whatever the map is
 * looking at.
 */

const REFRESH_MS = 10_000

export function AirportPage() {
  const icao = useApp((s) => s.pageIcao)
  const [ap, setAp] = useState<Airport | null | undefined>(undefined)

  useEffect(() => {
    if (!icao) return setAp(null)
    let live = true
    setAp(undefined)
    // the map engine starts with the app; on a direct visit it may not be there for a moment
    const find = () => {
      const e = engine()
      if (!e) return void setTimeout(find, 50)
      e.airport(icao).then((p) => live && setAp(p))
    }
    find()
    return () => {
      live = false
    }
  }, [icao])

  useEffect(() => {
    if (ap) document.title = `${ap.name} — Stratum`
    else if (ap === null) document.title = 'Airport not found — Stratum'
  }, [ap])

  if (ap === undefined)
    return (
      <main className="page page--wide">
        <div className="page__inner">
          <p className="label apage__wait">Finding {icao}…</p>
        </div>
      </main>
    )
  if (ap === null)
    return (
      <main className="page">
        <div className="page__inner">
          <h1 className="page__title">No airport {icao}</h1>
          <p className="page__lead">There is no airport with this code among the large, medium and scheduled airports Stratum knows.</p>
          <button className="btn btn--quiet" type="button" onClick={() => useApp.getState().setPage('airports')}>
            All airports
          </button>
        </div>
      </main>
    )
  return <AirportView key={ap.icao} ap={ap} />
}

function AirportView({ ap }: { ap: Airport }) {
  useApp((s) => s.settings.units)
  const [list, setList] = useState<Live[] | null>(null)
  const [, setRoutesTick] = useState(0)
  const [airlines, setAirlines] = useState<Airlines | null>(null)
  const metar = useLoad(ap.icao, () => metarOf(ap.icao))
  const taf = useLoad(ap.icao, () => tafOf(ap.icao))
  const runways = useLoad(ap.icao, () => runwaysAt(ap.icao))

  useEffect(() => void loadAirlines().then(setAirlines, () => {}), [])

  useEffect(() => {
    let live = true
    // one question at a time: on a slow source the answers would otherwise pile up and an older
    // board could land after a newer one
    let asking = false
    const load = async () => {
      const e = engine()
      if (!e || asking) return
      asking = true
      try {
        const l = await e.feed.query({ near: { lat: ap.lat, lon: ap.lon, nm: BOARD_NM }, fresh: true })
        if (live) setList(l)
      } finally {
        asking = false
      }
    }
    load()
    const t = setInterval(load, REFRESH_MS)
    // routes come in one by one: re-read the board at most once a second
    let pending = 0
    whenRoutes(() => {
      if (!pending) pending = window.setTimeout(() => ((pending = 0), live && setRoutesTick((n) => n + 1)), 1000)
    })
    return () => {
      live = false
      clearInterval(t)
      clearTimeout(pending)
      whenRoutes(null)
    }
  }, [ap])

  const board = list ? readBoard(list, ap) : null
  const inUse = runwayInUse(runways ?? [], metar, board?.near ?? [])

  const showOnMap = () => {
    useApp.getState().setPage('map')
    engine()?.showAirport(ap)
  }

  const place = [cityOf(ap.city), ap.country].filter(Boolean).join(', ')
  const n = (v: number | undefined) => ({ value: v == null ? '–' : group(v), unit: '' })
  const windNow =
    metar?.windKt == null
      ? { value: '–', unit: '' }
      : metar.windKt === 0
        ? { value: 'Calm', unit: '' }
        : { value: `${metar.windDir === 'VRB' ? 'VRB' : `${String(metar.windDir).padStart(3, '0')}°`} ${Math.round(metar.windKt)}`, unit: wind(metar.windKt).split(' ').pop()! }

  return (
    <main className="page page--wide">
      <div className="page__inner">
        <Back up="airports" />
        <header className="page__head apage__head">
          <div>
            <p className="apage__codes code">
              {ap.iata && <span>{ap.iata}</span>}
              <span className={ap.iata ? 'apage__icao' : ''}>{ap.icao}</span>
            </p>
            <h1 className="page__title">{ap.name}</h1>
            <p className="page__sub label apage__place">
              {flagUrl(ap.cc) && <img className="flag" src={flagUrl(ap.cc)} alt="" />}
              {[place, AIRPORT_SIZE[ap.size], ap.elevFt != null ? `elevation ${length(ap.elevFt)}` : ''].filter(Boolean).join(' · ')}
            </p>
          </div>
          <div className="apage__actions">
            {ap.wiki && (
              <a className="btn btn--ghost btn--sm" href={`https://en.wikipedia.org/wiki/${encodeURIComponent(ap.wiki)}`} target="_blank" rel="noopener noreferrer">
                Wikipedia
                <Icon name="arrow-ur" sm />
              </a>
            )}
            <button className="btn btn--quiet btn--sm" type="button" onClick={showOnMap}>
              <Icon name="map" sm />
              Show on the map
            </button>
          </div>
        </header>

        <div className="figures apage__figures" title={`Within ${distance(BOARD_NM)}, as receivers near the airport hear it`}>
          <Figure label="Arriving" parts={n(board?.arrivals.filter((r) => r.phase !== 'landed').length)} />
          <Figure label="Departing" parts={n(board?.departures.filter((r) => r.phase !== 'taxiing').length)} />
          <Figure label="On the ground" parts={n(board?.ground)} />
          <RunwaysInUse ends={inUse.ends} />
          <Figure label="Wind" parts={windNow} />
        </div>

        <BoardPanel board={board} airlines={airlines} />
        <div className="apage__grid">
          <Scope board={board} runways={runways ?? []} />
          <section className="apanel apanel--fill apanel--flush">
            <ScrollBox>
              <div className="apanel__body">
                <Weather metar={metar} />
                <Runways runways={runways} inUse={inUse} metar={metar} />
                <Forecast taf={taf} />
              </div>
            </ScrollBox>
          </section>
        </div>
      </div>
      <ToTop />
    </main>
  )
}

/* ---------------- the board ---------------- */

const PHASE: Record<Phase, string> = {
  landed: 'Landed',
  final: 'Final approach',
  approach: 'Approach',
  descending: 'Descending',
  taxiing: 'Taxiing',
  climbing: 'Climbing out',
  departed: 'Departed',
}

const BOARD_ROWS = 10

type BoardSort = 'flight' | 'place' | 'type' | 'status' | 'nm' | 'agl' | 'time'

const PHASES = Object.keys(PHASE) as Phase[]
const nameOf = (r: BoardRow) => r.a.callsign || r.a.reg || r.a.hex.toUpperCase()

/** the value a column sorts by; null sorts last whichever way */
const SORT_BY: Record<BoardSort, (r: BoardRow) => string | number | null> = {
  flight: nameOf,
  place: (r) => (r.other ? r.other.iata || r.other.icao : null),
  type: (r) => r.a.type || null,
  status: (r) => PHASES.indexOf(r.phase),
  nm: (r) => r.nm,
  agl: (r) => r.aglFt,
  time: (r) => r.min,
}

function sortBoard(rows: BoardRow[], key: BoardSort, dir: 1 | -1) {
  const by = SORT_BY[key]
  return [...rows].sort((x, y) => {
    const a = by(x)
    const b = by(y)
    if (a == null || b == null) return a == null && b == null ? x.min - y.min : a == null ? 1 : -1
    const d = typeof a === 'number' ? a - (b as number) : a.localeCompare(b as string)
    return d ? d * dir : x.min - y.min
  })
}

// as in the Flights table: the unit once in the column's head, the numbers alone below it
const unitOf = (s: string) => s.slice(s.lastIndexOf(' ') + 1)
const valueOf = (s: string) => s.slice(0, s.lastIndexOf(' '))

/*
 * The runways in use, short. Big airports use parallel runways in one direction: Chicago's
 * "27C · 27L · 27R · 28C · 28L · 28R" ran over three lines on a phone. Grouped by heading, the
 * left, centre and right after the number in small type: 27 LCR · 28 LCR. At most three headings;
 * the full list is in the title and in the runways panel below.
 */
const SIDES = 'LCR'
const MAX_HEADINGS = 3

function RunwaysInUse({ ends }: { ends: Set<string> }) {
  const groups = new Map<string, string[]>()
  for (const end of ends) {
    const m = /^(\d{1,2})([LCR]?)$/.exec(end)
    const heading = m ? m[1].padStart(2, '0') : end
    const sides = groups.get(heading) ?? []
    if (m?.[2]) sides.push(m[2])
    groups.set(heading, sides)
  }
  const list = [...groups].sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))
  const shown = list.slice(0, MAX_HEADINGS)
  const more = list.length - shown.length
  return (
    <div title={ends.size ? `In use: ${[...ends].sort().join(', ')}` : undefined}>
      <div className="label">{ends.size > 1 ? 'Runways in use' : 'Runway in use'}</div>
      <div className="value num rwyuse">
        {!ends.size && '–'}
        {shown.map(([heading, sides]) => (
          <span className="rwyuse__heading" key={heading}>
            {heading}
            {sides.length > 0 && <span className="unit rwyuse__sides">{sides.sort((a, b) => SIDES.indexOf(a) - SIDES.indexOf(b)).join('')}</span>}
          </span>
        ))}
        {more > 0 && <span className="unit">+{more}</span>}
      </div>
    </div>
  )
}

function BoardPanel({ board, airlines }: { board: Board | null; airlines: Airlines | null }) {
  const down = useNoData()
  const [side, setSide] = useState<'arr' | 'dep'>('arr')
  const [all, setAll] = useState(false)
  // soonest first, as a board reads; any column on request
  const [sort, setSort] = useState<{ key: BoardSort; dir: 1 | -1 }>({ key: 'time', dir: 1 })
  const headFade = useEdgeFadeRef(true)
  const list = board ? (side === 'arr' ? board.arrivals : board.departures) : null
  const every = useMemo(() => (list ? sortBoard(list, sort.key, sort.dir) : []), [list, sort])
  const sortBy = (key: BoardSort) => setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: 1 }))
  const cols: { key: BoardSort; label: string; num?: boolean; unit?: string }[] = [
    { key: 'flight', label: 'Flight' },
    { key: 'type', label: 'Type' },
    { key: 'place', label: side === 'arr' ? 'From' : 'To' },
    { key: 'nm', label: 'Distance', num: true, unit: unitOf(distance(1)) },
    { key: 'agl', label: 'Height', num: true, unit: unitOf(length(1)) },
    { key: 'time', label: side === 'arr' ? 'Lands' : 'Left', num: true },
    { key: 'status', label: 'Status', num: true },
  ]
  // the next ten first: the rest on request, so the scope and the weather stay in reach
  const rows = all ? every : every.slice(0, BOARD_ROWS)
  const open = (a: Live) => {
    useApp.getState().setPage('map')
    engine()?.showFlight(a)
  }
  return (
    <section className="apanel board apage__board">
      <header className="board__head">
        <Segmented
          label="Board"
          value={side}
          onChange={(v) => {
            setSide(v)
            setAll(false)
          }}
          options={[
            { value: 'arr', label: <>Arrivals <span className="board__n num">{board ? board.arrivals.length : ''}</span></> },
            { value: 'dep', label: <>Departures <span className="board__n num">{board ? board.departures.length : ''}</span></> },
          ]}
        />
        <p className="label board__note" title="There is no schedule behind this board: flights are read from their positions, climb and descent, and published routes where there are some">
          Estimated from live positions within {distance(BOARD_NM)}
        </p>
      </header>
      <div className="board__table" role="table" aria-label={side === 'arr' ? 'Arrivals' : 'Departures'}>
        <div className="board__row board__row--head" role="row" ref={headFade}>
          {cols.map((c) => (
            <span key={c.key} role="columnheader" aria-sort={sort.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
              <button className={`ftable__sort${c.num ? ' ftable__sort--num' : ''}`} type="button" onClick={() => sortBy(c.key)} data-on={sort.key === c.key || undefined}>
                {c.label}
                {c.unit && <span className="ftable__hunit">{c.unit}</span>}
                <Icon name="caret" sm className={`ftable__dir${sort.dir === 1 ? ' ftable__dir--up' : ''}`} />
              </button>
            </span>
          ))}
        </div>
        {rows.map((r) => (
          <BoardLine key={r.a.hex} r={r} side={side} airline={airlines?.byIcao.get(airlineOf(r.a.callsign))?.name} onOpen={open} />
        ))}
        {down && <p className="board__empty label">{NO_DATA}</p>}
        {!down && board && !rows.length && (
          <p className="board__empty label">{side === 'arr' ? 'No arrivals in sight right now.' : 'No departures in sight right now.'} The board fills as aircraft come within reach of the receivers.</p>
        )}
        {!down && !board && <p className="board__empty label">Listening for traffic…</p>}
      </div>
      {every.length > BOARD_ROWS && (
        <button className="btn btn--quiet btn--sm board__more" type="button" onClick={() => setAll((v) => !v)}>
          {all ? 'Show the next ten' : `Show all ${every.length}`}
        </button>
      )}
    </section>
  )
}

function BoardLine({ r, side, airline, onOpen }: { r: BoardRow; side: 'arr' | 'dep'; airline?: string; onOpen: (a: Live) => void }) {
  const other = r.other
  const minutes = Math.round(r.min)
  const time =
    r.phase === 'landed' || r.phase === 'taxiing' ? '–' : side === 'arr' ? (minutes < 1 ? 'now' : `~${minutes} min`) : minutes < 1 ? 'just now' : `${minutes} min ago`
  return (
    <button className="board__row" type="button" role="row" onClick={() => onOpen(r.a)} data-phase={r.phase}>
      <span className="board__flight" role="cell">
        <span className="code">{nameOf(r)}</span>
        {airline && <span className="board__muted">{airline}</span>}
      </span>
      <span role="cell" className="code" data-l="Type">
        {r.a.type || <span className="board__muted">–</span>}
      </span>
      <span role="cell" className="board__place" data-l={side === 'arr' ? 'From' : 'To'}>
        {other ? (
          <>
            <span className="code">{other.iata || other.icao}</span>
            <span className="board__muted">{cityOf(other.city)}</span>
          </>
        ) : (
          <span className="board__muted">–</span>
        )}
      </span>
      <span role="cell" className="board__num num" data-l="Distance" data-u={unitOf(distance(1))}>
        {r.nm < 1 ? <span className="board__muted">–</span> : valueOf(distance(r.nm))}
      </span>
      <span role="cell" className="board__num num" data-l="Height" data-u={unitOf(length(1))}>
        {r.aglFt == null || r.aglFt < 100 ? <span className="board__muted">–</span> : valueOf(length(r.aglFt < 1000 ? Math.round(r.aglFt / 10) * 10 : Math.round(r.aglFt / 100) * 100))}
      </span>
      <span role="cell" className="board__num num board__time" data-l={side === 'arr' ? 'Lands' : 'Left'}>
        {time}
      </span>
      <span role="cell" className="board__num board__status">
        {PHASE[r.phase]}
      </span>
    </button>
  )
}

/* ---------------- the scope: traffic around the airport ---------------- */

const SCOPE_NM = 40
const NM = 1852
const R = 100 // the outer ring, in scope units

/** a point on the scope at a bearing (degrees from north) and a radius */
const polar = (deg: number, r: number) => [Math.sin((deg * Math.PI) / 180) * r, -Math.cos((deg * Math.PI) / 180) * r] as const

function Scope({ board, runways }: { board: Board | null; runways: Runway[] }) {
  // names only on hover: around a hub forty labels would sit on top of each other
  const [hover, setHover] = useState<string | null>(null)
  const id = useId()
  const k = R / (SCOPE_NM * NM) // metres to scope units
  const near = (board?.near ?? []).filter((n) => n.nm <= SCOPE_NM)
  const open = (a: Live) => {
    useApp.getState().setPage('map')
    engine()?.showFlight(a)
  }
  const tip = near.find((n) => n.a.hex === hover)
  return (
    <section className="apanel apanel--fill">
      <h2 className="card__sec label">
        Around the airport
        <span className="card__sec-end">{distance(SCOPE_NM)}</span>
      </h2>
      <svg className="scope" viewBox="-112 -112 224 224" role="img" aria-label={`Aircraft within ${distance(SCOPE_NM)}`}>
        <title>{`Aircraft within ${distance(SCOPE_NM)}, north up`}</title>
        <defs>
          <radialGradient id={`${id}disk`}>
            <stop offset="0" stopColor="#fff" stopOpacity="0.035" />
            <stop offset="1" stopColor="#fff" stopOpacity="0.01" />
          </radialGradient>
        </defs>
        <circle className="scope__disk" r={R} fill={`url(#${id}disk)`} />
        {/* the bezel: a tick every 5°, longer every 10° and 30° */}
        {Array.from({ length: 72 }, (_, i) => {
          const deg = i * 5
          const len = deg % 30 === 0 ? 5 : deg % 10 === 0 ? 3 : 1.5
          const [x1, y1] = polar(deg, R)
          const [x2, y2] = polar(deg, R - len)
          return <line key={deg} className={`scope__tick${deg % 30 ? '' : ' scope__tick--major'}`} x1={x1} y1={y1} x2={x2} y2={y2} />
        })}
        {['N', 'E', 'S', 'W'].map((c, i) => {
          const [x, y] = polar(i * 90, R + 7)
          return (
            <text key={c} className={`scope__card${c === 'N' ? ' scope__card--n' : ''}`} x={x} y={y} textAnchor="middle" dominantBaseline="central">
              {c}
            </text>
          )
        })}
        {[10, 20].map((nm) => (
          <circle key={nm} className="scope__ring" r={nm * NM * k} />
        ))}
        <line className="scope__axis" x1={-R} y1="0" x2={R} y2="0" />
        <line className="scope__axis" x1="0" y1={-R} x2="0" y2={R} />
        {[10, 20].map((nm) => {
          const [x, y] = polar(135, nm * NM * k)
          return (
            <text key={nm} className="scope__range" x={x + 2} y={y + 5}>
              {distance(nm).split(' ')[0]}
            </text>
          )
        })}
        {runways.map((r) => (
          <line key={r.ends[0].ident} className="scope__runway" x1={r.ends[0].x * k} y1={-r.ends[0].y * k} x2={r.ends[1].x * k} y2={-r.ends[1].y * k} />
        ))}
        {near.map((n) => (
            <g
              key={n.a.hex}
              className={`scope__ac scope__ac--${n.kind}${n.a.hex === hover ? ' is-on' : ''}`}
              transform={`translate(${(n.x * k).toFixed(1)} ${(-n.y * k).toFixed(1)})`}
              onClick={() => open(n.a)}
              onPointerEnter={() => setHover(n.a.hex)}
              onPointerLeave={() => setHover((h) => (h === n.a.hex ? null : h))}
            >
              <circle className="scope__hit" r="7" />
              <path d="M0 -4 L3 3.2 L0 1.6 L-3 3.2 Z" transform={`rotate(${n.track.toFixed(0)})`} />
            </g>
        ))}
        {tip && <ScopeTip n={tip} k={k} />}
      </svg>
      <p className="scope__legend label">
        <span className="scope__key scope__key--arr">Arriving</span>
        <span className="scope__key scope__key--dep">Departing</span>
        <span className="scope__key scope__key--other">Other traffic</span>
      </p>
    </section>
  )
}

function ScopeTip({ n, k }: { n: Board['near'][number]; k: number }) {
  const name = n.a.callsign || n.a.reg || n.a.hex.toUpperCase()
  const sub = [distance(n.nm), n.aglFt ? length(n.aglFt) : ''].filter(Boolean).join(' · ')
  const x = n.x * k
  const y = -n.y * k
  // a small card beside the aircraft, on the side with room
  const w = Math.max(name.length * 4.1, sub.length * 3.1) + 10
  const left = x > 40
  const tx = left ? x - 8 - w : x + 8
  const ty = Math.max(-108, Math.min(86, y - 11))
  return (
    <g className="scope__tip" transform={`translate(${tx.toFixed(1)} ${ty.toFixed(1)})`}>
      <rect width={w} height="21" rx="4" />
      <text x="5" y="8.5">
        {name}
      </text>
      <text x="5" y="16.5" className="scope__tip-sub">
        {sub}
      </text>
    </g>
  )
}

/* ---------------- runways ---------------- */

/** the runways under the weather: which end is in use, and the wind along and across it */
function Runways({ runways, inUse, metar }: { runways: Runway[] | undefined; inUse: InUse; metar: Metar | null | undefined }) {
  if (!runways?.length) return null
  const w = metar && typeof metar.windDir === 'number' && metar.windKt ? { dir: metar.windDir, kt: metar.windKt } : null
  const used = [...inUse.ends].sort()
  const names = used.join(' and ')
  const why =
    inUse.why === 'traffic'
      ? `${names} in use: aircraft are lined up on ${used.length > 1 ? 'them' : 'it'}.`
      : inUse.why === 'wind'
        ? `${names} most likely: into the wind, no aircraft lined up just now.`
        : inUse.why === 'calm'
          ? 'Light wind and no aircraft lined up: either direction.'
          : 'No aircraft lined up and no weather report.'
  // the wind along and across the runway in use (parallel runways share it)
  const first = runways.flatMap((r) => r.ends).find((e) => inUse.ends.has(e.ident))
  const c = first && w ? windOn(first.hdg, w.dir, w.kt) : null
  const side = c && Math.abs(c.cross) >= 1 ? ` from the ${c.cross > 0 ? 'right' : 'left'}` : ''
  return (
    <section className="card__group">
      <h3 className="card__sec label">{runways.length === 1 ? 'Runway' : `Runways · ${runways.length}`}</h3>
      <dl className="rows">
        {runways.map((r) => (
          <div key={r.ends[0].ident}>
            <dt className="code rwy__idents">
              {r.ends.map((e, i) => (
                <span key={e.ident}>
                  {i > 0 && <span className="rwy__slash"> / </span>}
                  <span className={inUse.ends.has(e.ident) ? 'rwy__on' : undefined} title={inUse.ends.has(e.ident) ? 'In use' : undefined}>
                    {e.ident}
                  </span>
                </span>
              ))}
            </dt>
            <dd className="num">
              {length(r.lengthFt)}
              {SURFACE[r.surface] && <span className="card__muted card__after">{SURFACE[r.surface]}</span>}
            </dd>
          </div>
        ))}
      </dl>
      <p className="rwy__why label">
        {why}
        {c && (
          <>
            {' '}
            {c.head >= 0 ? 'Headwind' : 'Tailwind'} {wind(Math.abs(c.head))}, crosswind {wind(Math.abs(c.cross))}
            {side}.
          </>
        )}
      </p>
    </section>
  )
}

/* ---------------- forecast ---------------- */

const WX: Record<string, string> = {
  RA: 'rain', SN: 'snow', DZ: 'drizzle', SHRA: 'showers', SHSN: 'snow showers', TS: 'thunderstorm', TSRA: 'thunderstorm with rain',
  FG: 'fog', BR: 'mist', HZ: 'haze', FZRA: 'freezing rain', FZDZ: 'freezing drizzle', RASN: 'rain and snow', SHRASN: 'rain and snow showers',
  GR: 'hail', GS: 'small hail', SG: 'snow grains', PL: 'ice pellets', BCFG: 'fog patches', MIFG: 'shallow fog', VCSH: 'showers nearby', VCTS: 'thunder nearby',
}

const weatherText = (s: string) =>
  s
    .split(' ')
    .map((t) => {
      const m = /^([-+]?)(.+)$/.exec(t)!
      const what = WX[m[2]] ?? m[2]
      return m[1] === '-' ? `light ${what}` : m[1] === '+' ? `heavy ${what}` : what
    })
    .join(', ')

const CHANGE: Record<string, string> = { BECMG: 'Becoming', TEMPO: 'At times', FM: 'From', PROB: 'Chance' }

function hours(from: number, to: number) {
  const day = (t: number) => new Date(t * 1000).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' })
  const hh = (t: number) => new Date(t * 1000).toISOString().slice(11, 13)
  const today = day(Date.now() / 1000)
  const a = `${day(from) === today ? '' : `${day(from)} `}${hh(from)}`
  if (day(to) === day(from)) return `${a}–${hh(to)}Z`
  return `${a}Z – ${day(to)} ${hh(to)}Z`
}

const until = (t: number) => `${new Date(t * 1000).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' })} ${new Date(t * 1000).toISOString().slice(11, 13)}Z`

function partText(p: TafPart) {
  const bits: string[] = []
  if (p.windKt != null) bits.push(p.windKt === 0 ? 'calm' : `${p.windDir === 'VRB' ? 'variable' : `${String(p.windDir).padStart(3, '0')}°`} ${wind(p.windKt)}${p.gustKt ? `, gusts ${wind(p.gustKt)}` : ''}`)
  if (p.visibility) bits.push(visibility(p.visibility))
  if (p.weather) bits.push(weatherText(p.weather))
  const clouds = p.clouds.filter((c) => CLOUDS[c.cover])
  if (clouds.length) bits.push(clouds.map((c) => `${CLOUDS[c.cover].toLowerCase()}${c.baseFt != null ? ` ${length(c.baseFt)}` : ''}`).join(', '))
  return bits.join(' · ')
}

function Forecast({ taf }: { taf: Taf | null | undefined }) {
  useNow(60_000)
  const [raw, setRaw] = useState(false)
  if (taf === undefined) return null
  if (!taf) return null
  const now = Date.now() / 1000
  // what is still ahead, the base forecast first
  const parts = taf.parts.filter((p) => p.to > now).slice(0, 8)
  return (
    <section className="card__group forecast">
      <h3 className="card__sec label">
        Forecast
        <span className="card__sec-end">until {until(taf.to)}</span>
      </h3>
      <dl className="rows">
        {parts.map((p, i) => (
          <div key={i}>
            <dt className="num">{hours(Math.max(p.from, now - 3599), p.to)}</dt>
            <dd>
              {p.change && <span className="forecast__change">{p.change === 'PROB' ? `${p.probability}% chance` : (CHANGE[p.change] ?? p.change)}</span>}
              {partText(p) || '–'}
            </dd>
          </div>
        ))}
      </dl>
      <button className="forecast__raw label" type="button" onClick={() => setRaw((v) => !v)} aria-expanded={raw}>
        {raw ? 'Hide the report' : 'The report as issued'}
      </button>
      {raw && <p className="metar code">{taf.raw}</p>}
    </section>
  )
}
