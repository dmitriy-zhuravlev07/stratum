import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { gsap } from 'gsap'
import { ALT_BIN_FT, ALT_MAX_FT, type FeedFilter } from '../data/protocol'
import { altitudeShort, altitudeUnit, group } from '../data/format'
import { type Airlines, loadAirlines } from '../data/airlines'
import { SILHOUETTE_ORDER, SILHOUETTES, type Silhouette } from '../map/silhouettes'
import { filterCount, useApp } from './store'
import { engine } from './engine'
import { Icon, Popover, Row, Segmented, Switch, useEdgeFade } from './ui/kit'
import { enter } from './ui/motion'
import { AIRCRAFT_TYPES, typeName } from '../data/aircraftTypes'

/*
 * Filters are edited in one place: the Filters popover. Its menu lists them; each opens as a page
 * inside the same popover, and an applied chip opens that same page. On screen otherwise: only
 * what is applied, each with a cross, and how many aircraft that leaves.
 */

type FilterPage = 'menu' | 'alt' | 'cat' | 'airline' | 'type'

/** the map's altitude shades, one per ALT_BIN_FT band */
export const ALT_COLORS = [
  '--alt-0',
  '--alt-0',
  '--alt-1',
  '--alt-1',
  '--alt-1',
  '--alt-1',
  '--alt-2',
  '--alt-2',
  '--alt-2',
  '--alt-2',
  '--alt-3',
  '--alt-3',
  '--alt-3',
  '--alt-3',
  '--alt-4',
  '--alt-4',
  '--alt-4',
  '--alt-4',
]

const useAirlines = () => {
  const [a, setA] = useState<Airlines | null>(null)
  // the list is for the airline picker: it can wait for the map and the aircraft to come first
  useEffect(() => {
    const idle = window.requestIdleCallback ?? ((f: () => void) => setTimeout(f, 1000))
    idle(() => void loadAirlines().then(setA, () => {}))
  }, [])
  return a
}

const altText = (alt: FeedFilter['alt']) => (alt ? `${altitudeShort(alt[0])}–${altitudeShort(alt[1])} ${altitudeUnit()}` : 'Any')
const listText = (items: string[], max = 2) => (items.length <= max ? items.join(', ') : `${items.slice(0, max - 1).join(', ')} +${items.length - max + 1}`)

