import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { loadAirlines, type Airlines } from '../../data/airlines'
import { regionName } from '../../data/countries'
import { age, altitudeShort, altitudeUnit, group, speedParts } from '../../data/format'
import { flagUrl } from '../../data/lookups'
import { ALT_BIN_FT, HOUR_BINS, type Insights, SPEED_BIN_KT } from '../../data/protocol'
import type { Airport } from '../../map/context'
import { cityOf, engine } from '../engine'
import { ALT_COLORS } from '../Filters'
import { Figure, useNow } from '../Panel'
import { NO_DATA, useApp, useNoData } from '../store'
import { SecEnd } from '../ui/kit'
import { Num } from '../ui/Num'
import { ToTop } from './ToTop'

/*
 * Insights: the whole sky Stratum can see, in numbers. Counted in the feed worker from everything
 * loaded (the world picture and the areas looked at), every ten seconds; the session's curve gets
 * a point at every new world picture. Filters don't apply here: it is about all traffic.
 */

const REFRESH_MS = 10_000
const SESSION_KEY = 'stratum.session'

/** the session's curve outlives a reload of the tab: points kept in sessionStorage, by time */
function keep(history: [number, number][]): [number, number][] {
  let stored: [number, number][] = []
  try {
    stored = JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? '[]')
  } catch {
    /* nothing kept */
  }
  const byT = new Map(stored)
  for (const [t, n] of history) byT.set(t, n)
  const all = [...byT].sort((a, b) => a[0] - b[0]).slice(-720)
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(all))
  } catch {
    /* full or blocked: the curve just starts over next time */
  }
  return all
}


const clock = (t: number) => new Date(t * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

/** a ResizeObserver'd size, so charts draw in real pixels and their text never stretches */
function useSize() {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) }))
    ro.observe(ref.current!)
    return () => ro.disconnect()
  }, [])
  return [ref, size] as const
}

