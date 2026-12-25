import { type ReactNode, type RefObject, useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { gsap } from 'gsap'
import { useApp } from '../store'
import { enter } from './motion'

/* Small building blocks with the style board's look and motion. */

export function Icon({ name, sm, className = '' }: { name: string; sm?: boolean; className?: string }) {
  return (
    <svg className={`icon${sm ? ' icon--sm' : ''} ${className}`} aria-hidden="true">
      <use href={`#i-${name}`} />
    </svg>
  )
}

const reduced = () => useApp.getState().settings.reduceMotion

/**
 * A row that scrolls sideways shows a soft fade at each edge it can still scroll towards, so a cut
 * chip reads as "more this way". The CSS (.hfade) masks by the two lengths set here; a row that
 * fits sets none.
 */
export function useEdgeFade(ref: RefObject<HTMLElement | null>, items = false) {
  useEffect(() => (ref.current ? edgeFade(ref.current, items) : undefined), [ref, items])
}

/** the same, as a ref for an element that may come and go (a table's heads) */
export function useEdgeFadeRef(items = false) {
  const stop = useRef<(() => void) | null>(null)
  return useCallback(
    (el: HTMLElement | null) => {
      stop.current?.()
      stop.current = el ? edgeFade(el, items) : null
    },
    [items],
  )
}

/*
 * `items`: the fade goes on each child instead of the row. A mask on the row would also cut off
 * what its children blur behind them (frosted chips over the map lose their glass), so each child
 * is masked for the part of it that sits under a fade.
 */
function edgeFade(el: HTMLElement, items = false) {
  const update = () => {
    const start = el.scrollLeft > 2
    const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 2
    el.style.setProperty('--fade-l', start ? '28px' : '0px')
    el.style.setProperty('--fade-r', end ? '28px' : '0px')
    if (!items) return
    const box = el.getBoundingClientRect()
    for (const c of el.children as HTMLCollectionOf<HTMLElement>) {
      const r = c.getBoundingClientRect()
      const a = box.left - r.left
      const d = box.right - r.left
      c.style.setProperty('--m-a', `${a}px`)
      c.style.setProperty('--m-b', `${a + (start ? 28 : 0)}px`)
      c.style.setProperty('--m-c', `${d - (end ? 28 : 0)}px`)
      c.style.setProperty('--m-d', `${d}px`)
    }
  }
  update()
  el.addEventListener('scroll', update, { passive: true })
  const size = new ResizeObserver(update)
  size.observe(el)
  // chips come and go without the row changing size
  const content = new MutationObserver(update)
  content.observe(el, { childList: true, subtree: true, characterData: true })
  return () => {
    el.removeEventListener('scroll', update)
    size.disconnect()
    content.disconnect()
  }
}

/*
 * A popover: opens with a short rise, closes quicker. Esc and a press outside close it; the
 * popover takes Esc first, so the map doesn't also drop its selection. One open at a time.
 */
// the open popover, by a token of its own: onClose is a new function on every render
let openNow: { close: () => void } | null = null

/** closes whichever popover is open: the header search does it as it opens, so the two never overlap */
export const closePopover = () => openNow?.close()

/** told when a popover opens (the header search closes then); returns the way to stop listening */
const opening = new Set<() => void>()
export function onPopoverOpen(fn: () => void) {
  opening.add(fn)
  return () => void opening.delete(fn)
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])'

export function Popover({
  open,
  onClose,
  className = '',
  anchor,
  up = false,
  label,
  children,
}: {
  open: boolean
  onClose: () => void
  className?: string
  /** presses inside the anchor (the trigger) don't count as outside */
  anchor?: RefObject<HTMLElement | null>
  /** opens upwards, from a control at the bottom */
  up?: boolean
  label?: string
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  const me = useRef({ close: () => close.current() }).current

  /** what had the focus when it opened (its trigger): the focus goes back there when it closes */
  const back = useRef<HTMLElement | null>(null)

  useLayoutEffect(() => {
    const el = ref.current!
    gsap.killTweensOf(el)
    if (open) {
      if (openNow && openNow !== me) openNow.close()
      openNow = me
      for (const fn of opening) fn()
      el.hidden = false
      back.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      // opened from the keyboard: the focus moves in, to the first thing to choose. With the
      // mouse it stays put, so no ring appears on a row nobody pointed at
      if (back.current?.matches(':focus-visible')) el.querySelector<HTMLElement>(FOCUSABLE)?.focus({ preventScroll: true })
      if (!reduced()) {
        // it grows out of its corner by the trigger, then its rows follow one after another
        enter(el, { y: up ? 8 : -8, scale: 0.95 }, { duration: 0.5 })
        revealRows(el)
      }
    } else if (!el.hidden) {
      // closing with the focus inside (Escape, a choice that closes it): back to the trigger,
      // not lost to the page
      if (el.contains(document.activeElement)) back.current?.focus({ preventScroll: true })
      if (openNow === me) openNow = null
      if (reduced()) el.hidden = true
      else gsap.to(el, { opacity: 0, y: up ? 4 : -4, scale: 0.97, duration: 0.16, ease: 'power3.in', onComplete: () => void (el.hidden = true) })
    }
  }, [open, up])

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node
      if (ref.current?.contains(t) || anchor?.current?.contains(t)) return
      close.current()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      close.current()
    }
    document.addEventListener('pointerdown', onDown)
    addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      removeEventListener('keydown', onKey, true)
    }
  }, [open, anchor])

  return (
    <div ref={ref} className={`popover ${className}`} role="dialog" aria-label={label} hidden>
      {children}
    </div>
  )
}

