import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { gsap } from 'gsap'
import { loadAirlines } from '../data/airlines'
import { reckonNow } from '../data/feed'
import { nmApart } from '../data/geo'
import { airlineOf, type Live } from '../data/protocol'
import {
  age,
  altitudeParts,
  distance,
  duration,
  group,
  length,
  nameOf,
  pressure,
  speedParts,
  temperature,
  verticalRate,
  visibility,
  wind,
} from '../data/format'
import { type AircraftInfo, aircraftInfo, flagUrl, type Metar, metarOf, type Photo, photoOf } from '../data/lookups'
import { type Airport, runwayList } from '../map/context'
import { type Route, routeFor } from '../map/selection'
import { cityOf, engine } from './engine'
import { type Selection, useApp } from './store'
import { Icon } from './ui/kit'
import { enter, spring } from './ui/motion'
import { Num } from './ui/Num'

/*
 * The side panel: one place on the right for whatever is selected, a flight or an airport.
 * It slides in when something is chosen, swaps its content in place, and slides out on close.
 * Never a second floating window.
 *
 * A card reads top to bottom from "what is it" to detail: the name, then the one thing to look at
 * (the route, the weather), then the figures, then labelled groups of rows.
 */

const reduced = () => useApp.getState().settings.reduceMotion
/** the sheet's handle, and how far past the top it is pulled before letting go opens the page */
const GRIP = 24
const PULL = 72
/** on a phone the panel is a sheet at the bottom: it rises instead of sliding in from the right */
const sheet = () => matchMedia('(max-width: 640px)').matches

const keyOf = (s: Selection) => (s ? (s.kind === 'flight' ? `f-${s.hex}` : `a-${s.icao}`) : null)

