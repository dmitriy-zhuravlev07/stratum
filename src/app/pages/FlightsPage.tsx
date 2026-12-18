import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { type Live, type TablePage, type TableSort, airlineOf } from '../../data/protocol'
import { type Units, age, altitudeParts, group, speedParts } from '../../data/format'
import { type Airlines, loadAirlines } from '../../data/airlines'
import { engine } from '../engine'
import { NO_DATA, useApp, useNoData } from '../store'
import { Filters } from '../Filters'
import { Icon, useEdgeFadeRef } from '../ui/kit'
import { ToTop } from './ToTop'

/*
 * Flights: everything in the data as one table. The worker filters (the map's filters), searches
 * and sorts all of it and hands back only the rows in view, so ~10,000 aircraft scroll as lightly
 * as fifty. The window is asked for again after every data update: the rows on screen are live.
 * A row opens the flight on the map.
 */

/** a row's height: on a phone a row is a card with every value labelled (and 8 px between cards) */
const PHONE = matchMedia('(max-width: 640px)')
const rowHeight = () => (PHONE.matches ? 168 : 48)
const OVERSCAN = 16

/** the unit sits in the head, not in every cell: the numbers line up under it and read as a column */
const COLUMNS: { key: TableSort; label: string; num?: boolean; title?: string; unit?: (u: Units) => string }[] = [
  { key: 'flight', label: 'Flight' },
  { key: 'type', label: 'Type' },
  { key: 'reg', label: 'Registration' },
  { key: 'alt', label: 'Altitude', num: true, unit: (u) => (u === 'metric' ? 'm' : 'ft') },
  { key: 'speed', label: 'Speed', num: true, title: 'Ground speed', unit: (u) => (u === 'metric' ? 'km/h' : u === 'imperial' ? 'mph' : 'kt') },
  { key: 'vrate', label: 'Vertical', num: true, title: 'Vertical speed', unit: (u) => (u === 'metric' ? 'm/s' : 'ft/min') },
  { key: 'squawk', label: 'Squawk', num: true },
  { key: 'seen', label: 'Seen', num: true, title: 'Age of the last position' },
]

/** sensible first direction per column: biggest numbers and newest first */
const FIRST_DIR: Record<TableSort, 1 | -1> = { flight: 1, type: 1, reg: 1, alt: -1, speed: -1, vrate: -1, squawk: 1, seen: 1 }

const EMPTY: TablePage = { total: 0, all: 0, offset: 0, rows: [] }

