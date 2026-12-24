import { useEffect, useRef, useState } from 'react'
import { age, group } from '../data/format'
import type { FeedStatus } from '../data/protocol'
import { engine } from './engine'
import { type AirportsMode, useApp } from './store'
import { Icon, Popover, Segmented, Switch } from './ui/kit'
import { Num } from './ui/Num'

/* What sits on the map's edges: the data status and legend bottom-left, the controls bottom-right. */

const SOURCE: Record<string, string> = { flyitaly: 'FlyItalyADSB', 'adsb.fi': 'adsb.fi', 'adsb.lol': 'adsb.lol', opensky: 'OpenSky', snapshot: 'snapshot' }

/** re-render once a second, for "4 s ago" */
function useTick() {
  const [, set] = useState(0)
  useEffect(() => {
    const t = setInterval(() => set((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [])
}

function describe(s: FeedStatus | null) {
  if (!s) return { dot: '', text: 'Connecting…', detail: '' }
  const layer = s.area ?? s.global
  const src = layer ? SOURCE[layer.src] : ''
  const old = layer ? age(Date.now() / 1000 - layer.at + layer.ageS) : ''
  switch (s.mode) {
    case 'loading':
      return { dot: '', text: 'Loading…', detail: '' }
    case 'live':
      return { dot: 'live', text: 'aircraft', detail: `${src} · ${old}` }
    case 'delayed':
      return { dot: 'delayed', text: 'aircraft', detail: `${src} · ${old} old` }
    case 'snapshot':
      return { dot: 'delayed', text: 'aircraft', detail: 'recorded snapshot' }
    case 'offline':
      return { dot: 'alert', text: 'No data', detail: 'sources not answering' }
  }
}

export function StatusBar() {
  const status = useApp((s) => s.status)
  const metric = useApp((s) => s.settings.units === 'metric')
  useTick()
  const d = describe(status)
  const count = status && status.mode !== 'loading' && status.mode !== 'offline'
  const title = status?.error ? `Last error: ${status.error}` : status?.mode === 'live' ? 'Positions arrive every few seconds' : undefined
  return (
    <div className="statusbar panel">
      {/* not a live region: the count and the age change every few seconds, and a screen reader
          would read them out each time. A change of state (no data, a snapshot) is announced by
          the notice at the top */}
      <div className="statusbar__live" title={title}>
        {d.dot && <span className={`dot dot--${d.dot}`} />}
        {count && (
          <span className="num">
            <Num text={group(status.aircraft)} />
          </span>
        )}
        <span className={count ? 'statusbar__dim' : ''}>{d.text}</span>
        {d.detail && <span className="statusbar__dim num">· {d.detail}</span>}
        {/* its licence asks for a credit where the data is seen */}
        {[status?.area?.src, status?.global?.src].includes('flyitaly') && status?.mode !== 'snapshot' && (
          <a className="statusbar__dim statusbar__credit" href="https://flyitalyadsb.com" target="_blank" rel="noopener noreferrer" title="Flight data: FlyItalyADSB (flyitalyadsb.com), CC BY-SA 4.0">
            <span>FlyItalyADSB</span>
            <span>CC BY-SA 4.0</span>
          </a>
        )}
      </div>
      <span className="statusbar__sep" />
      <div className="legend" aria-label="Altitude legend: lighter is higher">
        <span className="statusbar__dim">Altitude</span>
        <span className="legend__ramp" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
          <i />
        </span>
        <span className="statusbar__dim num">{metric ? '0 – 12k m' : '0 – 40k ft'}</span>
      </div>
    </div>
  )
}

export function MapControls() {
  const projection = useApp((s) => s.projection)
  const setProjection = useApp((s) => s.setProjection)
  const [layersOpen, setLayersOpen] = useState(false)
  const [full, setFull] = useState(!!document.fullscreenElement)
  const bar = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', on)
    return () => document.removeEventListener('fullscreenchange', on)
  }, [])

  return (
    <div className="ctrl-bar panel mapctrl" role="toolbar" aria-label="Map controls" ref={bar}>
      <span className="viewtoggle" role="group" aria-label="Globe or flat map">
        <button className="icon-btn" type="button" aria-pressed={projection === 'globe'} aria-label="Globe" title="Globe" onClick={() => setProjection('globe')}>
          <Icon name="globe" />
        </button>
        <button className="icon-btn" type="button" aria-pressed={projection === 'mercator'} aria-label="Flat map" title="Flat map" onClick={() => setProjection('mercator')}>
          <Icon name="map" />
        </button>
      </span>
      <span className="ctrl-bar__sep" />
      <button className="icon-btn" type="button" aria-label="Layers" title="Layers" aria-expanded={layersOpen} aria-pressed={layersOpen} onClick={() => setLayersOpen(!layersOpen)}>
        <Icon name="layers" />
      </button>
      <button className="icon-btn" type="button" aria-label="Back to my region" title="Back to my region" onClick={() => engine()?.home()}>
        <Icon name="locate" />
      </button>
      <button
        className="icon-btn mapctrl__full"
        type="button"
        aria-label={full ? 'Exit full screen' : 'Full screen'}
        title={full ? 'Exit full screen' : 'Full screen'}
        onClick={() => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen())}
      >
        <Icon name={full ? 'shrink' : 'expand'} />
      </button>
      <span className="ctrl-bar__sep mapctrl__zoom" />
      <button className="icon-btn mapctrl__zoom" type="button" aria-label="Zoom out" title="Zoom out" onClick={() => engine()?.zoomBy(-1)}>
        <Icon name="minus" />
      </button>
      <button className="icon-btn mapctrl__zoom" type="button" aria-label="Zoom in" title="Zoom in" onClick={() => engine()?.zoomBy(1)}>
        <Icon name="plus" />
      </button>
      {/* over the bar, right edges aligned: the bar is in the corner, so the menu opens inwards */}
      <Popover open={layersOpen} onClose={() => setLayersOpen(false)} anchor={bar} up className="menu layerpop" label="Layers">
        <LayersMenu />
      </Popover>
    </div>
  )
}

function LayersMenu() {
  const layers = useApp((s) => s.layers)
  const set = useApp((s) => s.setLayer)
  return (
    <>
      <div className="menu__section">
        <div className="menu__head label">Airports</div>
        <Segmented<AirportsMode>
          label="Airports"
          value={layers.airports}
          options={[
            { value: 'all', label: 'All' },
            { value: 'major', label: 'Major' },
            { value: 'off', label: 'Off' },
          ]}
          onChange={(v) => set('airports', v)}
        />
      </div>
      <hr className="hairline" />
      <label className="menu__row menu__row--static">
        <span>Callsigns</span>
        <Switch on={layers.labels} onChange={(v) => set('labels', v)} label="Callsigns next to aircraft" />
      </label>
      <label className="menu__row menu__row--static">
        <span>Day and night</span>
        <Switch on={layers.night} onChange={(v) => set('night', v)} label="Day and night" />
      </label>
      <label className="menu__row menu__row--static">
        <span>
          Precipitation radar
          <span className="menu__sub">RainViewer</span>
        </span>
        <Switch on={layers.radar} onChange={(v) => set('radar', v)} label="Precipitation radar" />
      </label>
    </>
  )
}