export function InsightsPage() {
  const down = useNoData()
  useApp((s) => s.settings.units)
  const [data, setData] = useState<Insights | null>(null)
  const [session, setSession] = useState<[number, number][]>([])
  const [airlines, setAirlines] = useState<Airlines | null>(null)
  useNow(5_000)

  useEffect(() => {
    void loadAirlines().then(setAirlines, () => {})
    let live = true
    let t = 0
    const load = async () => {
      const e = engine()
      if (!e) return void (t = window.setTimeout(load, 100))
      const d = await e.feed.insights()
      if (!live) return
      setData(d)
      setSession(keep(d.history))
      // until the first world picture is in, look again soon
      t = window.setTimeout(load, d.air ? REFRESH_MS : 1500)
    }
    load()
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [])

  const toMap = () => useApp.getState().setPage('map')

  return (
    <main className="page page--wide">
      <div className="page__inner">
        <header className="page__head">
          <div>
            <h1 className="page__title">Insights</h1>
            <p className="page__sub label">
              All the traffic Stratum can see, worldwide{data?.at ? ` · picture from ${age(Date.now() / 1000 - data.at)} ago` : ''}
            </p>
          </div>
        </header>

        {!data || data.air + data.ground === 0 ? (
          <p className="label ins__wait">{down ? NO_DATA : 'Waiting for the first world picture…'}</p>
        ) : (
          <>
            <div className="figures apage__figures ins__figures">
              <InAir air={data.air} history={session} />
              <Figure label="On the ground" parts={{ value: group(data.ground), unit: '' }} />
              <Figure label="Airlines flying" parts={{ value: group(data.airlineCount), unit: '' }} />
              <Figure label="Countries of registration" parts={{ value: group(data.countryCount), unit: '' }} />
            </div>

            <div className="ins__grid ins__grid--top">
              <WorldDay hours={data.hours} />
              <Squares squares={data.squares} since={data.history[0]?.[0]} onGo={toMap} />
            </div>

            <div className="ins__grid">
              <section className="apanel">
                <h2 className="card__sec label">
                  Altitude
                  <span className="card__sec-end">aircraft in the air</span>
                </h2>
                <Bars
                  values={data.alt}
                  color={(i) => `var(${ALT_COLORS[i]})`}
                  ticks={[0, 4, 8, 12, 16].map((i) => ({ at: i, label: altitudeShort(i * ALT_BIN_FT) }))}
                  unit={altitudeUnit()}
                  tip={(i) => (i === data.alt.length - 1 ? `Above ${altitudeShort(i * ALT_BIN_FT)} ${altitudeUnit()}` : `${altitudeShort(i * ALT_BIN_FT)}–${altitudeShort((i + 1) * ALT_BIN_FT)} ${altitudeUnit()}`)}
                  label="Aircraft in the air by altitude"
                />
              </section>
              <section className="apanel">
                <h2 className="card__sec label">
                  Ground speed
                  <span className="card__sec-end">aircraft in the air</span>
                </h2>
                <Bars
                  values={data.speed}
                  ticks={[0, 4, 8, 12].map((i) => ({ at: i, label: speedParts(i * SPEED_BIN_KT).value }))}
                  unit={speedParts(1).unit}
                  tip={(i) => {
                    const u = speedParts(1).unit
                    return i === data.speed.length - 1 ? `Above ${speedParts(i * SPEED_BIN_KT).value} ${u}` : `${speedParts(i * SPEED_BIN_KT).value}–${speedParts((i + 1) * SPEED_BIN_KT).value} ${u}`
                  }}
                  label="Aircraft in the air by ground speed"
                />
              </section>
            </div>

            <div className="ins__grid">
              <Ranked
                title="Airlines"
                total={data.air}
                rows={data.airlines.map(([code, n]) => ({
                  key: code,
                  name: airlines?.byIcao.get(code)?.name ?? code,
                  code: airlines?.byIcao.get(code) ? code : undefined,
                  n,
                  title: 'Open the airline page',
                  onClick: () => useApp.getState().openAirline(code),
                }))}
              />
              <Ranked
                title="Countries of registration"
                total={data.air}
                note="From each aircraft’s ICAO address: where it is registered, not where it flies"
                rows={data.countries.map(([cc, n]) => ({ key: cc, name: regionName(cc), flag: flagUrl(cc), n }))}
              />
            </div>
          </>
        )}
      </div>
      <ToTop />
    </main>
  )
}

/* ---------------- line charts ---------------- */

// monotone cubic (Fritsch–Carlson): smooth, never overshoots the data (as in the styleboard)
function smoothPath(p: [number, number][]) {
  const n = p.length
  if (n < 3) return `M${p.map((q) => q.map((v) => v.toFixed(1)).join(',')).join('L')}`
  const d: number[] = []
  const m: number[] = []
  for (let i = 0; i < n - 1; i++) d.push((p[i + 1][1] - p[i][1]) / (p[i + 1][0] - p[i][0]))
  m.push(d[0])
  for (let i = 1; i < n - 1; i++) m.push(d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2)
  m.push(d[n - 2])
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = m[i + 1] = 0
      continue
    }
    const a = m[i] / d[i]
    const b = m[i + 1] / d[i]
    const h = a * a + b * b
    if (h > 9) {
      const t = 3 / Math.sqrt(h)
      m[i] = t * a * d[i]
      m[i + 1] = t * b * d[i]
    }
  }
  let out = `M${p[0][0].toFixed(1)},${p[0][1].toFixed(1)}`
  for (let i = 0; i < n - 1; i++) {
    const dx = (p[i + 1][0] - p[i][0]) / 3
    out += `C${(p[i][0] + dx).toFixed(1)},${(p[i][1] + m[i] * dx).toFixed(1)} ${(p[i + 1][0] - dx).toFixed(1)},${(p[i + 1][1] - m[i + 1] * dx).toFixed(1)} ${p[i + 1][0].toFixed(1)},${p[i + 1][1].toFixed(1)}`
  }
  return out
}

/** a round step for about four grid lines over a span */
function niceStep(span: number) {
  const raw = Math.max(1, span) / 4
  const p = 10 ** Math.floor(Math.log10(raw))
  return [1, 2, 2.5, 5, 10].map((k) => k * p).find((s) => s >= raw)!
}

const MIN_H = 196
const PAD = { l: 44, r: 12, t: 16, b: 24 }

/**
 * A smooth line over a light fill, a dashed grid, one point in the accent, and a crosshair with
 * a tooltip on hover. The x values are numbers on any scale; the y axis starts at zero.
 */