export function Panel() {
  const selection = useApp((s) => s.selection)
  const ref = useRef<HTMLElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const thumb = useRef<HTMLDivElement>(null)
  const shown = useRef(false)
  useScrollCue(scroll, thumb)
  useSettle(ref, scroll, shown)
  // keep the last content while the panel slides out
  const [kept, setKept] = useState(selection)
  const key = keyOf(selection)
  const { peek, fold, reset, drag } = useSheet(ref, scroll)

  /*
   * A picture of the card as it was. The store empties the card the moment the selection changes
   * (no flight, no route yet): closing, the panel would shrink to a "Looking for the flight…" box
   * on its way out; swapping, it would blank and jump. So, before React redraws, the card is
   * copied as it stands: the copy leaves with the panel, or fades out over the new card while the
   * panel eases to the new card's height.
   */
  const ghost = useRef<HTMLElement | null>(null)
  const was = useRef(0)
  useEffect(
    () =>
      // the store tells its listeners at once, before React has drawn anything new
      useApp.subscribe((s, prev) => {
        // the same aircraft again (the address bar sets the selection anew, as a new object) is no
        // change: a copy made then would have nobody to take it away, and sit over the live card
        if (!prev.selection || keyOf(s.selection) === keyOf(prev.selection)) return
        const el = ref.current
        const card = scroll.current?.querySelector<HTMLElement>(':scope > .card')
        if (!el || el.hidden || !card || reduced()) return
        ghost.current?.remove()
        const r = card.getBoundingClientRect()
        const o = el.getBoundingClientRect()
        const g = card.cloneNode(true) as HTMLElement
        g.classList.add('side__ghost')
        g.setAttribute('aria-hidden', 'true')
        g.inert = true
        Object.assign(g.style, { top: `${r.top - o.top}px`, left: `${r.left - o.left}px`, width: `${r.width}px` })
        el.append(g)
        ghost.current = g
        // and if, against all this, nothing takes it, it goes by itself
        setTimeout(() => {
          if (g.isConnected && ghost.current === g && shown.current) {
            ghost.current = null
            gsap.to(g, { opacity: 0, duration: 0.2, onComplete: () => g.remove() })
          }
        }, 1000)
        was.current = el.offsetHeight
      }),
    [],
  )
  // following an aircraft on a phone folds the sheet, so the map stays open around it
  const following = useApp((s) => s.following)
  useEffect(() => {
    if (following && sheet()) fold(true)
  }, [following, fold])

  useLayoutEffect(() => {
    const el = ref.current!
    if (selection) {
      setKept(selection)
      reset()
      el.hidden = false
      // back before a close had finished: what that close left behind goes
      for (const g of el.querySelectorAll('.side__ghost')) if (g !== ghost.current) g.remove()
      el.style.height = ''
      scroll.current!.style.visibility = ''
      const parts = [...(el.querySelector('.card')?.children ?? [])]
      // an effect that runs again for the same selection (React's dev double run) leaves the slide-in alone
      if (!shown.current) {
        gsap.killTweensOf(el)
        if (reduced()) gsap.set(el, { clearProps: 'opacity,transform' })
        else {
          // the window comes in on a calm spring; its parts follow one after another on a livelier one
          if (sheet()) enter(el, { y: 64 }, { duration: 0.75, ease: 'spring.soft' })
          else enter(el, { x: 32, scale: 0.98 }, { duration: 0.75, ease: 'spring.soft' })
          enter(parts, { y: 14 }, { duration: 0.65, stagger: 0.045, delay: 0.08 })
        }
      } else if (!reduced()) {
        // another aircraft in the same panel: the old card fades out on top, the panel eases to the
        // new card's height, and the new card's parts come in under it, one after another
        const g = ghost.current
        ghost.current = null
        if (g) gsap.to(g, { opacity: 0, y: -6, duration: 0.2, ease: 'power2.out', onComplete: () => g.remove() })
        const to = el.offsetHeight
        if (was.current && Math.abs(to - was.current) > 2) gsap.fromTo(el, { height: was.current }, { height: to, duration: 0.6, ease: 'spring.soft', clearProps: 'height' })
        enter(parts, { y: 10 }, { duration: 0.55, stagger: 0.035, delay: 0.06 })
      }
      scroll.current?.scrollTo({ top: 0 })
      shown.current = true
    } else if (shown.current) {
      gsap.killTweensOf(el)
      shown.current = false
      // the card goes out as it was: its copy stays on top at the same height, the emptied one under it is hidden
      const g = ghost.current
      ghost.current = null
      if (g) {
        el.style.height = `${was.current}px`
        scroll.current!.style.visibility = 'hidden'
      }
      const done = () => {
        el.hidden = true
        g?.remove()
        el.style.height = ''
        scroll.current!.style.visibility = ''
        setKept(null)
      }
      if (reduced()) done()
      // it leaves faster than it came, speeding up as it goes: nothing to settle at the end
      else gsap.to(el, { opacity: 0, ...(sheet() ? { y: 40 } : { x: 20, scale: 0.98 }), duration: 0.24, ease: 'power3.in', onComplete: done })
    }
  }, [key])

  const show = selection ?? kept
  return (
    <aside className="side panel" ref={ref} tabIndex={-1} aria-label={show?.kind === 'airport' ? 'Selected airport' : 'Selected flight'} data-peek={peek || undefined} hidden {...drag}>
      <button
        className="side__grip"
        type="button"
        aria-label={peek ? 'Show the details' : 'Fold the details away'}
        aria-expanded={!peek}
        onClick={() => fold(!peek)}
      >
        <span className="side__grip-bar" />
        {/* pulled up past the top, the handle opens room for this; let go and the page opens */}
        <span className="side__pull" aria-hidden="true">
          <Icon name="up" sm />
          <span className="side__pull-more">Pull for the {show?.kind === 'airport' ? 'airport' : 'aircraft'} page</span>
          <span className="side__pull-go">Release to open</span>
        </span>
      </button>
      <div
        className="side__scroll"
        ref={scroll}
        onClick={(e) => {
          // folded, the title opens the sheet; its buttons keep their own jobs
          if (peek && !(e.target as Element).closest('button, a')) fold(false)
        }}
      >
        {show?.kind === 'flight' && <FlightCard key={show.hex} />}
        {show?.kind === 'airport' && <AirportCard key={show.icao} />}
      </div>
      <div className="side__bar" aria-hidden="true">
        <div className="side__thumb" ref={thumb} />
      </div>
    </aside>
  )
}

/*
 * The sheet on a phone. It folds down to the card's title and opens back up: a tap on the handle
 * or the folded title, or a drag on the handle or the title. While dragged the sheet follows the
 * finger, stretches a little past either end, and the card's parts fade with it; let go and it
 * settles to the nearer end, or the way it was flicked.
 */