/** the word at the end of a section's heading; a phone has room only for the short one */
export function SecEnd({ short, children }: { short: ReactNode; children: ReactNode }) {
  return (
    <span className="card__sec-end">
      <span className="card__sec-long">{children}</span>
      <span className="card__sec-short">{short}</span>
    </span>
  )
}

/**
 * The rows of a popover or a list come in one after another, a few pixels up. Only the first
 * dozen: past that the wait would show. `only` limits it to rows not shown before (by data-k).
 */
export function revealRows(el: HTMLElement, only?: Set<string>) {
  // a popover's content usually sits in one wrapper (pages, a list): its children are the rows
  let box: Element = el
  while (box.children.length === 1 && box.firstElementChild!.children.length) box = box.firstElementChild!
  let rows = [...box.children] as HTMLElement[]
  if (only) rows = rows.flatMap((r) => (r.dataset.k ? [r] : ([...r.querySelectorAll('[data-k]')] as HTMLElement[]))).filter((r) => !only.has(r.dataset.k!))
  rows = rows.slice(0, 12)
  if (!rows.length) return
  enter(rows, { y: 6 }, { duration: 0.5, stagger: 0.022, delay: 0.03 })
}

/** a thumb that slides under the chosen item of a row: segmented controls, the section nav */
export function useThumb(root: RefObject<HTMLElement | null>, selector: string, key: unknown) {
  useLayoutEffect(() => {
    const el = root.current
    if (!el) return
    const thumb = el.querySelector<HTMLElement>('[data-thumb]')
    const place = () => {
      const on = el.querySelector<HTMLElement>(selector)
      if (!thumb) return
      thumb.style.opacity = on ? '1' : '0'
      if (!on) return
      thumb.style.width = `${on.offsetWidth}px`
      // offsetLeft ignores transforms: the thumb's own offset is where it rests
      thumb.style.transform = `translateX(${on.offsetLeft - thumb.offsetLeft}px)`
    }
    place()
    document.fonts.ready.then(place)
    const ro = new ResizeObserver(place)
    ro.observe(el)
    return () => ro.disconnect()
  }, [root, selector, key])
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  fit,
}: {
  value: T
  options: { value: T; label: ReactNode; title?: string }[]
  onChange: (v: T) => void
  label: string
  /** each segment as wide as its label, for labels of very different lengths */
  fit?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  useThumb(ref, '[aria-pressed="true"]', value)
  useEdgeFade(ref)
  return (
    <div className={`segmented hfade${fit ? ' segmented--fit' : ''}`} role="group" aria-label={label} ref={ref}>
      <span className="segmented__thumb" data-thumb />
      {options.map((o) => (
        <button key={o.value} className="segmented__item" type="button" aria-pressed={o.value === value} title={o.title} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Switch({ on, onChange, label }: { on: boolean; onChange: (on: boolean) => void; label: string }) {
  return <button className="switch round" type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} />
}

/** a row in a popover menu: label on the left, a control or value on the right */
export function Row({ label, children, onClick, value }: { label: ReactNode; children?: ReactNode; onClick?: () => void; value?: ReactNode }) {
  if (onClick)
    return (
      <button className="menu__row" type="button" onClick={onClick}>
        <span>{label}</span>
        <span className="menu__val">{value}</span>
        <Icon name="arrow-r" sm />
      </button>
    )
  return (
    <div className="menu__row menu__row--static">
      <span>{label}</span>
      {children}
    </div>
  )
}