export function FlightsPage() {
  const down = useNoData()
  const status = useApp((s) => s.status)
  const filter = useApp((s) => s.filter)
  const units = useApp((s) => s.settings.units)
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<{ key: TableSort; dir: 1 | -1 }>({ key: 'alt', dir: -1 })
  const headFade = useEdgeFadeRef(true)
  const [data, setData] = useState<TablePage>(EMPTY)
  const [ROW, setRow] = useState(rowHeight)
  useEffect(() => {
    const change = () => setRow(rowHeight())
    PHONE.addEventListener('change', change)
    return () => PHONE.removeEventListener('change', change)
  }, [])
  const [loaded, setLoaded] = useState(false)
  const [airlines, setAirlines] = useState<Airlines | null>(null)
  const body = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  const ask = useRef(0)
  const want = useRef({ offset: 0, limit: 60 })
  /** the rows on screen and the window last asked for: a new window is asked for once the first
   *  leaves the second (comparing against the last scroll frame would let small steps add up) */
  const view = useRef({ first: 0, count: 0 })
  const asked = useRef({ offset: 0, limit: 0 })

  useEffect(() => void loadAirlines().then(setAirlines, () => {}), [])

  // the column heads pin right under the bar, whose height grows when the chips wrap
  useLayoutEffect(() => {
    const el = bar.current!
    const ro = new ResizeObserver(() => el.parentElement!.style.setProperty('--bar-h', `${el.offsetHeight}px`))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // which rows are on screen: the page scrolls, the table body is somewhere inside it
  const measure = useCallback(() => {
    const el = body.current
    if (!el) return
    const scroller = el.closest('.page') as HTMLElement
    const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top
    const first = Math.floor(Math.max(0, -top) / ROW)
    const count = Math.ceil(scroller.clientHeight / ROW)
    view.current = { first, count }
    want.current = { offset: Math.max(0, first - OVERSCAN), limit: count + OVERSCAN * 2 }
  }, [ROW])

  const fetchRows = useCallback(() => {
    const feed = engine()?.feed
    if (!feed) return
    measure()
    const id = ++ask.current
    asked.current = want.current
    feed.table({ q, sort: sort.key, dir: sort.dir, ...want.current }).then((page) => {
      if (id !== ask.current) return // a newer question is on its way
      setData(page)
      setLoaded(true)
    })
  }, [q, sort, measure])

  // again after every data update, filter change, search or sort
  useEffect(fetchRows, [fetchRows, status, filter])

  // and while scrolling, once per frame
  useLayoutEffect(() => {
    const scroller = body.current?.closest('.page') as HTMLElement | null
    if (!scroller) return
    let frame = 0
    const onScroll = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        measure()
        // ask again once the rows on screen come near the edge of the window last asked for
        const { first, count } = view.current
        const { offset, limit } = asked.current
        const margin = OVERSCAN / 2
        if ((first - margin < offset && offset > 0) || first + count + margin > offset + limit) fetchRows()
      })
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    addEventListener('resize', onScroll)
    return () => {
      scroller.removeEventListener('scroll', onScroll)
      removeEventListener('resize', onScroll)
      cancelAnimationFrame(frame)
    }
  }, [measure, fetchRows])

  const sortBy = (key: TableSort) => setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: FIRST_DIR[key] }))

  const open = (a: Live) => {
    useApp.getState().setPage('map')
    engine()?.showFlight(a)
  }

  const nowS = Date.now() / 1000


  return (
    <main className="page page--wide">
      <div className="page__inner" data-units={units}>
        <header className="page__head">
          <div>
            <h1 className="page__title">Flights</h1>
            <p className="page__sub label">
              {loaded && data.all > 0 ? (
                <>
                  {data.total !== data.all ? (
                    <>
                      <span className="num">{group(data.total)}</span> of <span className="num">{group(data.all)}</span> aircraft
                    </>
                  ) : (
                    <>
                      <span className="num">{group(data.all)}</span> aircraft in the data
                    </>
                  )}{' '}
                  · updated every few seconds
                </>
              ) : down ? (
                'No positions coming in'
              ) : (
                'Loading the picture…'
              )}
            </p>
          </div>
        </header>

        {/* search and filters stay in reach while the table scrolls */}
        <div className="page__bar" ref={bar}>
          <Filters inline />
          <label className="field search__field page__search">
            <Icon name="search" sm />
            <input
              className="search__input"
              type="search"
              placeholder="Callsign, registration, hex or type"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              aria-label="Search the table"
            />
          </label>
        </div>

        {!(loaded && data.all > 0) && <div className="ftable__wait label">{down ? NO_DATA : 'Waiting for the first positions…'}</div>}

        <div className="ftable" role="table" aria-label="Aircraft" aria-rowcount={data.total}>
          <div className="ftable__head" role="row" ref={headFade}>
            {COLUMNS.map((c) => (
              <span key={c.key} role="columnheader" aria-sort={sort.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
                <button className={`ftable__sort${c.num ? ' ftable__sort--num' : ''}`} type="button" title={c.title} onClick={() => sortBy(c.key)} data-on={sort.key === c.key || undefined}>
                  {c.label}
                  {c.unit && <span className="ftable__hunit">{c.unit(units)}</span>}
                  <Icon name="caret" sm className={`ftable__dir${sort.dir === 1 ? ' ftable__dir--up' : ''}`} />
                </button>
              </span>
            ))}
          </div>

          <div className="ftable__body" ref={body} style={{ height: data.total * ROW }} role="rowgroup">
            {data.rows.map((a, i) => (
              <Row key={a.hex} a={a} top={(data.offset + i) * ROW} airline={airlines?.byIcao.get(airlineOf(a.callsign))?.name} nowS={nowS} onOpen={open} />
            ))}
          </div>

          {loaded && data.all > 0 && data.total === 0 && (
            <div className="ftable__empty">
              <p>{q ? `Nothing matches “${q}”.` : 'No aircraft match these filters.'}</p>
              <button
                className="btn btn--quiet btn--sm"
                type="button"
                onClick={() => {
                  setQ('')
                  useApp.getState().resetFilter()
                }}
              >
                Clear search and filters
              </button>
            </div>
          )}
        </div>
      </div>
      <ToTop />
    </main>
  )
}

