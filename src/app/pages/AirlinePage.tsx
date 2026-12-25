import { useEffect, useMemo, useRef, useState } from 'react'
import { type Airline, loadAirlines } from '../../data/airlines'
import { typeName } from '../../data/aircraftTypes'
import { codeOfCountry } from '../../data/countries'
import { altitudeParts, group, speedParts } from '../../data/format'
import { aircraftInfo, flagUrl } from '../../data/lookups'
import type { Live } from '../../data/protocol'
import { type Route, routeFits, routeFor } from '../../map/selection'
import { cityOf, engine } from '../engine'
import { Figure } from '../Panel'
import { useApp, useNoData } from '../store'
import { Check } from '../Filters'
import { Icon, Popover, SecEnd, Segmented, useEdgeFadeRef } from '../ui/kit'
import { Ranked } from './InsightsPage'
import { ToTop } from './ToTop'
import { Back } from './Back'

/*
 * An airline right now: its aircraft in the air and their share of all traffic, the fleet types
 * flying, the airports its flights connect, and the flights themselves with their routes. The
 * world picture has callsigns but no types or routes: those are looked up in adsbdb a few at a
 * time (types only where the live data has none), and the page says how many are known so far.
 */

const REFRESH_MS = 15_000
const LOOKUP_CAP = 150 // aircraft looked up per visit: enough for the picture, kind to adsbdb
const ROWS = 20

type Sort = 'flight' | 'type' | 'route' | 'alt' | 'speed'
type Phase = 'all' | 'climb' | 'level' | 'descent'

/** climbing or descending faster than this (ft/min) counts as such; anything gentler is level */
const LEVEL_FPM = 400
const phaseOf = (a: Live): Phase => (a.vRateFpm == null ? 'level' : a.vRateFpm > LEVEL_FPM ? 'climb' : a.vRateFpm < -LEVEL_FPM ? 'descent' : 'level')

/** its flights as a share of everything in the air: "0.6%", "12%" */
function share(n: number, of: number) {
  if (!of) return { value: '–', unit: '' }
  const p = (n / of) * 100
  return { value: String(Number(p.toFixed(p >= 10 ? 0 : p >= 1 ? 1 : 2))), unit: '%' }
}

export function AirlinePage() {
  const code = useApp((s) => s.pageIcao)
  if (!code) return null
  return <AirlineView key={code} code={code} />
}

