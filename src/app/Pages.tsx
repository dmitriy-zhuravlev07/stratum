import { type ComponentType, lazy, type ReactNode, Suspense, useLayoutEffect, useRef } from 'react'
import { Crash } from './Crash'
import { useApp } from './store'
import { enter } from './ui/motion'

/* Inner pages: opaque, full height under the header, the map paused behind them. */

/*
 * Each page is its own chunk: the map, which is what most visits start on, does not download and
 * parse the code of eight pages it is not showing. Once the map has settled, the pages are fetched
 * in the background while the browser is idle, so opening one is still instant.
 */
const page = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) => {
  const view = lazy(() => load().then((m) => ({ default: m[name] })))
  return { view, load }
}

const PAGES = {
  flights: page(() => import('./pages/FlightsPage'), 'FlightsPage'),
  airport: page(() => import('./pages/AirportPage'), 'AirportPage'),
  airports: page(() => import('./pages/AirportsPage'), 'AirportsPage'),
  aircraft: page(() => import('./pages/AircraftPage'), 'AircraftPage'),
  airline: page(() => import('./pages/AirlinePage'), 'AirlinePage'),
  insights: page(() => import('./pages/InsightsPage'), 'InsightsPage'),
  alerts: page(() => import('./pages/AlertsPage'), 'AlertsPage'),
  about: page(() => import('./pages/AboutPage'), 'AboutPage'),
  notfound: page(() => import('./pages/NotFoundPage'), 'NotFoundPage'),
}

/** fetch every page's code once the browser has nothing better to do */
export function preloadPages() {
  const idle = window.requestIdleCallback ?? ((f: () => void) => setTimeout(f, 200))
  for (const p of Object.values(PAGES)) idle(() => void p.load().catch(() => {}))
}

export function PageView() {
  const current = useApp((s) => s.page)
  if (current === 'map') return null
  const View = PAGES[current].view
  return (
    <div className="page-host">
      {/* keyed by page: going to another page gives it a fresh chance */}
      <Crash key={current} what="This page">
        <Suspense fallback={<PageWait />}>
          <Entrance>
            <View />
          </Entrance>
        </Suspense>
      </Crash>
    </div>
  )
}

/**
 * The page comes in once its code is there (at once, when it was fetched ahead). Some pages first
 * show a line ("Finding EDDF…") and then the page proper in its place: that comes in too, softer.
 */
function Entrance({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const host = ref.current
    if (!host) return
    // a new page takes the focus, unless the reader is already busy inside it: from the header
    // (a section, a search result) the next Tab goes into the page, not on through the header
    const main = host.querySelector<HTMLElement>('main')
    const from = document.activeElement
    if (main && (!from || from === document.body || from.closest('.header'))) {
      main.tabIndex = -1
      main.focus({ preventScroll: true })
    }
    let shown = host.querySelector('.page__inner')
    if (shown && !useApp.getState().settings.reduceMotion) enter(shown, { y: 14 }, { duration: 0.7, ease: 'spring.soft' })
    const mo = new MutationObserver(() => {
      const inner = host.querySelector('.page__inner')
      if (!inner || inner === shown) return
      shown = inner
      // the page that held the focus was swapped for the real one: the focus moves over with it
      const next = host.querySelector<HTMLElement>('main')
      if (next && document.activeElement === document.body) {
        next.tabIndex = -1
        next.focus({ preventScroll: true })
      }
      if (!useApp.getState().settings.reduceMotion) enter(inner, { y: 8 }, { duration: 0.55, ease: 'spring.soft' })
    })
    mo.observe(host, { childList: true, subtree: true })
    return () => mo.disconnect()
  }, [])
  return (
    <div className="page-entrance" ref={ref}>
      {children}
    </div>
  )
}

/** only on a slow connection, and only after a moment: a quick load shows nothing at all */
function PageWait() {
  return (
    <div className="page-wait" role="status">
      <span className="label">Loading…</span>
    </div>
  )
}