function Row({ a, top, airline, nowS, onOpen }: { a: Live; top: number; airline?: string; nowS: number; onOpen: (a: Live) => void }) {
  const alt = altitudeParts(a.altFt, a.onGround)
  const spd = speedParts(a.speedKt)
  const title = a.callsign || a.reg || a.hex.toUpperCase()
  // the labels and units show only on a phone, where a row is a card and has no column heads
  const metric = useApp.getState().settings.units === 'metric'
  return (
    <button className="ftable__row" type="button" role="row" style={{ transform: `translateY(${top}px)` }} onClick={() => onOpen(a)} data-emergency={a.emergency || undefined}>
      <span className="ftable__flight" role="cell">
        <span className="code">
          {a.emergency && <span className="ftable__alarm" aria-label="Emergency" />}
          {title}
        </span>
        <span className="ftable__muted">{airline ?? (a.callsign ? '' : 'No callsign')}</span>
      </span>
      <span className="code" role="cell" data-l="Type">
        {a.type || <span className="ftable__muted">–</span>}
      </span>
      <span role="cell" data-l="Registration">
        {a.reg || <span className="ftable__muted">–</span>}
      </span>
      <span className="num ftable__num" role="cell" data-l="Altitude" data-u={alt.unit}>
        {a.onGround ? <span className="ftable__muted">Ground</span> : a.altFt == null ? <span className="ftable__muted">–</span> : alt.value}
      </span>
      <span className="num ftable__num" role="cell" data-l="Speed" data-u={spd.unit}>
        {a.speedKt == null ? <span className="ftable__muted">–</span> : spd.value}
      </span>
      <span className="num ftable__num" role="cell" data-l="Vertical" data-u={metric ? 'm/s' : 'ft/min'}>
        <Vertical a={a} />
      </span>
      <span className={`num ftable__num code${a.emergency ? ' ftable__red' : ''}`} role="cell" data-l="Squawk">
        {a.squawk || <span className="ftable__muted">–</span>}
      </span>
      <span className="num ftable__num ftable__muted" role="cell" data-u="ago">
        {age(nowS - a.fixEpoch)}
      </span>
    </button>
  )
}

/** a small arrow and the rate, so climbing and descending read at a glance down the column */
function Vertical({ a }: { a: Live }) {
  const fpm = a.vRateFpm
  if (a.onGround || fpm == null) return <span className="ftable__muted">–</span>
  if (Math.abs(fpm) < 64) return <span className="ftable__muted">Level</span>
  const metric = useApp.getState().settings.units === 'metric'
  const v = metric ? (Math.abs(fpm) * 0.00508).toFixed(1) : group(Math.round(Math.abs(fpm) / 50) * 50)
  return (
    <>
      <Icon name="up" sm className={`ftable__vs${fpm < 0 ? ' ftable__vs--down' : ''}`} />
      {v}
    </>
  )
}