function AirlineView({ code }: { code: string }) {
  const down = useNoData()
  useApp((s) => s.settings.units)
  const [al, setAl] = useState<Airline | null | undefined>(undefined)
  const [list, setList] = useState<Live[] | null>(null)
  const [worldAir, setWorldAir] = useState(0)
  const [routes, setRoutes] = useState<Map<string, Route | null>>(new Map())
  const [types, setTypes] = useState<Map<string, string>>(new Map())

  useEffect(() => {
    void loadAirlines().then(
      (a) => setAl(a.byIcao.get(code) ?? null),
      () => setAl(null),
    )
  }, [code])

  useEffect(() => {
    let on = true
    let t = 0
    const load = async () => {
      const e = engine()
      if (!e) return void (t = window.setTimeout(load, 100))
      // the query loads the world picture when it is missing: count the world after it. A failed
      // round is tried again soon; the page never stops asking
      try {
        const l = await e.feed.query({ airline: code })
        const ins = await e.feed.insights()
        if (!on) return
        setList(l)
        setWorldAir(ins.air)
        t = window.setTimeout(load, REFRESH_MS)
      } catch {
        if (on) t = window.setTimeout(load, 3000)
      }
    }
    load()
    return () => {
      on = false
      clearTimeout(t)
    }
  }, [code])

  const air = useMemo(() => (list ?? []).filter((a) => !a.onGround), [list])
  const ground = (list?.length ?? 0) - air.length

  // routes and types from adsbdb, three at a time, flights in the air first. The results wait in
  // a buffer that outlives the refreshes and reach the page at most once a second.
  const asked = useRef(new Set<string>())
  const queue = useRef<(() => Promise<void>)[]>([])
  const running = useRef(0)
  const sink = useRef({ routes: [] as [string, Route | null][], types: [] as [string, string][], timer: 0, alive: true })
  useEffect(() => {
    const s = sink.current
    s.alive = true
    // the queue stays: a remount (React's development check does one) carries on with it
    return () => {
      s.alive = false
      clearTimeout(s.timer)
      s.timer = 0
    }
  }, [])
  useEffect(() => {
    const s = sink.current
    const later = () => {
      if (s.timer) return
      s.timer = window.setTimeout(() => {
        s.timer = 0
        if (!s.alive) return
        const r = s.routes.splice(0)
        const t = s.types.splice(0)
        if (r.length) setRoutes((m) => new Map([...m, ...r]))
        if (t.length) setTypes((m) => new Map([...m, ...t]))
      }, 1000)
    }
    const pump = () => {
      while (running.current < 3 && queue.current.length) {
        const job = queue.current.shift()!
        running.current++
        job().finally(() => {
          running.current--
          if (s.alive) pump()
        })
      }
    }
    for (const a of [...air, ...(list ?? []).filter((x) => x.onGround)]) {
      if (asked.current.size >= LOOKUP_CAP) break
      if (asked.current.has(a.hex)) continue
      asked.current.add(a.hex)
      queue.current.push(async () => {
        const [route, info] = await Promise.all([a.callsign ? routeFor(a.callsign) : null, a.type ? null : aircraftInfo(a.hex)])
        if (a.callsign) s.routes.push([a.callsign, route])
        if (info?.icaoType) s.types.push([a.hex, info.icaoType])
        later()
      })
    }
    pump()
    // results that came in while the page was away
    if (s.routes.length || s.types.length) later()
  }, [air, list])

  useEffect(() => {
    if (al) document.title = `${al.name} — Stratum`
    else if (al === null) document.title = `${code} — Stratum`
  }, [al, code])

  const typeOf = (a: Live) => a.type || types.get(a.hex) || ''
  const routeOf = (a: Live) => {
    const r = routes.get(a.callsign)
    return r && routeFits(r, a) ? r : null
  }

  if (al === null && list && !list.length)
    return (
      <main className="page">
        <div className="page__inner">
          <h1 className="page__title">No airline {code}</h1>
          <p className="page__lead">Stratum doesn’t know this airline code, and no flight in the air uses it.</p>
          <button className="btn btn--quiet" type="button" onClick={() => useApp.getState().setPage('insights')}>
            Airlines in the air now
          </button>
        </div>
      </main>
    )

  const cc = al ? codeOfCountry(al.country) : ''
  const showOnMap = () => {
    useApp.getState().setPage('map')
    void engine()?.showAirline(code)
  }

  // the fleet flying: types where known
  const typed = air.filter((a) => typeOf(a))
  const fleet = new Map<string, number>()
  for (const a of typed) fleet.set(typeOf(a), (fleet.get(typeOf(a)) ?? 0) + 1)
  // the airports its flights in the air connect
  const routed = air.map((a) => ({ a, r: routeOf(a) })).filter((x) => x.r)
  const hubs = new Map<string, { ap: Route['from']; n: number }>()
  for (const { r } of routed)
    for (const ap of [r!.from, r!.to]) {
      const h = hubs.get(ap.icao) ?? { ap, n: 0 }
      h.n++
      hubs.set(ap.icao, h)
    }
  const looked = air.filter((a) => !a.callsign || routes.has(a.callsign)).length

  return (
    <main className="page page--wide">
      <div className="page__inner">
        <Back up="flights" />
        <header className="page__head apage__head">
          <div>
            <p className="apage__codes code">
              {al?.iata && <span>{al.iata}</span>}
              <span className={al?.iata ? 'apage__icao' : ''}>{code}</span>
            </p>
            <h1 className="page__title">{al?.name ?? code}</h1>
            <p className="page__sub label apage__place">
              {flagUrl(cc) && <img className="flag" src={flagUrl(cc)} alt="" />}
              {[al?.country, al?.callsign ? `radio callsign ${al.callsign.charAt(0) + al.callsign.slice(1).toLowerCase()}` : ''].filter(Boolean).join(' · ') ||
                (al === undefined ? 'Looking it up…' : 'Not in the airline list Stratum has')}
            </p>
          </div>
          <div className="apage__actions">
            <button className="btn btn--quiet btn--sm" type="button" onClick={showOnMap} disabled={!list?.length}>
              <Icon name="map" sm />
              Show on the map
            </button>
          </div>
        </header>

        {list === null ? (
          <p className="label ins__wait">Finding its flights…</p>
        ) : (
          <>
            <div className="figures apage__figures ins__figures">
              <Figure label="In the air" parts={{ value: group(air.length), unit: '' }} />
              <Figure label="On the ground" parts={{ value: group(ground), unit: '' }} />
              <Figure label="Share of all traffic" parts={share(air.length, worldAir)} />
              <Figure label="Types flying" parts={{ value: typed.length ? group(fleet.size) : '–', unit: '' }} />
            </div>

            {!air.length ? (
              <section className="apanel">
                <p className="acpage__state">{down ? 'No live data' : 'None of its aircraft are in the air right now'}</p>
                <p className="label acpage__why">
                  {down
                    ? 'The position sources are not answering. The page fills in as soon as they do.'
                    : 'The page fills in as soon as one of its flights appears in the live data. Smaller and seasonal airlines can be quiet for hours.'}
                </p>
              </section>
            ) : (
              <>
                <div className="ins__grid alpage__grid">
                  <Ranked
                    title="Fleet in the air"
                    end={typed.length < air.length ? `${group(typed.length)} of ${group(air.length)} identified` : 'share of its flights'}
                    total={typed.length}
                    empty="Looking up the types…"
                    rows={[...fleet]
                      .sort((x, y) => y[1] - x[1])
                      .slice(0, 8)
                      .map(([t, n]) => ({ key: t, name: typeName.get(t) ?? t, code: typeName.has(t) ? t : undefined, n }))}
                  />
                  <Ranked
                    title="Airports it connects now"
                    end={routed.length ? `on ${group(routed.length)} routes known` : ''}
                    total={routed.length}
                    empty={looked < air.length ? 'Looking up the routes…' : 'No published routes for its flights'}
                    rows={[...hubs.values()]
                      .sort((x, y) => y.n - x.n)
                      .slice(0, 8)
                      .map(({ ap, n }) => ({
                        key: ap.icao,
                        name: cityOf(ap.city) || ap.name,
                        code: ap.iata || ap.icao,
                        n,
                        title: `Open ${ap.name}`,
                        onClick: () => useApp.getState().openAirport(ap.icao),
                      }))}
                  />
                </div>
                <Flights air={air} typeOf={typeOf} routeOf={routeOf} />
              </>
            )}
          </>
        )}
      </div>
      <ToTop />
    </main>
  )
}