function useSheet(ref: React.RefObject<HTMLElement | null>, scroll: React.RefObject<HTMLDivElement | null>) {
  const [peek, setPeek] = useState(false)
  const g = useRef<{ y: number; h: number; peekH: number; full: number; moved: boolean; t: number; ly: number; v: number; over: number; opens: boolean } | null>(null)

  /** the card's parts under its title */
  const rest = () => [...(ref.current?.querySelector('.card')?.children ?? [])].filter((c) => !c.classList.contains('card__head'))
  const grip = () => ref.current?.querySelector<HTMLElement>('.side__grip') ?? null

  const heights = () => {
    const el = ref.current!
    const sc = scroll.current!
    const head = el.querySelector('.card__head')
    // folded: down to the end of the title, as it stands scrolled to the top
    const peekH = head ? head.getBoundingClientRect().bottom - el.getBoundingClientRect().top + sc.scrollTop + 16 : 96
    const room = (el.offsetParent as HTMLElement | null)?.clientHeight ?? innerHeight
    const full = Math.max(peekH + 1, Math.min(room * 0.56, sc.offsetTop + sc.scrollHeight))
    return { peekH, full }
  }

  /**
   * Folds or opens the sheet. It gets there on a spring, starting at the speed the finger let go
   * with (px/ms, + is down), so a flick carries on instead of starting again from rest.
   */
  const fold = useCallback(
    (v: boolean, speed = 0) => {
      const el = ref.current
      setPeek(v)
      if (!el || !sheet()) return
      const { peekH, full } = heights()
      el.style.setProperty('--peek', `${peekH}px`)
      const parts = rest()
      const handle = grip()
      gsap.killTweensOf([el, handle], 'maxHeight,minHeight,height')
      gsap.killTweensOf(parts)
      if (v) scroll.current?.scrollTo({ top: 0, behavior: reduced() ? 'auto' : 'smooth' })
      const clear = () => {
        el.style.maxHeight = ''
        el.style.minHeight = ''
        delete el.dataset.to
        if (handle) handle.style.height = ''
      }
      if (reduced()) {
        clear()
        gsap.set(parts, { clearProps: 'opacity,transform' })
        return
      }
      const from = el.offsetHeight
      const to = v ? peekH : full
      // where it is going, for the camera that keeps an aircraft in the middle above it
      el.dataset.to = String(to)
      const duration = v ? 0.55 : 0.7
      // the finger's speed in the spring's units: distances per duration
      const v0 = Math.abs(to - from) > 4 ? Math.max(-6, Math.min(10, (-speed * duration * 1000) / (to - from))) : 0
      // in px, said so: unit-less, GSAP would take the CSS max-height's unit (56 %) and read 455 as 455 %
      gsap.fromTo(el, { maxHeight: `${from}px`, minHeight: `${from}px` }, { maxHeight: `${to}px`, minHeight: `${to}px`, duration, ease: spring(0.8, v0), onComplete: clear })
      // a stretched handle (pulled past the top) gives its room back on the same spring
      if (handle?.style.height) gsap.to(handle, { height: GRIP, duration, ease: spring(0.8), onComplete: () => void (handle.style.height = '') })
      if (v) gsap.to(parts, { opacity: 0, y: 8, duration: 0.18, ease: 'power2.in' })
      else enter(parts, { y: 12 }, { duration: 0.6, stagger: 0.04, delay: 0.05 })
    },
    [ref, scroll],
  )

  /** a new card: open, no leftovers of a fold or a drag */
  const reset = useCallback(() => {
    setPeek(false)
    const el = ref.current
    if (el) {
      gsap.killTweensOf(el, 'maxHeight,minHeight')
      el.style.maxHeight = ''
      el.style.minHeight = ''
      el.removeAttribute('data-pull')
      const handle = grip()
      if (handle) handle.style.height = ''
    }
  }, [ref])

  // the gesture is followed on the window: a quick flick leaves the sheet before the first move
  const move = (e: PointerEvent) => {
    const d = g.current
    const el = ref.current
    if (!d || !el) return
    const dy = e.clientY - d.y
    if (!d.moved) {
      if (Math.abs(dy) < 6) return
      d.moved = true
      el.classList.add('is-dragging')
      delete el.dataset.to
      gsap.killTweensOf([el, grip()], 'maxHeight,minHeight,height')
      gsap.killTweensOf(rest())
    }
    const now = performance.now()
    d.v = d.v * 0.5 + ((e.clientY - d.ly) / Math.max(1, now - d.t)) * 0.5
    d.t = now
    d.ly = e.clientY
    const want = d.h - dy
    let h = Math.max(d.peekH, Math.min(d.full, want))
    // past either end it gives less and less, like a rubber band: never more than `cap`
    const band = (past: number, cap: number) => cap * (1 - Math.exp((-past * 0.6) / cap))
    if (want < d.peekH) h = d.peekH - band(d.peekH - want, 28)
    // past the top the handle stretches, and opens room for "release to open the page"
    d.over = want > d.full ? band(want - d.full, d.opens ? 120 : 36) : 0
    el.style.maxHeight = `${h + d.over}px`
    el.style.minHeight = d.over ? `${h + d.over}px` : ''
    const handle = grip()
    if (handle) handle.style.height = d.over ? `${GRIP + d.over}px` : ''
    if (d.opens) {
      el.style.setProperty('--pull', String(Math.min(1, Math.max(0, (d.over - 12) / (PULL - 12)))))
      const armed = d.over >= PULL
      if (armed !== el.hasAttribute('data-pull')) {
        el.toggleAttribute('data-pull', armed)
        // a tick under the finger where the phone can give one
        if (armed) navigator.vibrate?.(8)
      }
    }
    const p = Math.min(1, Math.max(0, (h - d.peekH) / (d.full - d.peekH)))
    gsap.set(rest(), { opacity: p, y: (1 - p) * 8 })
  }
  const end = (e: PointerEvent) => {
    removeEventListener('pointermove', move)
    removeEventListener('pointerup', end)
    removeEventListener('pointercancel', end)
    const d = g.current
    g.current = null
    const el = ref.current
    if (!d?.moved || !el) return
    el.classList.remove('is-dragging')
    const armed = el.hasAttribute('data-pull')
    el.removeAttribute('data-pull')
    el.style.removeProperty('--pull')
    // pulled far enough past the top: the card's own page, as its "About this …" button opens it
    // (before the click below is swallowed, or this one would be)
    if (armed && e.type === 'pointerup') el.querySelector<HTMLButtonElement>('.card__open')?.click()
    // the click that ends a drag is not a tap on what is under the finger
    const swallow = (c: MouseEvent) => {
      c.stopPropagation()
      c.preventDefault()
    }
    addEventListener('click', swallow, { capture: true, once: true })
    setTimeout(() => removeEventListener('click', swallow, { capture: true }), 0)
    if (e.type === 'pointercancel') return fold(false)
    if (armed) return fold(false)
    const p = (el.offsetHeight - d.over - d.peekH) / (d.full - d.peekH)
    // a flick decides; otherwise the nearer end
    fold(d.v > 0.35 || (d.v > -0.35 && p < 0.5), d.v)
  }

  const drag = {
    onPointerDown: (e: React.PointerEvent) => {
      const t = e.target as Element
      // the whole title is a handle (a drag on the airline's name moves the sheet; a tap still opens
      // the airline), all but its buttons
      if (!sheet() || e.button !== 0 || !t.closest('.side__grip, .card__head') || t.closest('.card__tools')) return
      const el = ref.current!
      const opens = !reduced() && !!el.querySelector('.card__open')
      g.current = { y: e.clientY, h: el.offsetHeight, ...heights(), moved: false, t: performance.now(), ly: e.clientY, v: 0, over: 0, opens }
      addEventListener('pointermove', move)
      addEventListener('pointerup', end)
      addEventListener('pointercancel', end)
    },
  }

  return { peek, fold, reset, drag }
}

