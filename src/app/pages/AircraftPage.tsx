import { useEffect, useState } from 'react'
import { loadAirlines } from '../../data/airlines'
import { typeName } from '../../data/aircraftTypes'
import { regionName } from '../../data/countries'
import { age, altitudeParts, speedParts, verticalRate } from '../../data/format'
import { aircraftInfo, flagUrl, photoOf } from '../../data/lookups'
import { airlineOf, type Live } from '../../data/protocol'
import { countryOfHex } from '../../data/registry'
import { routeFits, routeFor } from '../../map/selection'
import { SILHOUETTES, silhouetteFor } from '../../map/silhouettes'
import { engine } from '../engine'
import { Figure, Group, Item, PhotoBlock, RouteBlock, useLoad, useNow } from '../Panel'
import { useApp, useNoData } from '../store'
import { Icon } from '../ui/kit'
import { Back } from './Back'

/*
 * One aircraft, the machine rather than the flight: who it is (registration, type, owner, country,
 * from adsbdb), a photo (Planespotters, credited), and where it is now if it is in the live data.
 * Reached from the flight card; the address takes a registration or a Mode S address.
 */

const REFRESH_MS = 5_000
const HEX = /^[0-9A-F]{6}$/


const plain = (reg: string) => reg.replace(/-/g, '').toUpperCase()

export function AircraftPage() {
  const key = useApp((s) => s.pageReg)
  if (!key) return null
  return <AircraftView key={key} k={key} />
}

function AircraftView({ k }: { k: string }) {
  useApp((s) => s.settings.units)
  useNow(1000)
  const byHex = HEX.test(k)
  const info = useLoad(k, () => aircraftInfo(k))
  const [live, setLive] = useState<Live | null | undefined>(undefined)

  // where it is now: looked up in everything loaded, every few seconds
  const hexKnown = info?.hex || (byHex ? k.toLowerCase() : '')
  useEffect(() => {
    if (info === undefined && !byHex) return // a registration: wait for adsbdb's Mode S address
    let on = true
    let t = 0
    const load = async () => {
      const e = engine()
      if (!e) return void (t = window.setTimeout(load, 100))
      const list = await e.feed.search(hexKnown || k)
      if (!on) return
      setLive(list.find((a) => (hexKnown ? a.hex === hexKnown : plain(a.reg) === plain(k))) ?? null)
      t = window.setTimeout(load, REFRESH_MS)
    }
    load()
    return () => {
      on = false
      clearTimeout(t)
    }
  }, [k, byHex, hexKnown, info])

  const hex = hexKnown || live?.hex || ''
  const photo = useLoad(hex, () => (hex ? photoOf(hex) : Promise.resolve(null)))
  const reg = info?.registration || live?.reg || (byHex ? '' : k)
  const type = info?.icaoType || live?.type || ''
  const model = info?.model || typeName.get(type) || type
  const cc = info?.cc || countryOfHex(hex)
  const country = info?.country || (cc ? regionName(cc) : '')

  useEffect(() => {
    document.title = `${reg || hex.toUpperCase() || k} — Stratum`
  }, [reg, hex, k])

  if (info === null && live === null)
    return (
      <main className="page">
        <div className="page__inner">
          <h1 className="page__title">No aircraft {k}</h1>
          <p className="page__lead">Neither the aircraft register Stratum asks (adsbdb) nor the live data knows this {byHex ? 'Mode S address' : 'registration'}.</p>
          <button className="btn btn--quiet" type="button" onClick={() => useApp.getState().setPage('flights')}>
            All flights
          </button>
        </div>
      </main>
    )

  const showOnMap = () => {
    if (!live) return
    useApp.getState().setPage('map')
    engine()?.showFlight(live)
  }

  return (
    <main className="page page--wide">
      <div className="page__inner">
        <Back up="flights" />
        <header className="page__head apage__head">
          <div>
            <p className="apage__codes code">
              {type && <span>{type}</span>}
              {hex && <span className={type ? 'apage__icao' : ''}>{hex.toUpperCase()}</span>}
            </p>
            <h1 className="page__title code">{reg || hex.toUpperCase() || k}</h1>
            <p className="page__sub label apage__place">
              {flagUrl(cc) && <img className="flag" src={flagUrl(cc)} alt="" />}
              {[model, info?.owner, country].filter(Boolean).join(' · ') || (info === undefined ? 'Looking it up…' : 'Not in the aircraft register Stratum asks')}
            </p>
          </div>
          {live && (
            <div className="apage__actions">
              <button className="btn btn--quiet btn--sm" type="button" onClick={showOnMap}>
                <Icon name="map" sm />
                Show on the map
              </button>
            </div>
          )}
        </header>

        <div className="acpage__grid">
          <section className="apanel acpage__photo">
            {photo ? (
              <PhotoBlock photo={photo} />
            ) : (
              <div className="acpage__nophoto">
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d={SILHOUETTES[silhouetteFor(live?.category ?? 0)].path} />
                </svg>
                <p className="label">{photo === undefined ? 'Looking for a photo…' : 'No photo of this aircraft on Planespotters yet'}</p>
              </div>
            )}
          </section>
          <Now live={live} onMap={showOnMap} />
        </div>

        <section className="apanel acpage__details">
          <Group title="Aircraft">
            <Item label="Registration" className="code">
              {reg || '–'}
            </Item>
            <Item label="Mode S address" className="code">
              {hex ? hex.toUpperCase() : '–'}
            </Item>
            <Item label="Type">
              {type ? (
                <>
                  <span className="code">{type}</span>
                  {typeName.get(type) && <span className="card__muted card__after">{typeName.get(type)}</span>}
                </>
              ) : (
                '–'
              )}
            </Item>
            <Item label="Model">{info?.model || '–'}</Item>
            <Item label="Owner">{info?.owner || '–'}</Item>
            <Item label="Registered in">
              {country ? (
                <span className="card__place">
                  {flagUrl(cc) && <img className="flag" src={flagUrl(cc)} alt="" />}
                  {country}
                </span>
              ) : (
                '–'
              )}
            </Item>
          </Group>
          <p className="label acpage__source">Register data from adsbdb, the photo from Planespotters. Where it is now from the live data.</p>
        </section>
      </div>
    </main>
  )
}

