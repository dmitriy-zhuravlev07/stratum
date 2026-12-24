import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { gsap } from 'gsap'
import type { Live } from '../data/protocol'
import { altitude, nameOf } from '../data/format'
import { type Airline, loadAirlines } from '../data/airlines'
import type { Airport } from '../map/context'
import { engine } from './engine'
import { type Page, useApp } from './store'
import { closePopover, Icon, onPopoverOpen, revealRows } from './ui/kit'
import { enter } from './ui/motion'

/*
 * Search lives in the header as a real field: Ctrl+K or / puts the cursor in it, results drop
 * below as you type. One list, grouped: flights in the air now, airports, airlines, sections.
 * Arrows move, Enter opens, Esc clears and then leaves.
 */

type Result =
  | { kind: 'flight'; a: Live }
  | { kind: 'airport'; p: Airport }
  | { kind: 'airline'; al: Airline; flying: number }
  | { kind: 'page'; page: Page; title: string }

const SECTIONS: { page: Page; title: string; words: string }[] = [
  { page: 'map', title: 'Live map', words: 'map live globe' },
  { page: 'flights', title: 'Flights', words: 'flights table list aircraft' },
  { page: 'airports', title: 'Airports', words: 'airports catalog' },
  { page: 'insights', title: 'Insights', words: 'insights statistics stats dashboard' },
  { page: 'alerts', title: 'Alerts', words: 'alerts emergency squawk 7700' },
  { page: 'about', title: 'About the data', words: 'about data sources help' },
]

/** a result's identity across keystrokes, so a row that stays is not shown again */
const keyOf = (r: Result) => (r.kind === 'flight' ? `f${r.a.hex}` : r.kind === 'airport' ? `a${r.p.icao}` : r.kind === 'airline' ? `l${r.al.icao}` : `p${r.page}`)

const GROUPS: { kind: Result['kind']; title: string }[] = [
  { kind: 'flight', title: 'Flights' },
  { kind: 'airport', title: 'Airports' },
  { kind: 'airline', title: 'Airlines' },
  { kind: 'page', title: 'Sections' },
]

