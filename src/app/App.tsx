import { useEffect, useRef } from 'react'
import { gsap } from 'gsap'
import sprite from './sprite.svg?raw'
import { mountEngine } from './engine'
import { syncUrl } from './url'
import { useApp } from './store'
import { Header } from './Header'
import { Filters } from './Filters'
import { MapControls, StatusBar } from './MapChrome'
import { Panel } from './Panel'
import { PageView, preloadPages } from './Pages'
import { Notices } from './Notices'
import { canDrawMap, NoMap } from './NoMap'

/*
 * The app: the map fills the screen, everything else floats over it in fixed places.
 *   top        header: brand, sections, search, settings
 *   left       filters, then what needs attention
 *   right      the selected flight or airport
 *   bottom     data status and legend on the left, map controls on the right
 * Inner pages cover the map with an opaque surface; the map stays loaded underneath.
 */

const drawable = canDrawMap()
const camera = syncUrl()

/* the single-letter keys; never while typing, never with a modifier (those are the browser's).
   Letters by their place on the keyboard as well as by what they type, so they work in any layout
   (in Cyrillic, G types п and ? is on another key) */
const pressed = (e: KeyboardEvent, letter: string) => e.code === `Key${letter.toUpperCase()}` || e.key.toLowerCase() === letter

function useKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target
      if (e.ctrlKey || e.metaKey || e.altKey || (t instanceof Element && t.closest('input, textarea, select, [contenteditable]'))) return
      const s = useApp.getState()
      if (e.key === '?' || (e.code === 'Slash' && e.shiftKey)) {
        e.preventDefault()
        useApp.setState({ settingsOpen: !s.settingsOpen })
      } else if (s.page !== 'map') return
      else if (pressed(e, 'f')) {
        if (s.selection?.kind === 'flight' && s.flight) useApp.setState({ following: !s.following })
      } else if (pressed(e, 'g')) s.setProjection(s.projection === 'globe' ? 'mercator' : 'globe')
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
}

function MapView() {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => void mountEngine(ref.current!, camera), [])
  // under a page the map is out of reach: not in the tab order, not read out
  const hidden = useApp((s) => s.page !== 'map')
  return <div className="app__map" ref={ref} aria-hidden={hidden || undefined} inert={hidden || undefined} />
}

export function App() {
  const page = useApp((s) => s.page)
  useKeys()
  const reduceMotion = useApp((s) => s.settings.reduceMotion)
  useEffect(() => {
    document.documentElement.classList.toggle('reduce-motion', reduceMotion)
    // every GSAP tween (windows, the sheet, counters) ends at once: one switch for all of them,
    // rather than a check in each place that animates
    gsap.globalTimeline.timeScale(reduceMotion ? 1000 : 1)
  }, [reduceMotion])
  // the pages' code, fetched in the background once the first screen has had its turn
  useEffect(() => {
    const t = setTimeout(preloadPages, 2500)
    return () => clearTimeout(t)
  }, [])
  useEffect(() => {
    const titles: Record<string, string> = { flights: 'Flights', airports: 'Airports', insights: 'Insights', alerts: 'Alerts', about: 'About the data', notfound: 'Page not found' }
    if (page === 'airport' || page === 'aircraft' || page === 'airline') return // these pages name their airport, their aircraft
    document.title = page === 'map' ? 'Stratum — Live Civil Aviation Monitor' : `${titles[page]} — Stratum`
  }, [page])
  return (
    <div className="app" data-page={page}>
      {/* not display: none: the logo uses a clip path, which a hidden SVG would not render */}
      <div className="app__sprite" aria-hidden="true" dangerouslySetInnerHTML={{ __html: sprite }} />
      {/* first in the document, so the keyboard meets the sections before the page; it is drawn over
          everything by its z-index, not by coming last */}
      <Header />
      {drawable ? (
        <>
          <MapView />
          <div className="app__chrome" aria-hidden={page !== 'map' || undefined} inert={page !== 'map' || undefined}>
            <Filters />
            <StatusBar />
            <MapControls />
            <Panel />
          </div>
          <PageView />
        </>
      ) : page === 'about' ? (
        <PageView />
      ) : (
        <NoMap />
      )}
      <Notices />
    </div>
  )
}