/*
 * More below? The content fades out at the bottom edge (and at the top once scrolled), and a thin
 * thumb shows where you are while you scroll, then fades away. The fades follow the content as it
 * grows (a photo arriving, weather loading).
 */
function useScrollCue(scroll: React.RefObject<HTMLDivElement | null>, thumb: React.RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const el = scroll.current!
    const th = thumb.current!
    let idle = 0
    const update = () => {
      const { scrollTop, scrollHeight, clientHeight } = el
      const more = scrollHeight - clientHeight
      el.classList.toggle('has-more', scrollTop < more - 2)
      el.classList.toggle('has-above', scrollTop > 2)
      if (more <= 2) return
      const track = th.parentElement!.clientHeight
      const h = Math.max(28, (clientHeight / scrollHeight) * track)
      th.style.height = `${h}px`
      th.style.transform = `translateY(${(scrollTop / more) * (track - h)}px)`
    }
    const onScroll = () => {
      update()
      th.parentElement!.classList.add('is-on')
      clearTimeout(idle)
      idle = window.setTimeout(() => th.parentElement!.classList.remove('is-on'), 900)
    }
    const ro = new ResizeObserver(update)
    ro.observe(el)
    const mo = new MutationObserver(() => {
      for (const c of el.children) ro.observe(c)
      update()
    })
    mo.observe(el, { childList: true })
    for (const c of el.children) ro.observe(c)
    el.addEventListener('scroll', onScroll, { passive: true })
    update()
    return () => {
      ro.disconnect()
      mo.disconnect()
      el.removeEventListener('scroll', onScroll)
      clearTimeout(idle)
    }
  }, [scroll, thumb])
}

/*
 * A card fills in after it opens: the photo, the route, the aircraft's details, the weather come
 * when their lookups answer. Each arrival used to shove everything under it down in one frame.
 * Now the card's blocks glide to their new places on a spring, what is new fades in where it
 * lands, and the panel grows or shrinks to its new height the same way.
 */