function Curve({ pts, xTicks, mark, markLabel, tip, label }: { pts: [number, number][]; xTicks: { at: number; label: string }[]; mark: number; markLabel?: string; tip: (i: number) => React.ReactNode; label: string }) {
  const [box, { w: W, h: boxH }] = useSize()
  const H = Math.max(MIN_H, boxH)
  const [hover, setHover] = useState<number | null>(null)
  const id = useId()
  const geo = useMemo(() => {
    if (!W || pts.length < 2) return null
    const hi = Math.max(1, ...pts.map((p) => p[1]))
    const step = niceStep(hi * 1.15)
    const max = Math.ceil((hi * 1.1) / step) * step
    const x0 = pts[0][0]
    const x1 = pts[pts.length - 1][0]
    const X = (x: number) => PAD.l + ((x - x0) / Math.max(1e-9, x1 - x0)) * (W - PAD.l - PAD.r)
    const Y = (v: number) => PAD.t + (1 - v / max) * (H - PAD.t - PAD.b)
    const xy = pts.map(([x, v]) => [X(x), Y(v)] as [number, number])
    const ticks: number[] = []
    for (let v = 0; v <= max + 1e-6; v += step) ticks.push(v)
    return { xy, d: smoothPath(xy), base: Y(0), ticks, X, Y }
  }, [W, H, pts])

  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!geo) return
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left
    let best = 0
    geo.xy.forEach((p, i) => Math.abs(p[0] - x) < Math.abs(geo.xy[best][0] - x) && (best = i))
    setHover(best)
  }
  const h = hover != null && geo ? geo.xy[hover] : null
  const m = geo?.xy[mark]

  return (
    <div className="chart ins__chart" ref={box}>
      {geo && m && (
        <svg className="ins__svg" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} onPointerMove={move} onPointerLeave={() => setHover(null)}>
          <defs>
            <linearGradient id={`${id}fill`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#4b42f0" stopOpacity="0.3" />
              <stop offset="1" stopColor="#4b42f0" stopOpacity="0" />
            </linearGradient>
          </defs>
          {geo.ticks.map((v, i) => (
            <g key={v}>
              <line className={`chart__grid${i ? '' : ' chart__grid--base'}`} x1={PAD.l} x2={W - PAD.r} y1={geo.Y(v)} y2={geo.Y(v)} />
              <text className="chart__tick" x={PAD.l - 8} y={geo.Y(v) + 3.5} textAnchor="end">
                {group(v)}
              </text>
            </g>
          ))}
          {xTicks.map((t, i) => (
            <text key={t.at} className="chart__tick" x={geo.X(t.at)} y={H - 6} textAnchor={i === 0 ? 'start' : i === xTicks.length - 1 ? 'end' : 'middle'}>
              {t.label}
            </text>
          ))}
          <path d={`${geo.d}L${geo.xy[geo.xy.length - 1][0].toFixed(1)},${geo.base}L${geo.xy[0][0].toFixed(1)},${geo.base}Z`} fill={`url(#${id}fill)`} />
          <path className="chart__line" d={geo.d} />
          <circle className="chart__halo" cx={m[0]} cy={m[1]} r="7" />
          <circle className="chart__live" cx={m[0]} cy={m[1]} r="3.5" />
          {markLabel && !h && (
            <text className="chart__mark" x={m[0]} y={m[1] - 14} textAnchor="middle">
              {markLabel}
            </text>
          )}
          {h && (
            <g className="chart__hover">
              <line x1={h[0]} x2={h[0]} y1={PAD.t} y2={H - PAD.b} />
              <circle cx={h[0]} cy={h[1]} r="4" />
            </g>
          )}
        </svg>
      )}
      {h && hover != null && (
        <div className="tooltip chart__tip" style={{ left: h[0], top: h[1] }}>
          {tip(hover)}
        </div>
      )}
    </div>
  )
}

/* ---------------- the world's day: aircraft in the air by the time of day below them ---------------- */

