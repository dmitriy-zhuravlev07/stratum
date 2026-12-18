import { useRef, useState } from 'react'
import { type Page, useApp } from './store'
import { pathOf } from './url'
import { Search } from './Search'
import { Icon, Popover, Segmented, Switch, useThumb } from './ui/kit'
import type { Units } from '../data/format'

/* The top bar: a floating panel like everything else on the map. Brand, sections, search, settings. */

const NAV: { page: Page; title: string }[] = [
  { page: 'map', title: 'Live map' },
  { page: 'flights', title: 'Flights' },
  { page: 'airports', title: 'Airports' },
  { page: 'insights', title: 'Insights' },
  { page: 'alerts', title: 'Alerts' },
]

/** on the menu button: a dot that says the Alerts inside have emergencies now */
function MenuCount() {
  const n = useApp((s) => (s.settings.alertCount ? s.emergencies : 0))
  return n ? <span className="header__menu-dot" aria-hidden="true" /> : null
}

/** the count on the Alerts tab: emergencies now */
function AlertCount() {
  const n = useApp((s) => (s.settings.alertCount ? s.emergencies : 0))
  if (!n) return null
  return (
    <span className="nav__count num" aria-label={`${n} emergency squawk${n === 1 ? '' : 's'} now`}>
      {n}
    </span>
  )
}

/** a link that changes the page without reloading, and still works as a link (new tab, copy) */
export function PageLink({
  page,
  className,
  children,
  current,
  onGo,
}: {
  page: Page
  className?: string
  children: React.ReactNode
  current?: boolean
  onGo?: () => void
}) {
  return (
    <a
      className={className}
      href={pathOf(page)}
      aria-current={current ? 'page' : undefined}
      onClick={(e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return
        e.preventDefault()
        useApp.getState().setPage(page)
        onGo?.()
      }}
    >
      {children}
    </a>
  )
}

const isCurrent = (n: Page, page: Page) => page === n || (n === 'airports' && page === 'airport') || (n === 'flights' && (page === 'aircraft' || page === 'airline'))

/** on a narrow screen the sections fold into a menu: the same list, one row each */
function SectionsMenu() {
  const page = useApp((s) => s.page)
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLDivElement>(null)
  return (
    <div className="anchor header__menu" ref={anchor}>
      <button className="icon-btn" type="button" aria-label="Sections" title="Sections" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="menu" />
        <MenuCount />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} className="menu sections" label="Sections">
        {NAV.map((n) => (
          <PageLink key={n.page} page={n.page} className="menu__row sections__row" current={isCurrent(n.page, page)} onGo={() => setOpen(false)}>
            <span>{n.title}</span>
            {n.page === 'alerts' ? <AlertCount /> : <span />}
            <span />
          </PageLink>
        ))}
      </Popover>
    </div>
  )
}

export function Header() {
  const page = useApp((s) => s.page)
  const nav = useRef<HTMLElement>(null)
  useThumb(nav, '[aria-current="page"]', page)
  return (
    <header className="header panel">
      <PageLink page="map" className="brand">
        <svg className="brand__mark" aria-hidden="true">
          <use href="#logo-c" />
        </svg>
        <span className="brand__word">Stratum</span>
      </PageLink>
      <nav className="nav" aria-label="Sections" ref={nav}>
        <span className="nav__thumb" data-thumb />
        {NAV.map((n) => (
          <PageLink key={n.page} page={n.page} className="nav__item" current={isCurrent(n.page, page)}>
            {n.title}
            {n.page === 'alerts' && <AlertCount />}
          </PageLink>
        ))}
      </nav>
      <div className="header__end">
        <Search />
        <Settings />
        <SectionsMenu />
      </div>
    </header>
  )
}

const UNITS: { value: Units; label: string; title: string }[] = [
  { value: 'aviation', label: 'Aviation', title: 'Feet, knots, nautical miles, flight levels' },
  { value: 'metric', label: 'Metric', title: 'Metres, km/h, kilometres' },
  { value: 'imperial', label: 'Imperial', title: 'Feet, mph, miles' },
]

const KEYS: [string, string][] = [
  ['Ctrl K', 'Search'],
  ['Esc', 'Close, deselect'],
  ['+ −', 'Zoom'],
  ['← ↑ → ↓', 'Move the map'],
  ['F', 'Follow the selected flight'],
  ['G', 'Globe or flat map'],
  ['?', 'These keys'],
]

function Settings() {
  const open = useApp((s) => s.settingsOpen)
  const setOpen = (settingsOpen: boolean) => useApp.setState({ settingsOpen })
  const anchor = useRef<HTMLDivElement>(null)
  const settings = useApp((s) => s.settings)
  const set = useApp((s) => s.setSettings)
  return (
    <div className="anchor" ref={anchor}>
      <button className="icon-btn" type="button" aria-label="Settings" title="Settings" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="settings" />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} className="menu settings" label="Settings">
        <div className="menu__section">
          <div className="menu__head label">Units</div>
          <Segmented label="Units" value={settings.units} options={UNITS} onChange={(units) => set({ units })} />
          <p className="menu__note">{UNITS.find((u) => u.value === settings.units)!.title}</p>
        </div>
        <hr className="hairline" />
        <label className="menu__row menu__row--static">
          <span>Reduce motion</span>
          <Switch on={settings.reduceMotion} onChange={(reduceMotion) => set({ reduceMotion })} label="Reduce motion" />
        </label>
        <hr className="hairline" />
        {/* the Alerts page itself stays: these only say whether Stratum calls out to you */}
        <div className="menu__head label menu__head--rows">Emergency squawks</div>
        <label className="menu__row menu__row--static">
          <span>Count on Alerts</span>
          <Switch on={settings.alertCount} onChange={(alertCount) => set({ alertCount })} label="Count of emergency squawks on Alerts" />
        </label>
        <label className="menu__row menu__row--static">
          <span>Notify when one starts</span>
          <Switch on={settings.alertNotices} onChange={(alertNotices) => set({ alertNotices })} label="Notify when an emergency squawk starts" />
        </label>
        <hr className="hairline" />
        <div className="menu__section">
          <div className="menu__head label">Keyboard</div>
          <dl className="keys">
            {KEYS.map(([k, what]) => (
              <div key={k}>
                <dt>
                  {k.split(' ').map((p) => (
                    <span className="kbd" key={p}>
                      {p}
                    </span>
                  ))}
                </dt>
                <dd>{what}</dd>
              </div>
            ))}
          </dl>
        </div>
        <hr className="hairline" />
        <PageLink page="about" className="menu__row" onGo={() => setOpen(false)}>
          <span>About the data</span>
          <span />
          <Icon name="arrow-r" sm />
        </PageLink>
      </Popover>
    </div>
  )
}