export function Search() {
  const [q, setQ] = useState('')
  const [focused, setFocused] = useState(false)
  const [results, setResults] = useState<Result[]>([])
  const [active, setActive] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const drop = useRef<HTMLDivElement>(null)
  const query = useRef(0)

  // a popover opening (settings, layers…) closes the search, as the search closes it
  useEffect(() => onPopoverOpen(() => input.current?.blur()), [])

  // Ctrl+K anywhere, or / when not typing elsewhere. Both also by their place on the keyboard, not
  // only the character they type: in another layout (Cyrillic: л, .) the browser's own Ctrl+K won
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement
      const ctrlK = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.code === 'KeyK' || e.key.toLowerCase() === 'k')
      const slash = !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === '/' || (e.code === 'Slash' && !e.shiftKey))
      if (ctrlK || (slash && !typing)) {
        e.preventDefault()
        input.current?.focus()
        input.current?.select()
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    const id = ++query.current
    const s = q.trim()
    if (s.length < 2) {
      setResults(SECTIONS.filter((x) => x.page !== useApp.getState().page).map((x) => ({ kind: 'page', page: x.page, title: x.title })))
      setActive(0)
      return
    }
    const t = setTimeout(async () => {
      const e = engine()
      const low = s.toLowerCase()
      const [flights, airlines] = await Promise.all([e?.feed.search(s) ?? [], loadAirlines().then((a) => a.search(s, 12)).catch(() => [])])
      if (id !== query.current) return
      const stats = useApp.getState().stats
      const flying = new Map(stats?.airlines ?? [])
      const out: Result[] = [
        ...flights.map((a): Result => ({ kind: 'flight', a })),
        ...(e?.searchAirports(s) ?? []).map((p): Result => ({ kind: 'airport', p })),
        // airlines in the air now first: the reference list also knows ones long gone
        ...airlines
          .map((al): Result => ({ kind: 'airline', al, flying: flying.get(al.icao) ?? 0 }))
          .sort((x, y) => Number((y as { flying: number }).flying > 0) - Number((x as { flying: number }).flying > 0))
          .slice(0, 4),
        ...SECTIONS.filter((x) => x.words.includes(low) || x.title.toLowerCase().startsWith(low)).map((x): Result => ({ kind: 'page', page: x.page, title: x.title })),
      ]
      setResults(out)
      setActive(0)
    }, 90)
    return () => clearTimeout(t)
  }, [q])

  const open = focused
  // the list stays while it closes, so it can go out as softly as it came
  const [mounted, setMounted] = useState(false)
  const seen = useRef<{ keys: Set<string>; h: number }>({ keys: new Set(), h: 0 })
  const calm = () => useApp.getState().settings.reduceMotion
  useLayoutEffect(() => {
    if (open) return setMounted(true)
    const el = drop.current
    if (!el || calm()) return setMounted(false)
    gsap.killTweensOf(el)
    gsap.to(el, { opacity: 0, y: -4, scale: 0.97, duration: 0.16, ease: 'power3.in', onComplete: () => setMounted(false) })
  }, [open])

  /*
   * On a phone the search is an icon in the header, and opened it covers the header. It grows out
   * of the icon, and closing it shrinks back into the icon on the same spring, while the header
   * comes back around it; only then does it go back to being the icon.
   */
  const list = useRef<HTMLDivElement>(null)
  /** more above, more below: the list's edges fade on that side */
  const cue = () => {
    const l = list.current
    if (!l) return
    l.classList.toggle('has-above', l.scrollTop > 2)
    l.classList.toggle('has-more', l.scrollTop < l.scrollHeight - l.clientHeight - 2)
  }
  useLayoutEffect(cue)
  // and again whenever the list changes size (it grows and shrinks on a spring between keystrokes)
  useEffect(() => {
    const l = list.current
    if (!mounted || !l) return
    const ro = new ResizeObserver(cue)
    ro.observe(l)
    return () => ro.disconnect()
  }, [mounted])
  const field = useRef<HTMLLabelElement>(null)
  const icon = useRef<DOMRect | null>(null)
  const [closing, setClosing] = useState(false)
  const phone = () => matchMedia('(max-width: 640px)').matches
  useLayoutEffect(() => {
    const f = field.current
    const from = icon.current
    if (!f || !from || !phone() || calm()) return
    gsap.killTweensOf(f)
    if (open) {
      setClosing(false)
      const to = f.getBoundingClientRect()
      gsap.fromTo(f, { width: from.width, x: from.left - to.left }, { width: to.width, x: 0, duration: 0.6, ease: 'spring.soft', clearProps: 'width,transform' })
    } else setClosing(true) // drawn again before the screen shows the header without it
  }, [open])
  const shrunk = useRef(false)
  useLayoutEffect(() => {
    const f = field.current
    const to = icon.current
    // back to the icon for real: only now does the field let go of its shrunk size, or for a frame
    // it would stand at full width in the header's place
    if (!closing && shrunk.current && f) {
      shrunk.current = false
      gsap.set(f, { clearProps: 'width,transform' })
    }
    if (!closing || !f || !to) return
    const now = f.getBoundingClientRect()
    gsap.fromTo(
      f,
      { width: now.width, x: 0 },
      {
        width: to.width,
        x: to.left - now.left,
        duration: 0.5,
        ease: 'spring.soft',
        onComplete: () => {
          shrunk.current = true
          setClosing(false)
        },
      },
    )
  }, [closing])

  /*
   * As you type: the list grows or shrinks to its new height instead of jumping, and only the rows
   * that were not there a keystroke ago come in, one after another. Rows that stay, stay still.
   */
  useLayoutEffect(() => {
    const el = drop.current
    if (!el || !open) return
    const keys = new Set([...el.querySelectorAll<HTMLElement>('[data-k]')].map((r) => r.dataset.k!))
    const first = !seen.current.keys.size
    if (!calm()) {
      if (first) {
        gsap.killTweensOf(el)
        enter(el, { y: -8, scale: 0.96 }, { duration: 0.5 })
        revealRows(el)
      } else {
        const h = el.offsetHeight
        if (Math.abs(h - seen.current.h) > 1) gsap.fromTo(el, { height: seen.current.h }, { height: h, duration: 0.45, ease: 'spring.soft', clearProps: 'height' })
        revealRows(el, seen.current.keys)
      }
    }
    seen.current = { keys, h: el.offsetHeight }
  }, [mounted, open, results, q.trim().length < 2])
  useEffect(() => {
    if (!open) seen.current = { keys: new Set(), h: 0 }
  }, [open])

  const choose = (r: Result | undefined, byKey = false) => {
    if (!r) return
    const app = useApp.getState()
    const e = engine()
    if (r.kind !== 'page') app.setPage('map')
    if (r.kind === 'flight') e?.showFlight(r.a)
    else if (r.kind === 'airport') e?.showAirport(r.p)
    else if (r.kind === 'airline') void e?.showAirline(r.al.icao)
    else app.setPage(r.page)
    setQ('')
    input.current?.blur()
    // chosen from the keyboard: the focus follows to the card that opens, so the next Tab is in it
    // (a page takes the focus by itself)
    if (byKey && (r.kind === 'flight' || r.kind === 'airport'))
      setTimeout(() => document.querySelector<HTMLElement>('.side:not([hidden])')?.focus({ preventScroll: true }), 80)
  }

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const n = results.length
      if (n) setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : n - 1)) % n)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      choose(results[active], true)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (q) setQ('')
      else input.current?.blur()
    }
  }

  // keep the active row in view
  useEffect(() => {
    drop.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [active])

  // results come in group order already (flights, airports, airlines, sections): the arrows walk them as listed
  const grouped = useMemo(
    () =>
      GROUPS.map((g) => ({ ...g, rows: results.map((r, i) => ({ r, i })).filter((x) => x.r.kind === g.kind) })).filter((g) => g.rows.length),
    [results],
  )

  const s = q.trim()
  return (
    <div className="search" data-open={open || closing || undefined} data-closing={closing || undefined}>
      <label className="field search__field" ref={field}>
        <Icon name="search" />
        <input
          ref={input}
          className="search__input"
          type="search"
          value={q}
          placeholder="Flight, airport, airline"
          aria-label="Search flights, airports and airlines"
          aria-expanded={open}
          aria-controls="search-results"
          aria-activedescendant={open && results.length ? `sr-${active}` : undefined}
          role="combobox"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => setQ(e.target.value)}
          onFocus={() => {
            closePopover() // settings, layers or the sections menu: one thing open in the header at a time
            // where the icon stands, for the field to grow out of and shrink back into
            if (!focused && !closing && phone()) icon.current = field.current!.getBoundingClientRect()
            setFocused(true)
          }}
          onBlur={() => setFocused(false)}
          onKeyDown={onKey}
        />
        {!focused && <span className="kbd">Ctrl K</span>}
        {focused && (
          // a phone has no Escape key: the open search closes from here (hidden on a wider screen)
          <button
            className="icon-btn icon-btn--sm search__close"
            type="button"
            aria-label="Close search"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setQ('')
              input.current?.blur()
            }}
          >
            <Icon name="close" sm />
          </button>
        )}
      </label>

      {mounted && (
        <div className="popover search__drop" ref={drop} id="search-results" role="listbox" onMouseDown={(e) => e.preventDefault()}>
          {/* the list scrolls inside the frame: its edges fade where there is more, no scroll bar */}
          <div className="search__list" ref={list} onScroll={cue}>
          {s.length >= 2 && !results.length && (
            <p className="search__empty" data-k="empty">
              Nothing for “{s}”. Flights are found by callsign, registration or hex while they are in the air.
            </p>
          )}
          {s.length < 2 && <p className="search__hint label" data-k="hint">Callsign (RYR4KD), registration, airport or airline</p>}
          {grouped.map((g) => (
            <div className="search__group" key={g.kind} role="group" aria-label={g.title}>
              <div className="search__title label" data-k={`g${g.kind}`}>
                {g.title}
              </div>
              {g.rows.map(({ r, i }) => (
                <div
                  key={keyOf(r)}
                  data-k={keyOf(r)}
                  id={`sr-${i}`}
                  className="search__row"
                  role="option"
                  aria-selected={i === active}
                  onMouseMove={() => i !== active && setActive(i)}
                  onClick={() => choose(r)}
                >
                  <ResultRow r={r} />
                  {i === active && <Icon name="enter" sm className="search__enter" />}
                </div>
              ))}
            </div>
          ))}
          </div>
        </div>
      )}
    </div>
  )
}

function ResultRow({ r }: { r: Result }) {
  switch (r.kind) {
    case 'flight':
      return (
        <>
          <Icon name="plane" sm className="search__icon search__icon--plane" />
          <span className="search__main code">{nameOf(r.a)}</span>
          <span className="search__meta">{[r.a.type, r.a.reg, altitude(r.a)].filter(Boolean).join(' · ')}</span>
        </>
      )
    case 'airport':
      return (
        <>
          <Icon name="tower" sm className="search__icon" />
          <span className="search__main">{r.p.name}</span>
          <span className="search__meta code">{r.p.iata || r.p.icao}</span>
        </>
      )
    case 'airline':
      return (
        <>
          <Icon name="airline" sm className="search__icon" />
          <span className="search__main">{r.al.name}</span>
          <span className="search__meta">{r.flying ? `${r.flying} flying · filter` : `${r.al.icao} · none in the air`}</span>
        </>
      )
    case 'page':
      return (
        <>
          <Icon name="page" sm className="search__icon" />
          <span className="search__main">{r.title}</span>
        </>
      )
  }
}