const hhmm = (bin: number) => {
  const min = Math.round((bin / HOUR_BINS) * 24 * 60) % (24 * 60)
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`
}

function WorldDay({ hours }: { hours: number[] }) {
  // the middle of each bin, and midnight again at the end: the day closes on itself
  const pts = useMemo(() => {
    const p: [number, number][] = hours.map((n, i) => [i + 0.5, n])
    return [[0, (hours[0] + hours[hours.length - 1]) / 2] as [number, number], ...p, [HOUR_BINS, (hours[0] + hours[hours.length - 1]) / 2] as [number, number]]
  }, [hours])
  const peak = pts.reduce((b, p, i) => (p[1] > pts[b][1] ? i : b), 0)
  const quiet = hours.reduce((b, n, i) => (n < hours[b] ? i : b), 0)
  return (
    <section className="apanel ins__session">
      <h2 className="card__sec label">
        In the air by time of day
        <SecEnd short="local time, now">local time below each aircraft, now</SecEnd>
      </h2>
      <Curve
        pts={pts}
        xTicks={[0, 6, 12, 18, 24].map((h) => ({ at: (h / 24) * HOUR_BINS, label: h === 24 ? '24:00' : `${String(h).padStart(2, '0')}:00` }))}
        mark={peak}
        markLabel={`busiest ${hhmm(pts[peak][0] - 0.5)}`}
        label="Aircraft in the air by the local time of day where each one is"
        tip={(i) => {
          const at = pts[i][0]
          if (i === 0 || i === pts.length - 1) return <span className="label num">Midnight</span>
          const from = at - 0.5
          return (
            <>
              <span className="label num">
                {hhmm(from)}–{hhmm(from + 1)}
              </span>
              &ensp;<b className="num">{group(pts[i][1])}</b> <span className="label">in the air</span>
            </>
          )
        }}
      />
      <p className="label ins__note">
        Most aircraft are where it is around {hhmm(pts[peak][0] - 0.5)}, fewest where it is around {hhmm(quiet)}. Local time here is the sun’s, from each aircraft’s longitude.
      </p>
    </section>
  )
}

/* ---------------- the session, folded into the "in the air" figure ---------------- */

function InAir({ air, history }: { air: number; history: [number, number][] }) {
  const first = history[0]
  const change = history.length > 1 ? history[history.length - 1][1] - first[1] : null
  return (
    <div>
      <div className="label">In the air</div>
      <div className="value num ins__inair">
        <Num text={group(air)} />
        <span className="label ins__trend">
          {change == null ? (
            'change in a minute or two'
          ) : (
            <>
              <span className="num">
                {change > 0 ? '+' : change < 0 ? '−' : '±'}
                {group(Math.abs(change))}
              </span>{' '}
              since {clock(first[0])}
            </>
          )}
        </span>
      </div>
    </div>
  )
}

/* ---------------- the busiest squares of sky ---------------- */

function Squares({ squares, since, onGo }: { squares: Insights['squares']; since: number | undefined; onGo: () => void }) {
  // each square named after the large airport nearest the middle of its traffic
  const [names, setNames] = useState<Map<string, Airport | null>>(new Map())
  const keyOf = (s: { lat: number; lon: number }) => `${Math.round(s.lat)},${Math.round(s.lon)}`
  useEffect(() => {
    const e = engine()
    const want = squares.filter((s) => !names.has(keyOf(s)))
    if (!e || !want.length) return
    let live = true
    void Promise.all(want.map((s) => e.nearestLarge(s.lat, s.lon))).then((aps) => {
      if (!live) return
      setNames((m) => {
        const next = new Map(m)
        want.forEach((s, i) => next.set(keyOf(s), aps[i]))
        return next
      })
    })
    return () => {
      live = false
    }
  }, [squares, names])
  const max = Math.max(1, ...squares.map((s) => s.n))
  return (
    <section className="apanel ins__squares">
      <h2 className="card__sec label">
        Busiest skies
        {since && <span className="card__sec-end">change since {clock(since)}</span>}
      </h2>
      <ol className="rank">
        {squares.map((s) => {
          const ap = names.get(keyOf(s))
          const d = s.first == null ? null : s.n - s.first
          return (
            <li key={keyOf(s)}>
              <button
                className="rank__row"
                type="button"
                title="Show on the map"
                onClick={() => {
                  onGo()
                  engine()?.flyTo(s.lon, s.lat, 6)
                }}
              >
                <span className="rank__name">
                  {ap ? (
                    <>
                      Around {cityOf(ap.city) || ap.name}
                      {flagUrl(ap.cc) && <img className="flag" src={flagUrl(ap.cc)} alt="" />}
                    </>
                  ) : (
                    <span className="rank__muted">{`${Math.abs(s.lat).toFixed(0)}°${s.lat >= 0 ? 'N' : 'S'} ${Math.abs(s.lon).toFixed(0)}°${s.lon >= 0 ? 'E' : 'W'}`}</span>
                  )}
                </span>
                <span className="rank__n num">{group(s.n)}</span>
                <span className="rank__delta num">{d == null ? '' : d === 0 ? '±0' : `${d > 0 ? '+' : '−'}${group(Math.abs(d))}`}</span>
                <span className="rank__bar" style={{ '--p': s.n / max } as React.CSSProperties} />
              </button>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

/* ---------------- ranked lists ---------------- */

export interface RankRow {
  key: string
  name: string
  code?: string
  flag?: string
  n: number
  title?: string
  onClick?: () => void
}

export function Ranked({ title, rows, total, note, end = 'share in the air', empty }: { title: string; rows: RankRow[]; total: number; note?: string; end?: string; empty?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.n))
  return (
    <section className="apanel">
      <h2 className="card__sec label" title={note}>
        {title}
        <span className="card__sec-end">{end}</span>
      </h2>
      {!rows.length && empty && <p className="label rank__empty">{empty}</p>}
      <ol className="rank">
        {rows.map((r) => {
          const body = (
            <>
              <span className="rank__name">
                {r.flag && <img className="flag" src={r.flag} alt="" />}
                <span className="rank__label">{r.name}</span>
                {r.code && <span className="rank__muted code">{r.code}</span>}
              </span>
              <span className="rank__n num">{group(r.n)}</span>
              <span className="rank__delta num">{((r.n / Math.max(1, total)) * 100).toFixed(r.n / total >= 0.1 ? 0 : 1)}%</span>
              <span className="rank__bar" style={{ '--p': r.n / max } as React.CSSProperties} />
            </>
          )
          return (
            <li key={r.key}>
              {r.onClick ? (
                <button className="rank__row" type="button" title={r.title} onClick={r.onClick}>
                  {body}
                </button>
              ) : (
                <div className="rank__row">{body}</div>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

/* ---------------- histograms ---------------- */

const BH = 168
const BPAD = { t: 8, b: 22 }

function Bars({
  values,
  color,
  ticks,
  unit,
  tip,
  label,
}: {
  values: number[]
  color?: (i: number) => string
  ticks: { at: number; label: string }[]
  unit: string
  tip: (i: number) => string
  label: string
}) {
  const [box, { w: W }] = useSize()
  const [hover, setHover] = useState<number | null>(null)
  const max = Math.max(1, ...values)
  const total = values.reduce((s, v) => s + v, 0)
  const bw = W / values.length
  const plot = BH - BPAD.t - BPAD.b
  const h = hover != null ? { x: (hover + 0.5) * bw, y: BH - BPAD.b - (values[hover] / max) * plot } : null
  return (
    <div className="chart" ref={box}>
      {W > 0 && (
        <svg width={W} height={BH} viewBox={`0 0 ${W} ${BH}`} role="img" aria-label={label} onPointerLeave={() => setHover(null)}>
          <line className="chart__grid chart__grid--base" x1="0" x2={W} y1={BH - BPAD.b + 0.5} y2={BH - BPAD.b + 0.5} />
          {values.map((v, i) => {
            const bh = v ? Math.max(2, (v / max) * plot) : 0
            return (
              <g key={i} onPointerEnter={() => setHover(i)} className={hover != null && hover !== i ? 'bars__dim' : undefined}>
                {/* the hit area is the whole column, not just the bar */}
                <rect x={i * bw} y={BPAD.t} width={bw} height={plot} fill="transparent" />
                <rect className="bars__bar" x={i * bw + 1} width={Math.max(1, bw - 2)} rx="2" style={{ y: BH - BPAD.b - bh, height: bh, fill: color?.(i) } as React.CSSProperties} />
              </g>
            )
          })}
          {ticks.map((t) => (
            <text key={t.at} className="chart__tick" x={t.at * bw} y={BH - 6} textAnchor={t.at === 0 ? 'start' : 'middle'}>
              {t.label}
            </text>
          ))}
          <text className="chart__tick" x={W} y={BH - 6} textAnchor="end">
            {unit}
          </text>
        </svg>
      )}
      {h && hover != null && (
        <div className="tooltip chart__tip" style={{ left: h.x, top: h.y }}>
          <span className="label num">{tip(hover)}</span>&ensp;<b className="num">{group(values[hover])}</b>{' '}
          <span className="label num">· {((values[hover] / Math.max(1, total)) * 100).toFixed(1)}%</span>
        </div>
      )}
    </div>
  )
}