/** inline: in a page's flow (Flights) rather than floating over the map */
export function Filters({ inline = false }: { inline?: boolean }) {
  const filter = useApp((s) => s.filter)
  const status = useApp((s) => s.status)
  const units = useApp((s) => s.settings.units) // altitude text follows the units
  const set = useApp((s) => s.setFilter)
  const airlines = useAirlines()
  const [open, setOpen] = useState(false)
  const [page, setPage] = useState<FilterPage>('menu')
  const bar = useRef<HTMLDivElement>(null)
  const chipRow = useRef<HTMLDivElement>(null)
  useEdgeFade(chipRow, true)
  const n = filterCount(filter)

  const openAt = (p: FilterPage) => {
    if (open && p === page) return setOpen(false)
    setPage(p)
    setOpen(true)
  }
  const airlineName = (icao: string) => airlines?.byIcao.get(icao)?.name ?? icao

  const chips: {
    key: string
    label: string
    value: string
    page: FilterPage
    clear: Partial<FeedFilter>
  }[] = []
  if (filter.alt)
    chips.push({
      key: 'alt',
      label: 'Altitude',
      value: altText(filter.alt),
      page: 'alt',
      clear: { alt: null },
    })
  if (filter.categories.length)
    chips.push({
      key: 'cat',
      label: 'Category',
      value: listText(filter.categories.map((c) => SILHOUETTES[c].label)),
      page: 'cat',
      clear: { categories: [] },
    })
  if (filter.airlines.length)
    chips.push({
      key: 'airline',
      label: 'Airline',
      value: listText(filter.airlines.map(airlineName)),
      page: 'airline',
      clear: { airlines: [] },
    })
  if (filter.types.length)
    chips.push({
      key: 'type',
      label: 'Type',
      value: listText(filter.types, 3),
      page: 'type',
      clear: { types: [] },
    })
  if (filter.status !== 'any')
    chips.push({
      key: 'status',
      label: '',
      value: filter.status === 'air' ? 'Airborne' : 'On the ground',
      page: 'menu',
      clear: { status: 'any' },
    })
  if (filter.emergencies)
    chips.push({
      key: 'emerg',
      label: '',
      value: 'Emergencies',
      page: 'menu',
      clear: { emergencies: false },
    })

  return (
    <div className={`filters${inline ? ' filters--inline' : ''}`} ref={bar} data-units={units}>
      <div className="anchor">
        <button className="chip" type="button" aria-expanded={open && page === 'menu'} onClick={() => openAt('menu')}>
          <Icon name="filter" sm />
          Filters
          {n > 0 && <span className="filters__n num">{n}</span>}
        </button>
        <Popover open={open} onClose={() => setOpen(false)} anchor={bar} className="menu fpop" label="Filters">
          <Pages page={page}>
            {page === 'menu' && (
              <div className="fpop__page">
                <Row label="Altitude" value={altText(filter.alt)} onClick={() => setPage('alt')} />
                <Row label="Category" value={filter.categories.length ? listText(filter.categories.map((c) => SILHOUETTES[c].label)) : 'Any'} onClick={() => setPage('cat')} />
                <Row label="Airline" value={filter.airlines.length ? listText(filter.airlines.map(airlineName), 1) : 'Any'} onClick={() => setPage('airline')} />
                <Row label="Aircraft type" value={filter.types.length ? listText(filter.types, 3) : 'Any'} onClick={() => setPage('type')} />
                <hr className="hairline" />
                <Row label="Status">
                  <Segmented
                    label="Status"
                    value={filter.status}
                    options={[
                      { value: 'any', label: 'Any' },
                      { value: 'air', label: 'Airborne' },
                      { value: 'ground', label: 'Ground' },
                    ]}
                    onChange={(v) => set({ status: v })}
                  />
                </Row>
                <label className="menu__row menu__row--static">
                  <span>Emergencies only</span>
                  <Switch on={filter.emergencies} onChange={(v) => set({ emergencies: v })} label="Emergencies only" />
                </label>
              </div>
            )}
            {page === 'alt' && <AltitudePage onBack={() => setPage('menu')} />}
            {page === 'cat' && <CategoryPage onBack={() => setPage('menu')} />}
            {page === 'airline' && <AirlinePage onBack={() => setPage('menu')} airlines={airlines} />}
            {page === 'type' && <TypePage onBack={() => setPage('menu')} />}
          </Pages>
        </Popover>
      </div>

      {/* the applied filters: a row of their own that scrolls sideways on a phone */}
      <div className="filters__chips" ref={chipRow}>
        {chips.map((c) => (
          <span className="chip chip--applied" key={c.key}>
            <button className="chip__open" type="button" onClick={() => openAt(c.page)} aria-label={`Edit ${c.label || c.value} filter`}>
              {c.label && <span className="chip__key">{c.label}</span>}
              <span className="num">{c.value}</span>
            </button>
            <button className="chip__clear" type="button" aria-label={`Clear ${c.label || c.value}`} onClick={() => set(c.clear)}>
              <Icon name="close" sm />
            </button>
          </span>
        ))}
      </div>

      {n > 0 && status && (
        <span className="filters__count label num">
          <span>{group(status.shown)}</span> of {group(status.aircraft)}
          <button className="btn btn--ghost btn--sm" type="button" onClick={() => useApp.getState().resetFilter()}>
            Reset
          </button>
        </span>
      )}
    </div>
  )
}

