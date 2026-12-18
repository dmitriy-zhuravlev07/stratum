import { useEffect, useState } from 'react'
import { loadAirlines } from '../../data/airlines'
import { SILHOUETTES } from '../../map/silhouettes'
import { engine } from '../engine'
import { PageLink } from '../Header'
import { useApp } from '../store'
import { Icon } from '../ui/kit'
import { safeDecode } from '../url'

/*
 * An address that leads nowhere. What an aircraft does when it has nowhere to go yet: it holds.
 * A holding pattern, drawn the way charts draw it, flown in right-hand turns. If part of the address reads like an airport or
 * airline code (/lhr, /airline/baw/x), the page says where it probably meant to go.
 */

interface Guess {
  label: string
  go: () => void
}

function useGuess(word: string) {
  const [guess, setGuess] = useState<Guess | null>(null)
  useEffect(() => {
    setGuess(null) // a guess for the previous address no longer applies
    const up = word.toUpperCase()
    if (!/^[A-Z0-9]{3,4}$/.test(up)) return
    let live = true
    void (async () => {
      const e = engine()
      const all = e ? await e.allAirports() : []
      const ap = all.find((a) => a.icao === up) ?? all.find((a) => a.iata === up)
      if (ap) {
        if (live) setGuess({ label: `${ap.name} · ${ap.iata || ap.icao}`, go: () => useApp.getState().openAirport(ap.icao) })
        return
      }
      const al = /^[A-Z]{3}$/.test(up) ? (await loadAirlines().catch(() => null))?.byIcao.get(up) : undefined
      if (al && live) setGuess({ label: `${al.name} · ${al.icao}`, go: () => useApp.getState().openAirline(al.icao) })
    })()
    return () => {
      live = false
    }
  }, [word])
  return guess
}

const focusSearch = () => document.querySelector<HTMLInputElement>('.search__input')?.focus()

/* the racetrack: two legs and two half turns, flown clockwise (right-hand turns) */
const W = 400
const H = 170
const R = 62
const L = 190
const CX = W / 2
const CY = H / 2
const X0 = CX - L / 2
const X1 = CX + L / 2
const TRACK = `M${X0},${CY - R} H${X1} A${R},${R} 0 0 1 ${X1},${CY + R} H${X0} A${R},${R} 0 0 1 ${X0},${CY - R} Z`

function Holding({ still }: { still: boolean }) {
  return (
    <svg className="nf__hold" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="An aircraft in a holding pattern">
      <path id="nf-track" className="nf__track" d={TRACK} />
      {/* outbound and inbound arrows, as on a chart */}
      <path className="nf__arrow" d={`M${CX + 6},${CY - R} l-9,-5 v10 z`} />
      <path className="nf__arrow" d={`M${CX - 6},${CY + R} l9,-5 v10 z`} />
      <text className="nf__num" x={CX} y={CY} dominantBaseline="central" textAnchor="middle">
        404
      </text>
      <g className="nf__plane">
        {!still && (
          <animateMotion dur="16s" repeatCount="indefinite" rotate="auto">
            <mpath href="#nf-track" />
          </animateMotion>
        )}
        <g transform={still ? `translate(${CX - 40},${CY - R}) rotate(90)` : 'rotate(90)'}>
          <circle r={15} className="nf__halo" />
          <path d={SILHOUETTES.jet.path} transform="translate(-12,-12)" />
        </g>
      </g>
    </svg>
  )
}

export function NotFoundPage() {
  const [path, setPath] = useState(() => safeDecode(location.pathname))
  // Back and Forward between two addresses that lead nowhere keep this page: it follows the address
  useEffect(() => {
    const onPop = () => setPath(safeDecode(location.pathname))
    addEventListener('popstate', onPop)
    return () => removeEventListener('popstate', onPop)
  }, [])
  const still = useApp((s) => s.settings.reduceMotion)
  // the last part of the address that could be a code: /airline/baw/x → BAW
  const word = path.split('/').filter((p) => /^[a-z0-9]{3,4}$/i.test(p)).pop() ?? ''
  const guess = useGuess(word)

  return (
    <main className="page">
      <div className="page__inner nf">
        <Holding still={still} />
        <h1 className="nf__title">This page isn’t on the map</h1>
        <p className="nf__lead">
          There’s no page at <span className="nf__path">{path}</span>. It may never have existed, or it has moved.
        </p>

        {guess && (
          <button className="nf__guess" type="button" onClick={guess.go}>
            <span className="label">Did you mean</span>
            <span className="nf__guess-name">{guess.label}</span>
            <Icon name="arrow-r" sm />
          </button>
        )}

        <div className="nf__ways">
          <PageLink page="map" className="btn btn--primary">
            Back to the live map
          </PageLink>
          <button className="btn btn--ghost nf__search" type="button" onClick={focusSearch}>
            Search instead
          </button>
        </div>
      </div>
    </main>
  )
}
