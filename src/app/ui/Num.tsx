import { useLayoutEffect, useRef } from 'react'
import { gsap } from 'gsap'
import { useApp } from '../store'

/*
 * A number that rolls to its new value instead of jumping: altitude, speed and the counts on the
 * pages change every few seconds, and a short roll shows which way they went. It takes the text as
 * it is already formatted ("35,000", "0.42", "045") and keeps that format while it rolls; anything
 * that isn't a plain number ("Ground", "–", "27L · 27R") is simply shown.
 */

interface Format {
  n: number
  dec: number
  comma: boolean
  /** leading zeros to keep: headings read "045" */
  pad: number
}

const NUMBER = /^(-?)(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?$/

function parse(s: string): Format | null {
  const m = NUMBER.exec(s)
  if (!m) return null
  const int = m[2]
  return {
    n: Number(m[1] + int.replace(/,/g, '') + (m[3] ?? '')),
    dec: m[3] ? m[3].length - 1 : 0,
    comma: int.includes(','),
    pad: int.length > 1 && int.startsWith('0') ? int.length : 0,
  }
}

function format(v: number, f: Format) {
  const s = f.comma ? v.toLocaleString('en-US', { minimumFractionDigits: f.dec, maximumFractionDigits: f.dec }) : v.toFixed(f.dec)
  return f.pad ? s.padStart(f.pad, '0') : s
}

const DURATION = 0.8

export function Num({ text }: { text: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  /** the value on screen right now, mid-roll included */
  const shown = useRef<number | null>(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const to = parse(text)
    const from = shown.current
    shown.current = to?.n ?? null
    const still = useApp.getState().settings.reduceMotion
    // a heading crossing north would roll the long way round: show it at once
    const wraps = to != null && from != null && to.pad > 0 && Math.abs(to.n - from) > 180
    if (!to || from == null || from === to.n || still || wraps) {
      el.textContent = text
      return
    }
    const o = { v: from }
    const tween = gsap.to(o, {
      v: to.n,
      duration: DURATION,
      // quick at first, then the last digits tick in slowly, like a counter coming to rest
      ease: 'expo.out',
      onUpdate: () => {
        shown.current = o.v
        el.textContent = format(o.v, to)
      },
      onComplete: () => {
        shown.current = to.n
        el.textContent = text
      },
    })
    return () => {
      tween.kill()
    }
  }, [text])

  // the text is written by the effect, so React never fights the roll over the node
  return <span ref={ref} />
}
