import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { nameOf } from '../data/format'
import type { Live } from '../data/protocol'
import { cityOf, engine, openFlightOnMap } from './engine'
import { SQUAWKS } from './Panel'
import { useApp } from './store'
import { Icon } from './ui/kit'
import { enter } from './ui/motion'

/*
 * Emergencies as they happen. Every few seconds the feed worker says which aircraft squawk an
 * emergency; the count goes to the Alerts tab, and an aircraft that starts squawking while Stratum
 * is open gets a notice at the top. Those already squawking when the world picture first arrives
 * are only counted: a page opened on five notices at once would teach the reader to ignore them.
 */

const POLL_MS = 8_000
/** over the map they hang under the header; over a page, where the top is its title, at the bottom */
const fromY = () => (useApp.getState().page === 'map' ? -16 : 16)
const SHOW_MS = 30_000
const MAX = 3

interface Notice {
  a: Live
  around: string
}

export function Notices() {
  const [list, setList] = useState<Notice[]>([])
  const known = useRef<Set<string> | null>(null)

  useEffect(() => {
    let live = true
    let t = 0
    const poll = async () => {
      try {
        await check()
      } catch {
        /* a failed round is retried with the next one: the count must never stop */
      }
      if (live) t = window.setTimeout(poll, POLL_MS)
    }
    const check = async () => {
      const e = engine()
      const status = useApp.getState().status
      if (!e || !status || status.mode === 'offline') return
      const { now } = await e.feed.alerts()
      if (!live) return
      // the count is whatever the data shows, the snapshot included
      useApp.setState({ emergencies: now.length })
      // notices only for live data, and only once the whole world has been seen: before that a
      // squawk "appearing" is just the picture filling in
      if (status.global && !status.global.partial && status.mode !== 'snapshot') {
        if (!known.current) known.current = new Set(now.map((a) => a.hex))
        else {
          const fresh = now.filter((a) => !known.current!.has(a.hex) && !a.onGround)
          for (const a of now) known.current.add(a.hex)
          // turned off in the settings: still counted (and remembered, so turning them back on
          // does not bring up the ones already going), just not called out
          if (fresh.length && useApp.getState().settings.alertNotices) {
            const notes = await Promise.all(
              fresh.map(async (a) => {
                // the place name is a nicety: the notice never waits long for the airports file
                const ap = await Promise.race([e.nearestLarge(a.lat, a.lon), new Promise<null>((r) => setTimeout(() => r(null), 3000))])
                return { a, around: ap ? `Around ${cityOf(ap.city) || ap.name}` : '' }
              }),
            )
            if (live) setList((l) => [...notes, ...l].slice(0, MAX))
          }
        }
      }
    }
    t = window.setTimeout(poll, 2000)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [])

  const drop = (hex: string) => setList((l) => l.filter((n) => n.a.hex !== hex))
  // turned off: the ones on screen go too
  const on = useApp((s) => s.settings.alertNotices)
  useEffect(() => {
    if (!on) setList([])
  }, [on])

  return (
    <div className="notices" role="region" aria-label="Notices">
      <DataNotice />
      {list.map((n) => (
        <NoticeCard key={n.a.hex} n={n} onClose={() => drop(n.a.hex)} />
      ))}
    </div>
  )
}

/*
 * When the data is not live, said once, where it is seen on every screen: the map's status line
 * says it too, but a page has no status line, and an empty map with a small red dot in a corner
 * reads as broken. A slow source (positions a few minutes old) is not called out here: the status
 * line covers that, and it comes and goes on its own.
 */
const DATA_NOTES = {
  offline: {
    head: 'No live data',
    text: 'The position sources are not answering. Stratum keeps trying and fills in by itself.',
  },
  snapshot: {
    head: 'Recorded snapshot',
    text: 'Showing a saved sample of aircraft positions from adsb.lol.',
  },
} as const

function DataNotice() {
  const mode = useApp((s) => s.status?.mode)
  // dismissed for this state only: if it changes (snapshot, then nothing at all), it is said again
  const [closed, setClosed] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const note = mode === 'offline' || mode === 'snapshot' ? DATA_NOTES[mode] : null
  const shown = note && closed !== mode

  useLayoutEffect(() => {
    if (!shown || !ref.current || useApp.getState().settings.reduceMotion) return
    enter(ref.current, { y: fromY(), scale: 0.96 }, { duration: 0.65 })
  }, [shown, mode])

  if (!shown) return null
  return (
    <div className={`notice notice--data panel${mode === 'offline' ? ' notice--down' : ''}`} role="status" ref={ref}>
      <span className="notice__dot" aria-hidden="true" />
      <div className="notice__text">
        <strong>{note.head}</strong>
        <span className="label notice__more">{note.text}</span>
      </div>
      <button className="icon-btn icon-btn--sm icon-btn--close" type="button" aria-label="Dismiss" title="Dismiss" onClick={() => setClosed(mode!)}>
        <Icon name="close" sm />
      </button>
    </div>
  )
}

function NoticeCard({ n, onClose }: { n: Notice; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [held, setHeld] = useState(false)
  const close = useRef(onClose)
  close.current = onClose

  useLayoutEffect(() => {
    if (!ref.current || useApp.getState().settings.reduceMotion) return
    enter(ref.current, { y: fromY(), scale: 0.96 }, { duration: 0.65 })
  }, [])

  // it goes by itself after a while, unless the pointer is resting on it
  useEffect(() => {
    if (held) return
    const t = setTimeout(() => close.current(), SHOW_MS)
    return () => clearTimeout(t)
  }, [held])

  const { a } = n
  const what = SQUAWKS[a.squawk] ?? 'Emergency declared'
  return (
    <div className="notice panel" role="alert" ref={ref} onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)}>
      <span className="notice__dot" aria-hidden="true" />
      <div className="notice__text">
        <strong>
          <span className="code">{nameOf(a)}</span> · {what.toLowerCase()}
        </strong>
        <span className="label">{[a.squawk && `Squawk ${a.squawk}`, n.around].filter(Boolean).join(' · ')}</span>
      </div>
      <button
        className="btn btn--sm btn--quiet"
        type="button"
        onClick={() => {
          onClose()
          void openFlightOnMap(a.hex, a.lat, a.lon)
        }}
      >
        Show
      </button>
      <button className="icon-btn icon-btn--sm icon-btn--close" type="button" aria-label="Dismiss" title="Dismiss" onClick={onClose}>
        <Icon name="close" sm />
      </button>
    </div>
  )
}