/* ---------------- where it is now ---------------- */

function Now({ live, onMap }: { live: Live | null | undefined; onMap: () => void }) {
  const down = useNoData()
  const code = airlineOf(live?.callsign ?? '')
  const airline = useLoad(code, async () => (code ? ((await loadAirlines().catch(() => null))?.byIcao.get(code)?.name ?? '') : ''))
  // the published route, only if it fits where the aircraft is and where it is heading
  const route = useLoad(live?.callsign ?? '', () => (live?.callsign ? routeFor(live.callsign) : Promise.resolve(null)))
  const fits = route && live && routeFits(route, live) ? route : null

  if (live === undefined)
    return (
      <section className="apanel">
        <h2 className="card__sec label">Now</h2>
        <p className="label">Looking for it in the live data…</p>
      </section>
    )
  if (!live)
    return (
      <section className="apanel acpage__now">
        <h2 className="card__sec label">Now</h2>
        <p className="acpage__state">{down ? 'No live data' : 'Not in the air right now'}</p>
        <p className="label acpage__why">
          {down
            ? 'The position sources are not answering, so Stratum cannot tell where it is now.'
            : 'Stratum sees an aircraft only while it transmits its position, and this one is not in the current picture: parked, out of coverage, or not flying today.'}
        </p>
      </section>
    )

  const seen = Date.now() / 1000 - live.fixEpoch
  return (
    <section className="apanel acpage__now">
      <h2 className="card__sec label">
        Now
        <span className="card__sec-end">
          <span className="dot dot--live acpage__dot" aria-hidden="true" />
          {age(seen)} ago
        </span>
      </h2>
      <div className="acpage__flight">
        <button className="acpage__callsign code" type="button" onClick={onMap} title="Open the flight on the map">
          {live.callsign || live.reg || live.hex.toUpperCase()}
        </button>
        <span className="label">{[airline, live.onGround ? 'on the ground' : 'flying'].filter(Boolean).join(' · ')}</span>
      </div>
      {fits && <RouteBlock a={live} route={fits} />}
      <div className="figures">
        <Figure label="Altitude" parts={altitudeParts(live.altFt, live.onGround)} />
        <Figure label="Speed" parts={speedParts(live.speedKt)} />
        <Figure label="Heading" parts={{ value: live.track == null ? '–' : String(Math.round(live.track)).padStart(3, '0'), unit: live.track == null ? '' : '°' }} />
      </div>
      <dl className="rows">
        <div>
          <dt>Vertical speed</dt>
          <dd className="num">{verticalRate(live.vRateFpm, live.onGround)}</dd>
        </div>
        <div>
          <dt>Squawk</dt>
          <dd className="code">{live.squawk || '–'}</dd>
        </div>
      </dl>
    </section>
  )
}
