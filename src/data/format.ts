import type { Live } from './protocol'

/*
 * Numbers as the reader wants them. Aviation units by default (ft, kt, nm, flight levels);
 * metric and imperial on request. One module-level setting, read by the tooltip, the labels and
 * the cards alike.
 */

export type Units = 'aviation' | 'metric' | 'imperial'

let units: Units = 'aviation'
export const setUnits = (u: Units) => void (units = u)
export const getUnits = () => units

export const group = (n: number) => Math.round(n).toLocaleString('en-US')

/** value and unit apart, for the big figures in a card */
export function altitudeParts(ft: number | null, onGround = false): { value: string; unit: string } {
  if (onGround) return { value: 'Ground', unit: '' }
  if (ft == null) return { value: '–', unit: '' }
  if (units === 'metric') return { value: group(Math.round((ft * 0.3048) / 10) * 10), unit: 'm' }
  return { value: group(Math.round(ft / 100) * 100), unit: 'ft' }
}

/** short form for tooltips and labels: flight levels above the transition in aviation units */
export function altitude(a: Pick<Live, 'altFt' | 'onGround'>) {
  if (a.onGround) return 'On ground'
  if (a.altFt == null) return '–'
  if (units === 'aviation' && a.altFt >= 18000) return `FL${Math.round(a.altFt / 100)}`
  const p = altitudeParts(a.altFt)
  return `${p.value} ${p.unit}`
}

export function speedParts(kt: number | null): { value: string; unit: string } {
  if (kt == null) return { value: '–', unit: '' }
  if (units === 'metric') return { value: group(kt * 1.852), unit: 'km/h' }
  if (units === 'imperial') return { value: group(kt * 1.15078), unit: 'mph' }
  return { value: group(kt), unit: 'kt' }
}

export const speed = (a: Pick<Live, 'speedKt'>) => {
  const p = speedParts(a.speedKt)
  return p.unit ? `${p.value} ${p.unit}` : p.value
}

export function verticalRate(fpm: number | null, onGround = false) {
  if (fpm == null || onGround) return '–'
  if (Math.abs(fpm) < 64) return 'Level'
  const sign = fpm > 0 ? '+' : '−'
  if (units === 'metric') return `${sign}${(Math.abs(fpm) * 0.00508).toFixed(1)} m/s`
  return `${sign}${group(Math.round(Math.abs(fpm) / 50) * 50)} ft/min`
}

export function distance(nm: number) {
  if (units === 'metric') return `${group(nm * 1.852)} km`
  if (units === 'imperial') return `${group(nm * 1.15078)} mi`
  return `${group(nm)} nm`
}

/** altitude limits in the filter: thousands of feet, or metres in metric */
export function altitudeShort(ft: number) {
  if (units === 'metric') return ft === 0 ? '0' : `${group(Math.round((ft * 0.3048) / 100) * 100)}`
  return ft === 0 ? '0' : `${ft / 1000}k`
}
export const altitudeUnit = () => (units === 'metric' ? 'm' : 'ft')

export const nameOf = (a: Pick<Live, 'callsign' | 'reg' | 'hex'>) => a.callsign || a.reg || a.hex.toUpperCase()

/** "4 s", "3 min": how old a picture is */
export function age(seconds: number) {
  const s = Math.max(0, Math.round(seconds))
  return s < 90 ? `${s} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`
}

/** a length on the ground (runways, elevation): ft, or metres in metric */
export function length(ft: number) {
  return units === 'metric' ? `${group(ft * 0.3048)} m` : `${group(ft)} ft`
}

/** "1 h 25 min", "40 min": time left at the current speed */
export function duration(seconds: number) {
  const m = Math.max(1, Math.round(seconds / 60))
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`
}

export function temperature(c: number) {
  return units === 'imperial' ? `${Math.round((c * 9) / 5 + 32)} °F` : `${Math.round(c)} °C`
}

/** QNH: hectopascals, inches of mercury in imperial */
export function pressure(hpa: number) {
  return units === 'imperial' ? `${(hpa * 0.02953).toFixed(2)} inHg` : `${Math.round(hpa)} hPa`
}

/** METAR visibility comes in statute miles, "6+" meaning 10 km or more */
export function visibility(sm: string) {
  const plus = sm.endsWith('+')
  const v = parseFloat(sm)
  if (!Number.isFinite(v)) return '–'
  if (units === 'imperial') return `${v} mi${plus ? '+' : ''}`
  if (plus && v >= 6) return '10 km or more'
  const km = v * 1.609
  return km < 5 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`
}

/** wind speed: knots in aviation units */
export function wind(kt: number) {
  if (units === 'metric') return `${Math.round(kt * 0.5144)} m/s`
  if (units === 'imperial') return `${Math.round(kt * 1.15078)} mph`
  return `${Math.round(kt)} kt`
}