function useSettle(ref: React.RefObject<HTMLElement | null>, scroll: React.RefObject<HTMLDivElement | null>, shown: React.RefObject<boolean>) {
  useEffect(() => {
    const el = ref.current!
    const sc = scroll.current!
    /** the card's blocks, and the photo and route inside their pair */
    const blocks = () => {
      const card = sc.querySelector(':scope > .card')
      return card ? ([...card.children, ...card.querySelectorAll(':scope > .card__pair > *')] as HTMLElement[]) : []
    }
    let tops = new Map<HTMLElement, number>()
    let height = 0
    const record = () => {
      tops = new Map(blocks().map((b) => [b, b.offsetTop]))
      height = el.offsetHeight
    }
    const settle = () => {
      // closing, folded, dragged, or no motion: only remember where things are
      const still =
        reduced() || el.hidden || !shown.current || el.hasAttribute('data-peek') || el.dataset.to || el.classList.contains('is-dragging') || sc.style.visibility === 'hidden'
      const list = blocks()
      // a card it has not seen before (just opened, another aircraft) comes in with its own entrance
      if (!still && list.some((b) => tops.has(b))) {
        for (const b of list) {
          const was = tops.get(b)
          if (was == null) {
            // new here: it fades in where it lands (unless it is already coming in with the card)
            if (!gsap.isTweening(b)) gsap.fromTo(b, { opacity: 0 }, { opacity: 1, duration: 0.4, ease: 'power2.out', clearProps: 'opacity' })
          } else if (Math.abs(was - b.offsetTop) > 1) {
            // moved: it starts from where it was on screen and glides to its new place
            const y = was - b.offsetTop + Number(gsap.getProperty(b, 'y'))
            gsap.fromTo(b, { y }, { y: 0, duration: 0.6, ease: 'spring.soft', overwrite: 'auto', clearProps: 'transform' })
          }
        }
        // the panel's own height, from what it shows now to what the card needs. Not the sheet's:
        // its height is the fold's and the finger's
        const now = el.offsetHeight
        if (!sheet()) el.style.height = ''
        const to = el.offsetHeight
        if (!sheet() && height && Math.abs(to - height) > 2) {
          gsap.killTweensOf(el, 'height')
          gsap.fromTo(el, { height: now }, { height: to, duration: 0.6, ease: 'spring.soft', clearProps: 'height' })
        }
      }
      record()
    }
    const ro = new ResizeObserver(settle)
    // a new card (another aircraft) is watched in place of the old one
    const watch = () => {
      ro.disconnect()
      const card = sc.querySelector(':scope > .card')
      if (card) ro.observe(card)
    }
    const mo = new MutationObserver(watch)
    mo.observe(sc, { childList: true })
    watch()
    return () => {
      ro.disconnect()
      mo.disconnect()
    }
  }, [ref, scroll, shown])
}

/** a scrolling area with the same fades and thumb as the card: for panels on the pages */
export function ScrollBox({ className, children }: { className?: string; children: React.ReactNode }) {
  const scroll = useRef<HTMLDivElement>(null)
  const thumb = useRef<HTMLDivElement>(null)
  useScrollCue(scroll, thumb)
  return (
    <div className={`scrollbox${className ? ` ${className}` : ''}`}>
      <div className="side__scroll" ref={scroll}>
        {children}
      </div>
      <div className="side__bar" aria-hidden="true">
        <div className="side__thumb" ref={thumb} />
      </div>
    </div>
  )
}

/* ---------------- shared pieces ---------------- */

/** keep the camera on the aircraft; the map's own drag ends it */
function Follow() {
  const on = useApp((s) => s.following)
  return (
    <button
      className="icon-btn icon-btn--sm icon-btn--close card__follow"
      type="button"
      aria-pressed={on}
      aria-label={on ? 'Stop following' : 'Follow on the map'}
      title={on ? 'Stop following (F)' : 'Follow on the map (F)'}
      onClick={() => useApp.setState({ following: !on })}
    >
      <Icon name="follow" sm />
    </button>
  )
}

function Close() {
  return (
    <button className="icon-btn icon-btn--sm icon-btn--close" type="button" aria-label="Close" title="Close (Esc)" onClick={() => useApp.getState().select(null)}>
      <Icon name="close" sm />
    </button>
  )
}

export function Figure({ label, parts }: { label: string; parts: { value: string; unit: string } }) {
  return (
    <div>
      <div className="label">{label}</div>
      <div className="value num">
        <Num text={parts.value} />
        {parts.unit && <span className="unit">{parts.unit}</span>}
      </div>
    </div>
  )
}

/** a titled group of label–value rows */
export function Group({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <section className="card__group">
      {title && <h3 className="card__sec label">{title}</h3>}
      <dl className="rows">{children}</dl>
    </section>
  )
}

export function Item({ label, children, className = '' }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd className={className}>{children}</dd>
    </div>
  )
}

