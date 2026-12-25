import { useEffect, useMemo, useState } from 'react'
import { group } from '../../data/format'
import { flagUrl } from '../../data/lookups'
import { BUSY_FT, BUSY_NM, type Busy } from '../../data/protocol'
import type { Airport } from '../../map/context'
import { cityOf, engine } from '../engine'
import { NO_DATA, useApp, useNoData } from '../store'
import { Icon, SecEnd, Segmented, useEdgeFadeRef } from '../ui/kit'
import { ToTop } from './ToTop'

/*
 * Airports: the busiest right now by live traffic (counted in the feed worker around each large
 * airport, every aircraft for the nearest one), then the whole OurAirports catalogue with a search, a size filter and sorting.
 * Every row opens the airport's page.
 */

const REFRESH_MS = 15_000
const BUSY_ROWS = 10
const PAGE = 50
const SIZE = ['Large', 'Medium', 'Small']

type Size = 'all' | '0' | '1' | '2'
type Sort = 'rank' | 'name' | 'place' | 'runways' | 'longest' | 'elev'

const fold = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** sent to the worker once: it keeps the list */
let airportsSent = false

export function AirportsPage() {
  const units = useApp((s) => s.settings.units)
  const [all, setAll] = useState<Airport[] | null>(null)
  const [busy, setBusy] = useState<Busy[] | null>(null)

  useEffect(() => {
    let live = true
    let t = 0
    const load = async () => {
      const e = engine()
      if (!e) return void (t = window.setTimeout(load, 100))
      const list = await e.allAirports()
      if (!live) return
      setAll(list)
      const ranked = list.filter((a) => a.size === 0).map((a) => [a.icao, a.lat, a.lon, a.elevFt ?? 0] as [string, number, number, number])
      const b = await e.feed.busiest(airportsSent ? undefined : ranked)
      airportsSent = true
      if (!live) return
      setBusy(b)
      t = window.setTimeout(load, b.length ? REFRESH_MS : 2000)
    }
    load()
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [])

  const byIcao = useMemo(() => new Map((all ?? []).map((a) => [a.icao, a])), [all])
  const open = (icao: string) => useApp.getState().openAirport(icao)

  return (
    <main className="page page--wide">
      <div className="page__inner" data-units={units}>
        <header className="page__head">
          <div>
            <h1 className="page__title">Airports</h1>
            <p className="page__sub label">{all ? `${group(all.length)} airports from OurAirports · traffic from the live data` : 'Loading the catalogue…'}</p>
          </div>
        </header>

        <Busiest busy={busy} byIcao={byIcao} onOpen={open} />
        {all && <Catalogue all={all} onOpen={open} units={units} />}
      </div>
      <ToTop />
    </main>
  )
}

/* ---------------- busiest right now ---------------- */

function Busiest({ busy, byIcao, onOpen }: { busy: Busy[] | null; byIcao: Map<string, Airport>; onOpen: (icao: string) => void }) {
  const down = useNoData()
  const rows = (busy ?? []).filter((b) => byIcao.has(b.icao)).slice(0, BUSY_ROWS)
  const max = Math.max(1, ...rows.map((b) => b.air))
  return (
    <section className="apanel board apspage__busy">
      <h2 className="card__sec label">
        Busiest right now
        <SecEnd short={<>aircraft within {BUSY_NM} nm</>}>
          aircraft within {BUSY_NM} nm, below {group(BUSY_FT)} ft above the field
        </SecEnd>
      </h2>
      {!rows.length ? (
        <p className="board__empty label">{down ? NO_DATA : busy ? 'No traffic near the large airports in the current picture yet.' : 'Counting the traffic around each airport…'}</p>
      ) : (
        <div className="board__table" role="table" aria-label="Busiest airports right now">
          <div className="board__row board__row--head" role="row">
            <span role="columnheader">Airport</span>
            <span role="columnheader">Place</span>
            <span role="columnheader" className="board__num">
              In the air nearby
            </span>
            <span role="columnheader" className="board__num">
              Arriving
            </span>
            <span role="columnheader" className="board__num">
              Departing
            </span>
            <span role="columnheader" className="board__num">
              On the ground
            </span>
          </div>
          {rows.map((b, i) => {
            const ap = byIcao.get(b.icao)!
            return (
              <button key={b.icao} className="board__row" type="button" role="row" onClick={() => onOpen(ap.icao)} title={`Open ${ap.name}`}>
                <span role="cell" className="board__flight">
                  <span className="apspage__rank num">{i + 1}</span>
                  <span className="apspage__name">{ap.name}</span>
                  <span className="board__muted code">{ap.iata || ap.icao}</span>
                </span>
                <span role="cell" className="board__place">
                  <Place ap={ap} />
                </span>
                <span role="cell" className="apspage__air" data-l="In the air">
                  <span className="apspage__meter" style={{ '--p': b.air / max } as React.CSSProperties} />
                  <span className="num">{group(b.air)}</span>
                </span>
                <span role="cell" className="board__num num" data-l="Arriving">
                  {group(b.arriving)}
                </span>
                <span role="cell" className="board__num num" data-l="Departing">
                  {group(b.departing)}
                </span>
                <span role="cell" className="board__num num" data-l="On ground">
                  {b.ground ? group(b.ground) : <span className="board__muted">–</span>}
                </span>
              </button>
            )
          })}
        </div>
      )}
      <p className="label apspage__note">On the ground is what receivers near the airport hear: many aircraft on the ground are out of their reach.</p>
    </section>
  )
}

function Place({ ap }: { ap: Airport }) {
  const city = cityOf(ap.city)
  return (
    <>
      {flagUrl(ap.cc) && <img className="flag" src={flagUrl(ap.cc)} alt="" />}
      <span className="apspage__city">{city || ap.country}</span>
      {city && <span className="board__muted">{ap.country}</span>}
    </>
  )
}

/* ---------------- the catalogue ---------------- */

function Catalogue({ all, onOpen, units }: { all: Airport[]; onOpen: (icao: string) => void; units: string }) {
  const [q, setQ] = useState('')
  const [size, setSize] = useState<Size>('all')
  const [sort, setSort] = useState<{ key: Sort; dir: 1 | -1 }>({ key: 'rank', dir: 1 })
  const headFade = useEdgeFadeRef(true)
  const [shown, setShown] = useState(PAGE)
  const text = useMemo(() => all.map((a) => fold(`${a.name} ${a.city} ${a.country} ${a.iata} ${a.icao}`)), [all])
  const metric = units === 'metric'
  const len = (ft: number) => group(metric ? ft * 0.3048 : ft)
  const unit = metric ? 'm' : 'ft'

  const rows = useMemo(() => {
    const words = fold(q.trim()).split(/\s+/).filter(Boolean)
    const code = q.trim().toUpperCase()
    let list = all.filter((a, i) => (size === 'all' || String(a.size) === size) && words.every((w) => text[i].includes(w)))
    // an exact code first, whatever the sort
    const exact = code.length >= 3 ? list.filter((a) => a.iata === code || a.icao === code) : []
    if (exact.length) list = [...exact, ...list.filter((a) => !exact.includes(a))]
    if (sort.key === 'rank') return sort.dir === 1 ? list : [...list].reverse()
    const by: Record<Exclude<Sort, 'rank'>, (a: Airport) => string | number | null> = {
      name: (a) => a.name,
      place: (a) => `${a.country} ${cityOf(a.city)}`,
      runways: (a) => a.runways || null,
      longest: (a) => a.longestFt || null,
      elev: (a) => a.elevFt,
    }
    const f = by[sort.key]
    return [...list].sort((x, y) => {
      if (exact.includes(x) !== exact.includes(y)) return exact.includes(x) ? -1 : 1
      const a = f(x)
      const b = f(y)
      if (a == null || b == null) return a == null && b == null ? 0 : a == null ? 1 : -1
      return (typeof a === 'number' ? a - (b as number) : a.localeCompare(b as string)) * sort.dir
    })
  }, [all, text, q, size, sort])

  useEffect(() => setShown(PAGE), [q, size, sort])

  const cols: { key: Sort; label: string; num?: boolean; unit?: string }[] = [
    { key: 'name', label: 'Airport' },
    { key: 'place', label: 'Place' },
    { key: 'runways', label: 'Runways', num: true },
    { key: 'longest', label: 'Longest', num: true, unit },
    { key: 'elev', label: 'Elevation', num: true, unit },
  ]
  const sortBy = (key: Sort) => setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === 'name' || key === 'place' ? 1 : -1 }))
  const narrowed = size !== 'all' || q.trim() !== ''

  return (
    <section className="apanel board board--sticky apspage__all">
      <h2 className="card__sec label">
        All airports
        {narrowed ? (
          <span className="card__sec-end alpage__count" role="status">
            <span className="num">
              {group(rows.length)} of {group(all.length)}
            </span>
            <button
              className="card__link"
              type="button"
              onClick={() => {
                setQ('')
                setSize('all')
              }}
            >
              Reset
            </button>
          </span>
        ) : (
          <SecEnd short="most important first">the most important first, by size, scheduled service and runways</SecEnd>
        )}
      </h2>
      <div className="alpage__tools">
        <Segmented
          label="Airport size"
          value={size}
          options={[
            { value: 'all', label: 'All' },
            { value: '0', label: 'Large' },
            { value: '1', label: 'Medium' },
            { value: '2', label: 'Small' },
          ]}
          onChange={setSize}
        />
        <label className="field search__field page__search alpage__search">
          <Icon name="search" sm />
          <input className="search__input" type="search" placeholder="Name, city, country or code" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search airports" />
        </label>
      </div>
      <div className="board__table" role="table" aria-label="Airports" aria-rowcount={rows.length}>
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
        {rows.slice(0, shown).map((a) => (
          <button key={a.icao} className="board__row" type="button" role="row" onClick={() => onOpen(a.icao)}>
            <span role="cell" className="board__flight">
              <span className="apspage__name">{a.name}</span>
              <span className="board__muted code">{a.iata ? `${a.iata} · ${a.icao}` : a.icao}</span>
            </span>
            <span role="cell" className="board__place">
              <Place ap={a} />
            </span>
            <span role="cell" className="board__num num" data-l="Runways">
              {a.runways || <span className="board__muted">–</span>}
            </span>
            <span role="cell" className="board__num num" data-l="Longest" data-u={unit}>
              {a.longestFt ? len(a.longestFt) : <span className="board__muted">–</span>}
            </span>
            <span role="cell" className="board__num num" data-l="Elevation" data-u={unit}>
              {a.elevFt == null ? <span className="board__muted">–</span> : len(a.elevFt)}
            </span>
          </button>
        ))}
      </div>
      {!rows.length && <p className="board__empty label">No airport matches “{q.trim()}”{size !== 'all' ? ` among ${SIZE[Number(size)].toLowerCase()} airports` : ''}.</p>}
      {rows.length > shown && (
        <button className="btn btn--quiet btn--sm board__more" type="button" onClick={() => setShown((n) => n + PAGE)}>
          Show {group(Math.min(PAGE, rows.length - shown))} more · {group(rows.length - shown)} left
        </button>
      )}
    </section>
  )
}