/** the popover's pages: the height follows the page, and the new page slides in from its side */
function Pages({ page, children }: { page: FilterPage; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const prev = useRef<{ page: FilterPage; h: number }>({ page, h: 0 })
  useLayoutEffect(() => {
    const el = ref.current!
    const before = prev.current
    const h = el.offsetHeight
    if (before.page !== page && before.h && !useApp.getState().settings.reduceMotion) {
      const dir = page === 'menu' ? -1 : 1
      gsap.fromTo(el, { height: before.h }, { height: h, duration: 0.45, ease: 'spring.soft', clearProps: 'height' })
      if (el.firstElementChild) enter(el.firstElementChild, { x: 18 * dir }, { duration: 0.5 })
    }
    prev.current = { page, h }
  })
  return (
    <div className="fpop__pages" ref={ref}>
      {children}
    </div>
  )
}

function PageHead({ title, onBack, onReset }: { title: string; onBack: () => void; onReset?: () => void }) {
  return (
    <div className="fpage__head">
      <button className="icon-btn icon-btn--sm" type="button" aria-label="Back to filters" onClick={onBack}>
        <Icon name="back" sm />
      </button>
      <span className="fpage__title">{title}</span>
      {onReset ? (
        <button className="btn btn--ghost btn--sm fpage__reset" type="button" onClick={onReset}>
          Reset
        </button>
      ) : (
        <span />
      )}
    </div>
  )
}

/* ---------------- altitude: a histogram of what is flying, and a range over it ---------------- */

function AltitudePage({ onBack }: { onBack: () => void }) {
  const alt = useApp((s) => s.filter.alt)
  const stats = useApp((s) => s.stats)
  const set = useApp((s) => s.setFilter)
  const [range, setRange] = useState<[number, number]>(alt ?? [0, ALT_MAX_FT])
  const now = useRef(range)
  const track = useRef<HTMLDivElement>(null)
  const commit = useRef(0)

  useEffect(() => {
    now.current = alt ?? [0, ALT_MAX_FT]
    setRange(now.current)
  }, [alt])

  const apply = (r: [number, number]) => {
    now.current = r
    setRange(r)
    // the map follows while dragging, a few times a second
    clearTimeout(commit.current)
    commit.current = window.setTimeout(() => set({ alt: r[0] === 0 && r[1] === ALT_MAX_FT ? null : r }), 120)
  }

  const bins = stats?.alt ?? []
  const max = Math.max(1, ...bins)

  const drag = (which: 0 | 1) => (e: React.PointerEvent<HTMLButtonElement>) => {
    const thumb = e.currentTarget
    thumb.setPointerCapture(e.pointerId)
    const move = (ev: PointerEvent) => {
      const r = track.current!.getBoundingClientRect()
      const ft = Math.max(0, Math.min(ALT_MAX_FT, Math.round((((ev.clientX - r.left) / r.width) * ALT_MAX_FT) / 500) * 500))
      const cur = now.current
      apply(which === 0 ? [Math.min(ft, cur[1] - ALT_BIN_FT), cur[1]] : [cur[0], Math.max(ft, cur[0] + ALT_BIN_FT)])
    }
    // the drag ends on release, and also when the system takes the pointer (a gesture, a call)
    const end = () => {
      thumb.removeEventListener('pointermove', move)
      thumb.removeEventListener('pointerup', end)
      thumb.removeEventListener('pointercancel', end)
      thumb.removeEventListener('lostpointercapture', end)
    }
    thumb.addEventListener('pointermove', move)
    thumb.addEventListener('pointerup', end)
    thumb.addEventListener('pointercancel', end)
    thumb.addEventListener('lostpointercapture', end)
  }
  const key = (which: 0 | 1) => (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 5000 : 500
    const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? step : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -step : 0
    if (!d) return
    e.preventDefault()
    const r = range
    apply(which === 0 ? [Math.max(0, Math.min(r[0] + d, r[1] - ALT_BIN_FT)), r[1]] : [r[0], Math.min(ALT_MAX_FT, Math.max(r[1] + d, r[0] + ALT_BIN_FT))])
  }

  const a = range[0] / ALT_MAX_FT
  const b = range[1] / ALT_MAX_FT
  return (
    <div className="fpop__page">
      <PageHead title="Altitude" onBack={onBack} onReset={() => apply([0, ALT_MAX_FT])} />
      <div className="fpage__body">
        <div className="altpage__range">
          <span className="value num">
            {altitudeShort(range[0])}–{altitudeShort(range[1])}
          </span>
          <span className="label">{altitudeUnit()}</span>
        </div>
        <svg className="altpage__hist" viewBox="0 0 296 56" preserveAspectRatio="none" aria-hidden="true">
          {bins.map((v, i) => {
            const h = v ? Math.max(2, (v / max) * 54) : 0
            const mid = i * ALT_BIN_FT + ALT_BIN_FT / 2
            const w = 296 / bins.length
            return (
              <rect key={i} x={i * w + 1} y={56 - h} width={w - 2} height={h} rx={1.5} fill={`var(${ALT_COLORS[i]})`} fillOpacity={mid >= range[0] && mid <= range[1] ? 1 : 0.14} />
            )
          })}
        </svg>
        <div className="range" ref={track}>
          <div className="range__track" />
          <div className="range__fill" style={{ left: `${a * 100}%`, width: `${(b - a) * 100}%` }} />
          {([0, 1] as const).map((w) => (
            <button
              key={w}
              className="range__thumb"
              type="button"
              role="slider"
              aria-label={w ? 'Maximum altitude' : 'Minimum altitude'}
              aria-valuemin={0}
              aria-valuemax={ALT_MAX_FT}
              aria-valuenow={range[w]}
              aria-valuetext={`${group(range[w])} ft`}
              style={{ left: `${(w ? b : a) * 100}%` }}
              onPointerDown={drag(w)}
              onKeyDown={key(w)}
            />
          ))}
        </div>
        <div className="altpage__ticks label num">
          {[0, 15000, 30000, 45000].map((ft) => (
            <span key={ft}>{altitudeShort(ft)}</span>
          ))}
        </div>
      </div>
    </div>
  )
}

/* ---------------- category: by silhouette ---------------- */

export function Check({ on }: { on: boolean }) {
  return (
    <span className="check" data-on={on || undefined}>
      {on && <Icon name="check" sm />}
    </span>
  )
}

function CategoryPage({ onBack }: { onBack: () => void }) {
  const cats = useApp((s) => s.filter.categories)
  const stats = useApp((s) => s.stats)
  const set = useApp((s) => s.setFilter)
  const toggle = (c: Silhouette) =>
    set({
      categories: cats.includes(c) ? cats.filter((x) => x !== c) : [...cats, c],
    })
  return (
    <div className="fpop__page">
      <PageHead title="Category" onBack={onBack} onReset={cats.length ? () => set({ categories: [] }) : undefined} />
      <div className="fpage__list">
        {SILHOUETTE_ORDER.map((c) => (
          <button key={c} className="pick" type="button" role="menuitemcheckbox" aria-checked={cats.includes(c)} onClick={() => toggle(c)}>
            <Check on={cats.includes(c)} />
            <svg className="pick__mark" viewBox="0 0 24 24" aria-hidden="true">
              <path d={SILHOUETTES[c].path} />
            </svg>
            <span className="pick__name">{SILHOUETTES[c].label}</span>
            <span className="pick__n num">{group(stats?.categories[c] ?? 0)}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

/* ---------------- airline and type: what is flying now, with a search ---------------- */

function PickList({
  title,
  placeholder,
  selected,
  onChange,
  onBack,
  items,
}: {
  title: string
  placeholder: string
  selected: string[]
  onChange: (next: string[]) => void
  onBack: () => void
  /** candidates for a query: code, name, aircraft now */
  items: (q: string) => { code: string; name: string; n: number }[]
}) {
  const [q, setQ] = useState('')
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => input.current?.focus({ preventScroll: true }), [])
  const list = items(q.trim())
  const toggle = (code: string) => onChange(selected.includes(code) ? selected.filter((x) => x !== code) : [...selected, code])
  return (
    <div className="fpop__page">
      <PageHead title={title} onBack={onBack} onReset={selected.length ? () => onChange([]) : undefined} />
      <label className="field fpage__search">
        <Icon name="search" sm />
        <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} spellCheck={false} autoComplete="off" />
      </label>
      <div className="fpage__list fpage__list--scroll">
        {list.map((it) => (
          <button key={it.code} className="pick" type="button" role="menuitemcheckbox" aria-checked={selected.includes(it.code)} onClick={() => toggle(it.code)}>
            <Check on={selected.includes(it.code)} />
            <span className="pick__code code">{it.code}</span>
            <span className="pick__name">{it.name}</span>
            <span className="pick__n num">{it.n ? group(it.n) : ''}</span>
          </button>
        ))}
        {!list.length && <p className="fpage__empty label">Nothing matches “{q}”</p>}
      </div>
    </div>
  )
}

function AirlinePage({ onBack, airlines }: { onBack: () => void; airlines: Airlines | null }) {
  const selected = useApp((s) => s.filter.airlines)
  const stats = useApp((s) => s.stats)
  const set = useApp((s) => s.setFilter)
  const flying = useMemo(() => new Map(stats?.airlines ?? []), [stats])
  const items = (q: string) => {
    const name = (code: string) => airlines?.byIcao.get(code)?.name ?? ''
    const chosen = selected.map((code) => ({
      code,
      name: name(code),
      n: flying.get(code) ?? 0,
    }))
    let rest: { code: string; name: string; n: number }[]
    // matches that are flying right now come first
    if (q.length >= 2 && airlines)
      rest = airlines
        .search(q, 30)
        .map((a) => ({
          code: a.icao,
          name: a.name,
          n: flying.get(a.icao) ?? 0,
        }))
        .sort((x, y) => Number(y.n > 0) - Number(x.n > 0))
    else rest = (stats?.airlines ?? []).slice(0, 40).map(([code, n]) => ({ code, name: name(code), n }))
    const ql = q.toLowerCase()
    return [...(q ? chosen.filter((c) => c.code.toLowerCase().startsWith(ql) || c.name.toLowerCase().includes(ql)) : chosen), ...rest.filter((r) => !selected.includes(r.code))]
  }
  return (
    <PickList
      title="Airline"
      placeholder="Name or code"
      selected={selected}
      onChange={(airlines) => {
        set({ airlines })
        // an airline added on the map: go where its flights are, as picking it in search does
        const added = airlines.filter((a) => !selected.includes(a))
        if (added.length && useApp.getState().page === 'map') void engine()?.frameAirlines(airlines)
      }}
      onBack={onBack}
      items={items}
    />
  )
}

function TypePage({ onBack }: { onBack: () => void }) {
  const selected = useApp((s) => s.filter.types)
  const stats = useApp((s) => s.stats)
  const set = useApp((s) => s.setFilter)
  const items = (q: string) => {
    const counts = new Map(stats?.types ?? [])
    const up = q.toUpperCase()
    const ql = q.toLowerCase()
    const fits = (code: string) => !q || code.startsWith(up) || (typeName.get(code) ?? '').toLowerCase().includes(ql)
    const item = (code: string) => ({
      code,
      name: typeName.get(code) ?? '',
      n: counts.get(code) ?? 0,
    })
    const chosen = selected.filter(fits).map(item)
    // what is flying first, then the usual types: the list is never empty while types are learnt
    const codes = new Set<string>()
    for (const [code] of stats?.types ?? []) if (!selected.includes(code) && fits(code)) codes.add(code)
    for (const [code] of AIRCRAFT_TYPES) if (!selected.includes(code) && fits(code)) codes.add(code)
    const rest = [...codes].slice(0, 60).map(item)
    // a type nobody is flying right now can still be typed in full
    const typed = /^[A-Z][A-Z0-9]{2,3}$/.test(up) && !codes.has(up) && !selected.includes(up) ? [{ code: up, name: 'none in the air now', n: 0 }] : []
    return [...chosen, ...rest, ...typed]
  }
  return <PickList title="Aircraft type" placeholder="ICAO type, e.g. A320" selected={selected} onChange={(types) => set({ types })} onBack={onBack} items={items} />
}
