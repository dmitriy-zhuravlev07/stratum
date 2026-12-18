import { gsap } from 'gsap'

/*
 * How things move. Two kinds of curve, one for each kind of change:
 *
 * - a thing that moves (a window, a sheet, a row) moves like a mass on a damped spring: it starts
 *   at once, overshoots its place by a hair and settles, instead of sliding to a stop on a fixed curve;
 * - a thing that only fades fades quickly on a plain decelerating curve: opacity has nothing to
 *   overshoot, and a fade as long as the move reads as sluggish.
 *
 * The springs are real ones (the solution of a damped oscillator), squeezed into the tween's
 * duration so that they have settled by its end. A spring can start with the finger's speed, so a
 * flicked sheet carries on at the speed it was let go instead of starting again from rest.
 */

/**
 * A damped spring as an ease, from 0 to 1 over the tween. `damping` below 1 overshoots (0.7 is
 * lively, 0.85 calm); `v0` is the speed it starts with, in distances per duration.
 */
export function spring(damping: number, v0 = 0): (t: number) => number {
  const a = 7 // the envelope is e^-7 by the end: settled to a thousandth
  const w = a / damping
  const wd = w * Math.sqrt(1 - damping * damping)
  const raw = (t: number) => 1 - Math.exp(-a * t) * (Math.cos(wd * t) + ((a - v0) / wd) * Math.sin(wd * t))
  const end = raw(1)
  // what is left of the oscillation at the end is folded in at the last moment
  return (t: number) => (t >= 1 ? 1 : raw(t) + t ** 6 * (1 - end))
}

/** lively: popovers, notices, rows */
gsap.registerEase('spring', spring(0.72))
/** calm: whole windows and pages, where a big overshoot would wobble */
gsap.registerEase('spring.soft', spring(0.86))

/**
 * The CSS twin of `spring`, as a linear() curve. Not called at run time: it is how the
 * --ease-spring and --ease-spring-soft values in tokens.css were made (cssSpring(), cssSpring(0.86)).
 */
export const cssSpring = (damping = 0.72, n = 28) => {
  const f = spring(damping)
  return `linear(${Array.from({ length: n + 1 }, (_, i) => +f(i / n).toFixed(3)).join(', ')})`
}

type Vars = gsap.TweenVars

/**
 * Comes in: moves from `from` on a spring while it fades in on its own, shorter curve.
 * Opacity in `from` is the start of the fade (0 when left out).
 */
export function enter(targets: gsap.TweenTarget, from: Vars, o: { duration?: number; ease?: string; stagger?: number; delay?: number; clear?: boolean } = {}) {
  const { opacity = 0, ...move } = from
  const { duration = 0.6, ease = 'spring', stagger = 0, delay = 0, clear = true } = o
  const to: Vars = {}
  for (const k of Object.keys(move)) to[k] = k === 'scale' ? 1 : 0
  gsap.fromTo(targets, { opacity }, { opacity: 1, duration: Math.min(0.3, duration * 0.5), ease: 'power2.out', stagger, delay, ...(clear ? { clearProps: 'opacity' } : {}) })
  if (Object.keys(move).length)
    gsap.fromTo(targets, move, { ...to, duration, ease, stagger, delay, ...(clear ? { clearProps: 'transform' } : {}) })
}

// for the console while developing
if (import.meta.env.DEV) Object.assign(window, { gsap })