/** a promise's value, reset when the key changes; undefined while waiting */
export function useLoad<T>(key: string, load: () => Promise<T>): T | undefined {
  const [v, set] = useState<{ key: string; v: T } | null>(null)
  useEffect(() => {
    let live = true
    load().then((x) => live && set({ key, v: x }))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return v?.key === key ? v.v : undefined
}

export function useNow(ms: number) {
  const [, set] = useState(0)
  useEffect(() => {
    const t = setInterval(() => set((n) => n + 1), ms)
    return () => clearInterval(t)
  }, [ms])
}

/* ---------------- flight ---------------- */

export const SQUAWKS: Record<string, string> = {
  '7500': 'Unlawful interference',
  '7600': 'Radio failure',
  '7700': 'General emergency',
}

function FlightCard() {
  const a = useApp((s) => s.flight)
  const route = useApp((s) => s.route)
  const why = useApp((s) => s.routeWhy)
  useApp((s) => s.settings.units)
  useNow(1000)
  const hex = a?.hex ?? ''
  const code = airlineOf(a?.callsign ?? '')
  // the airline: the reference list first, else the name adsbdb gives with the route
  const airline = useLoad(`${code}|${a?.callsign}`, async () => {
    if (!code) return ''
    const fromList = (await loadAirlines().catch(() => null))?.byIcao.get(code)?.name
    return fromList || ((await routeFor(a!.callsign))?.airline ?? '')
  })
  const info = useLoad(hex, () => (hex ? aircraftInfo(hex) : Promise.resolve(null)))
  const photo = useLoad(hex, () => (hex ? photoOf(hex) : Promise.resolve(null)))

  if (!a) {
    return (
      <div className="card">
        <header className="card__head">
          <div>
            <div className="card__title code">Looking for the flight…</div>
            <div className="label">It shows up once it is in the data for this area</div>
          </div>
          <Close />
        </header>
      </div>
    )
  }
  const lastSeen = Date.now() / 1000 - a.fixEpoch
  const gone = lastSeen > 60
  const sub = [airline || (code ? '' : a.reg ? 'Private or unlisted' : ''), a.type].filter(Boolean).join(' · ') || 'Unknown aircraft'
  const sq = a.emergency ? SQUAWKS[a.squawk] ?? 'Emergency declared' : null
  return (
    <div className="card">
      <header className="card__head">
        <div>
          <div className="card__title code">{nameOf(a)}</div>
          <div className="label">
            {airline && code ? (
              <>
                <button className="card__link" type="button" title={`Open the ${airline} page`} onClick={() => useApp.getState().openAirline(code)}>
                  {airline}
                </button>
                {a.type && ` · ${a.type}`}
              </>
            ) : (
              sub
            )}
          </div>
        </div>
        <div className="card__tools">
          <Follow />
          <Close />
        </div>
      </header>

      {sq && (
        <div className="card__emergency" role="alert">
          <span className="card__emergency-dot" />
          <div>
            <strong>Emergency</strong>
            <span>
              {sq}
              {a.squawk && SQUAWKS[a.squawk] ? ` · squawk ${a.squawk}` : ''}
            </span>
          </div>
        </div>
      )}

      {(photo || route) && (
        // the photo and the route read as one block: what it is and where it is going
        <div className="card__pair">
          {photo && <PhotoBlock key={photo.src} photo={photo} />}
          {route && <RouteBlock a={a} route={route} />}
        </div>
      )}

      <div className="figures" key={a.hex}>
        <Figure label="Altitude" parts={altitudeParts(a.altFt, a.onGround)} />
        <Figure label="Speed" parts={speedParts(a.speedKt)} />
        <Figure label="Heading" parts={{ value: a.track == null ? '–' : String(Math.round(a.track)).padStart(3, '0'), unit: a.track == null ? '' : '°' }} />
      </div>

      <button className="btn btn--quiet btn--sm card__open" type="button" onClick={() => useApp.getState().openAircraft(a.reg || a.hex)}>
        <Icon name="page" sm />
        About this aircraft
        <Icon name="arrow-r" sm />
      </button>

      <Group title="Flight">
        {!route && (
          <Item label="Route">
            <span className="card__muted">{why === 'pending' ? 'Looking up…' : why === 'mismatch' ? 'Published route doesn’t match' : 'Not published'}</span>
          </Item>
        )}
        <Item label="Vertical speed" className="num">
          {verticalRate(a.vRateFpm, a.onGround)}
        </Item>
        <Item label="Squawk" className={`code${a.emergency ? ' card__alert' : ''}`}>
          {a.squawk || '–'}
        </Item>
        <Item label="Last position" className="num">
          {age(lastSeen)} ago
          {a.estimated && (
            <span className="tag" title="Multilateration or a ground relay, not the aircraft's own ADS-B">
              MLAT
            </span>
          )}
        </Item>
      </Group>

      <AircraftGroup a={a} info={info} />

      {gone && <p className="card__note label">No new position for a while: it may have landed or left coverage.</p>}
    </div>
  )
}

function AircraftGroup({ a, info }: { a: Live; info: AircraftInfo | null | undefined }) {
  return (
    <Group title="Aircraft">
      {(info?.model || a.type) && <Item label="Model">{info?.model || a.type}</Item>}
      <Item label="Registration" className="code">
        {a.reg || '–'}
        {info?.country && (
          <span className="card__muted card__after card__place">
            {flagUrl(info.cc) && <img className="flag" src={flagUrl(info.cc)} alt="" />}
            {info.country}
          </span>
        )}
      </Item>
      {info?.owner && <Item label="Owner">{info.owner}</Item>}
      <Item label="Mode S" className="code">
        {a.hex.toUpperCase()}
      </Item>
    </Group>
  )
}

export function PhotoBlock({ photo }: { photo: Photo }) {
  const [ready, setReady] = useState(false)
  return (
    <figure className="photo" style={{ aspectRatio: `${photo.width} / ${photo.height}` }}>
      <img src={photo.src} alt="" className={ready ? 'is-ready' : ''} onLoad={() => setReady(true)} referrerPolicy="no-referrer" />
      <figcaption>
        <a href={photo.link} target="_blank" rel="noopener noreferrer">
          © {photo.by} · Planespotters
        </a>
      </figcaption>
    </figure>
  )
}

export function RouteBlock({ a, route }: { a: Live; route: Route }) {
  const now = reckonNow(a)
  const flown = nmApart(route.from, now)
  const left = nmApart(now, route.to)
  const p = Math.max(0, Math.min(1, flown / Math.max(1, flown + left)))
  // time to go at the current ground speed: a rough guide, said as one
  const eta = !a.onGround && a.speedKt && a.speedKt > 60 ? ` · about ${duration((left / a.speedKt) * 3600)}` : ''
  // both ends open their airport's card, when Stratum knows the airport
  const known = useLoad(`${route.from.icao}>${route.to.icao}`, async () => {
    const e = engine()
    return e ? Promise.all([e.airport(route.from.icao), e.airport(route.to.icao)]) : [null, null]
  })
  // the city under the code is a second target for the pointer, one stop for the keyboard
  const end = (i: 0 | 1, className: string, text: string, twin = false) => {
    const ap = known?.[i]
    if (!ap) return <span className={className}>{text}</span>
    return (
      <button
        className={`${className} route__link`}
        type="button"
        title={`Open ${ap.name}`}
        tabIndex={twin ? -1 : undefined}
        aria-hidden={twin || undefined}
        onClick={() => engine()?.showAirport(ap)}
      >
        {text}
      </button>
    )
  }
  return (
    <div className="route hero">
      <div className="route__ends">
        {end(0, 'route__code', route.from.iata || route.from.icao)}
        {end(1, 'route__code', route.to.iata || route.to.icao)}
      </div>
      <div className="progress" style={{ '--p': p } as React.CSSProperties} role="img" aria-label={`${Math.round(p * 100)} % of the route flown`}>
        <div className="progress__track" />
        <div className="progress__fill" />
        <svg className="progress__plane" viewBox="0 0 24 24">
          <use href="#i-plane" />
        </svg>
      </div>
      <div className="route__meta label">
        {end(0, 'route__city', route.from.city || route.from.name, true)}
        {end(1, 'route__city', route.to.city || route.to.name, true)}
      </div>
      <div className="route__left label num">{a.onGround ? 'On the ground' : `${distance(left)} to go${eta}`}</div>
    </div>
  )
}

/* ---------------- airport ---------------- */

/** an airport's size class from the reference file, as words */
export const AIRPORT_SIZE = ['Large airport', 'Medium airport', 'Small airport']
export const SURFACE: Record<string, string> = {
  ASP: 'Asphalt', ASPH: 'Asphalt', PEM: 'Asphalt', BIT: 'Bitumen', CON: 'Concrete', CONC: 'Concrete',
  GRS: 'Grass', GRAS: 'Grass', TURF: 'Grass', GRE: 'Gravel', GRV: 'Gravel', GRAV: 'Gravel', DIRT: 'Dirt', WATE: 'Water',
}
export const CLOUDS: Record<string, string> = { FEW: 'Few', SCT: 'Scattered', BKN: 'Broken', OVC: 'Overcast', VV: 'Sky hidden' }
const CATEGORY: Record<string, string> = {
  VFR: 'Visual flight rules',
  MVFR: 'Marginal visual',
  IFR: 'Instrument flight rules',
  LIFR: 'Low instrument',
}
const TRAFFIC_NM = 30

function AirportCard() {
  const p = useApp((s) => s.airport)
  useApp((s) => s.settings.units)
  const metar = useLoad(p?.icao ?? '', () => (p ? metarOf(p.icao) : Promise.resolve(null)))
  if (!p) return <div className="card" />
  const place = [cityOf(p.city), p.country].filter(Boolean).join(', ')
  const runways = runwayList(p.rwy)
  return (
    <div className="card">
      <header className="card__head">
        <div>
          <div className="card__title">{p.name}</div>
          <div className="label card__place">
            {flagUrl(p.cc) && <img className="flag" src={flagUrl(p.cc)} alt="" />}
            {[place, AIRPORT_SIZE[p.size]].filter(Boolean).join(' · ')}
          </div>
        </div>
        <Close />
      </header>

      <div className="figures">
        <Figure label="IATA" parts={{ value: p.iata || '–', unit: '' }} />
        <Figure label="ICAO" parts={{ value: p.icao, unit: '' }} />
        <Figure label="Elevation" parts={p.elevFt == null ? { value: '–', unit: '' } : splitUnit(length(p.elevFt))} />
      </div>

      <button className="btn btn--quiet btn--sm card__open" type="button" onClick={() => useApp.getState().openAirport(p.icao)}>
        <Icon name="page" sm />
        Arrivals, departures and runways
        <Icon name="arrow-r" sm />
      </button>

      <Traffic p={p} />

      <Weather metar={metar} />

      {runways.length > 0 && (
        <Group title={runways.length === 1 ? 'Runway' : `Runways · ${runways.length}`}>
          {runways.map((r) => {
            const [ident, ft, surface] = r.split(' ')
            return (
              <Item key={ident} label={ident.replace('/', ' / ')} className="num">
                {length(Number(ft))}
                {surface && SURFACE[surface] && <span className="card__muted card__after">{SURFACE[surface]}</span>}
              </Item>
            )
          })}
        </Group>
      )}

      <Group>
        <Item label="Position" className="num">
          {coords(p)}
        </Item>
        {p.wiki && (
          <Item label="More">
            <a className="card__link" href={`https://en.wikipedia.org/wiki/${encodeURIComponent(p.wiki)}`} target="_blank" rel="noopener noreferrer">
              Wikipedia
              <Icon name="arrow-ur" sm />
            </a>
          </Item>
        )}
      </Group>
    </div>
  )
}

const splitUnit = (s: string) => {
  const i = s.lastIndexOf(' ')
  return { value: s.slice(0, i), unit: s.slice(i + 1) }
}

/** what is moving at the airport now, from the live data: within 30 nm and below 12,000 ft */
function Traffic({ p }: { p: Airport }) {
  const [counts, setCounts] = useState<{ ground: number; arriving: number; departing: number } | null>(null)
  useEffect(() => {
    let live = true
    const count = async () => {
      const list = (await engine()?.feed.query({ near: { lat: p.lat, lon: p.lon, nm: TRAFFIC_NM } })) ?? []
      if (!live) return
      const low = list.filter((a) => !a.onGround && (a.altFt ?? 99999) < 12000)
      setCounts({
        ground: list.filter((a) => a.onGround).length,
        arriving: low.filter((a) => (a.vRateFpm ?? 0) < -250).length,
        departing: low.filter((a) => (a.vRateFpm ?? 0) > 250).length,
      })
    }
    count()
    const t = setInterval(count, 10_000)
    return () => {
      live = false
      clearInterval(t)
    }
  }, [p])
  const n = (k: keyof NonNullable<typeof counts>) => ({ value: counts ? group(counts[k]) : '–', unit: '' })
  return (
    <section className="card__group" title="What receivers near the airport hear: aircraft on the ground are often out of their reach">
      <h3 className="card__sec label">Traffic now · within {distance(TRAFFIC_NM)}</h3>
      <div className="figures figures--sm">
        <Figure label="Arriving" parts={n('arriving')} />
        <Figure label="Departing" parts={n('departing')} />
        <Figure label="On the ground" parts={n('ground')} />
      </div>
    </section>
  )
}

export function Weather({ metar }: { metar: Metar | null | undefined }) {
  useNow(30_000)
  if (metar === undefined) return null
  if (!metar)
    return (
      <Group title="Weather">
        <Item label="Report">
          <span className="card__muted">None from this airport</span>
        </Item>
      </Group>
    )
  const m = metar
  const windText =
    m.windKt == null
      ? '–'
      : m.windKt === 0
        ? 'Calm'
        : `${m.windDir === 'VRB' ? 'Variable' : `${String(m.windDir).padStart(3, '0')}°`} ${wind(m.windKt)}${m.gustKt ? `, gusts ${wind(m.gustKt)}` : ''}`
  const clouds = m.clouds.filter((c) => CLOUDS[c.cover])
  return (
    <section className="card__group">
      <h3 className="card__sec label">
        Weather
        {m.category && (
          <span className={`wx wx--${m.category.toLowerCase()}`} title={CATEGORY[m.category]}>
            {m.category}
          </span>
        )}
        <span className="card__sec-end">{age(Date.now() / 1000 - m.obsTime)} ago</span>
      </h3>
      <dl className="rows">
        <Item label="Wind" className="num">
          {windText}
        </Item>
        <Item label="Visibility" className="num">
          {m.visibility ? visibility(m.visibility) : '–'}
        </Item>
        <Item label="Clouds" className="num">
          {clouds.length ? clouds.map((c) => `${CLOUDS[c.cover]}${c.baseFt != null ? ` ${length(c.baseFt)}` : ''}`).join(', ') : 'Clear'}
        </Item>
        <Item label="Temperature" className="num">
          {m.tempC == null ? '–' : temperature(m.tempC)}
          {m.dewpC != null && <span className="card__muted card__after">dew point {temperature(m.dewpC)}</span>}
        </Item>
        <Item label="Pressure" className="num">
          {m.qnh == null ? '–' : pressure(m.qnh)}
        </Item>
      </dl>
      <p className="metar code" title="The report as issued (METAR)">
        {m.raw}
      </p>
    </section>
  )
}

function coords(p: Airport) {
  const lat = `${Math.abs(p.lat).toFixed(2)}° ${p.lat >= 0 ? 'N' : 'S'}`
  const lon = `${Math.abs(p.lon).toFixed(2)}° ${p.lon >= 0 ? 'E' : 'W'}`
  return `${lat}, ${lon}`
}