/* ---------------- its flights ---------------- */

function Flights({ air, typeOf, routeOf }: { air: Live[]; typeOf: (a: Live) => string; routeOf: (a: Live) => Route | null }) {
  const [sort, setSort] = useState<{ key: Sort; dir: 1 | -1 }>({ key: 'flight', dir: 1 })
  const headFade = useEdgeFadeRef(true)
  const [all, setAll] = useState(false)
  const [q, setQ] = useState('')
  const [phase, setPhase] = useState<Phase>('all')
  const [picked, setPicked] = useState<string[]>([])
  const [typesOpen, setTypesOpen] = useState(false)
  const typeChip = useRef<HTMLDivElement>(null)

  // the types flying, most first, for the type menu
  const fleet = new Map<string, number>()
  for (const a of air) {
    const t = typeOf(a)
    if (t) fleet.set(t, (fleet.get(t) ?? 0) + 1)
  }
  const types = [...fleet].sort((x, y) => y[1] - x[1])

  // search: callsign, registration, type (code or name), either end of the route (code or city)
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const textOf = (a: Live) => {
    const t = typeOf(a)
    const r = routeOf(a)
    const ends = r ? [r.from, r.to].flatMap((p) => [p.iata, p.icao, cityOf(p.city), p.name]) : []
    return [a.callsign, a.reg, a.reg.replace(/-/g, ''), t, typeName.get(t) ?? '', ...ends].join(' ').toLowerCase()
  }
  const filtered = air.filter(
    (a) => (phase === 'all' || phaseOf(a) === phase) && (!picked.length || picked.includes(typeOf(a))) && (!words.length || words.every((w) => textOf(a).includes(w))),
  )
  const narrowed = phase !== 'all' || picked.length > 0 || words.length > 0
  const reset = () => {
    setQ('')
    setPhase('all')
    setPicked([])
  }
  const by: Record<Sort, (a: Live) => string | number | null> = {
    flight: (a) => a.callsign || null,
    type: (a) => typeOf(a) || null,
    route: (a) => {
      const r = routeOf(a)
      return r ? `${r.from.iata || r.from.icao}${r.to.iata || r.to.icao}` : null
    },
    alt: (a) => a.altFt,
    speed: (a) => a.speedKt,
  }
  const rows = [...filtered].sort((x, y) => {
    const a = by[sort.key](x)
    const b = by[sort.key](y)
    if (a == null || b == null) return a == null && b == null ? 0 : a == null ? 1 : -1
    return (typeof a === 'number' ? a - (b as number) : a.localeCompare(b as string)) * sort.dir || x.callsign.localeCompare(y.callsign)
  })
  const shown = all ? rows : rows.slice(0, ROWS)
  const cols: { key: Sort; label: string; num?: boolean; unit?: string }[] = [
    { key: 'flight', label: 'Flight' },
    { key: 'type', label: 'Type' },
    { key: 'route', label: 'Route' },
    { key: 'alt', label: 'Altitude', num: true, unit: altitudeParts(1000).unit },
    { key: 'speed', label: 'Speed', num: true, unit: speedParts(100).unit },
  ]
  const sortBy = (key: Sort) => setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === 'alt' || key === 'speed' ? -1 : 1 }))
  const open = (a: Live) => {
    useApp.getState().setPage('map')
    engine()?.showFlight(a)
  }
  return (
    <section className="apanel board board--sticky alpage__flights">
      <h2 className="card__sec label">
        Its flights in the air
        {/* filtered: how many of all, and the way back; otherwise a word on the routes */}
        {narrowed ? (
          <span className="card__sec-end alpage__count" role="status">
            <span className="num">
              {group(filtered.length)} of {group(air.length)}
            </span>
            <button className="card__link" type="button" onClick={reset}>
              Reset
            </button>
          </span>
        ) : (
          <SecEnd short="published routes">routes as published, where they fit</SecEnd>
        )}
      </h2>
      <div className="alpage__tools">
        <Segmented
          label="Phase of flight"
          value={phase}
          options={[
            { value: 'all', label: 'All' },
            { value: 'climb', label: 'Climbing' },
            { value: 'level', label: 'Level' },
            { value: 'descent', label: 'Descending' },
          ]}
          onChange={setPhase}
        />
        <div className="anchor" ref={typeChip}>
          {picked.length ? (
            <span className="chip chip--applied">
              <button className="chip__open" type="button" aria-expanded={typesOpen} onClick={() => setTypesOpen((v) => !v)}>
                <span className="chip__key">Type</span>
                <span className="num">{picked.length > 2 ? `${picked.slice(0, 2).join(', ')} +${picked.length - 2}` : picked.join(', ')}</span>
              </button>
              <button className="chip__clear" type="button" aria-label="Clear the type filter" onClick={() => setPicked([])}>
                <Icon name="close" sm />
              </button>
            </span>
          ) : (
            <button className="chip" type="button" aria-expanded={typesOpen} onClick={() => setTypesOpen((v) => !v)} disabled={!types.length}>
              <Icon name="plane" sm />
              Type
              <Icon name="caret" sm />
            </button>
          )}
          <Popover open={typesOpen} onClose={() => setTypesOpen(false)} anchor={typeChip} className="menu fpop" label="Aircraft type">
            <div className="fpage__list fpage__list--scroll">
              {types.map(([t, n]) => {
                const on = picked.includes(t)
                return (
                  <button key={t} className="pick" type="button" role="menuitemcheckbox" aria-checked={on} onClick={() => setPicked((p) => (on ? p.filter((x) => x !== t) : [...p, t]))}>
                    <Check on={on} />
                    <span className="pick__code code">{t}</span>
                    <span className="pick__name">{typeName.get(t) ?? ''}</span>
                    <span className="pick__n num">{group(n)}</span>
                  </button>
                )
              })}
            </div>
          </Popover>
        </div>
        <label className="field search__field page__search alpage__search">
          <Icon name="search" sm />
          <input className="search__input" type="search" placeholder="Flight, registration, type or airport" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search its flights" />
        </label>
      </div>
      <div className="board__table" role="table" aria-label="Flights in the air">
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
        {shown.map((a) => {
          const r = routeOf(a)
          const t = typeOf(a)
          return (
            <button key={a.hex} className="board__row" type="button" role="row" onClick={() => open(a)}>
              <span className="board__flight" role="cell">
                <span className="code">{a.callsign || a.hex.toUpperCase()}</span>
                {a.reg && <span className="board__muted">{a.reg}</span>}
              </span>
              <span role="cell" className="board__place" data-l="Type">
                {t ? (
                  <>
                    <span className="code">{t}</span>
                    {typeName.get(t) && <span className="board__muted">{typeName.get(t)}</span>}
                  </>
                ) : (
                  <span className="board__muted">–</span>
                )}
              </span>
              <span role="cell" className="board__place" data-l="Route">
                {r ? (
                  <>
                    <span className="code">{r.from.iata || r.from.icao}</span>
                    <span className="board__muted">→</span>
                    <span className="code">{r.to.iata || r.to.icao}</span>
                    <span className="board__muted">{[cityOf(r.from.city), cityOf(r.to.city)].filter(Boolean).join(' – ')}</span>
                  </>
                ) : (
                  <span className="board__muted">–</span>
                )}
              </span>
              <span role="cell" className="board__num num" data-l="Altitude" data-u={altitudeParts(1000).unit}>
                {a.altFt == null ? <span className="board__muted">–</span> : altitudeParts(a.altFt).value}
              </span>
              <span role="cell" className="board__num num" data-l="Speed" data-u={speedParts(100).unit}>
                {a.speedKt == null ? <span className="board__muted">–</span> : speedParts(a.speedKt).value}
              </span>
            </button>
          )
        })}
      </div>
      {!rows.length && <p className="board__empty label">No flight matches. Try another word or reset the filters.</p>}
      {rows.length > ROWS && (
        <button className="btn btn--quiet btn--sm board__more" type="button" onClick={() => setAll((v) => !v)}>
          {all ? `Show the first ${ROWS}` : `Show all ${group(rows.length)}`}
        </button>
      )}
    </section>
  )
}
