import type { Map as MlMap } from 'maplibre-gl'
import { reckonNow } from '../data/feed'
import type { Live } from '../data/protocol'

/*
 * Text that follows moving aircraft: the hover tooltip and callsign labels. DOM elements moved
 * with a transform every frame; only a few dozen at a time, so this costs next to nothing.
 * Positions come from the same dead reckoning as the shader, so text and icon move together.
 */

interface Tag {
  el: HTMLElement
  a: Live
  w: number // text width, measured when the text changes
}

export class AircraftTags {
  private map: MlMap
  private root: HTMLElement
  private tags = new Map<string, Tag>()
  private order: Tag[] = [] // most important first: a label that would overlap an earlier one is hidden
  private tip: Tag | null = null
  private tipH = 0
  /** a card over a fixed place (an airport marker): where it points, the marker's height above it */
  private placeTip: { el: HTMLElement; lon: number; lat: number; lift: number; w: number; h: number } | null = null
  private offset: number

  /** `offset`: px from the aircraft's centre to the text */
  constructor(map: MlMap, offset = 14) {
    this.map = map
    this.offset = offset
    this.root = document.createElement('div')
    this.root.className = 'ac-tags'
    map.getContainer().appendChild(this.root)
    map.on('render', this.place)
  }

  /** callsign labels for these aircraft; others are removed */
  setLabels(list: Live[], text: (a: Live) => string) {
    const keep = new Set<string>()
    for (const a of list) {
      keep.add(a.hex)
      let t = this.tags.get(a.hex)
      if (!t) {
        const el = document.createElement('span')
        el.className = 'ac-tag'
        this.root.appendChild(el)
        t = { el, a, w: 0 }
        this.tags.set(a.hex, t)
      }
      t.a = a
      const s = text(a)
      if (t.el.textContent !== s) {
        t.el.textContent = s
        t.w = 0
      }
    }
    for (const [hex, t] of this.tags) {
      if (!keep.has(hex)) {
        t.el.remove()
        this.tags.delete(hex)
      }
    }
    this.order = list.map((a) => this.tags.get(a.hex)!)
    for (const t of this.order) if (!t.w) t.w = t.el.offsetWidth
    this.place()
  }

  /** the hover tooltip; `html` is trusted markup built by the caller from escaped values */
  setTip(a: Live | null, html = '') {
    if (!a) {
      this.tip?.el.remove()
      this.tip = null
      return
    }
    if (!this.tip) {
      const el = document.createElement('div')
      el.className = 'ac-tip'
      this.root.appendChild(el)
      this.tip = { el, a, w: 0 }
    }
    this.tip.a = a
    this.tip.el.innerHTML = html
    this.tip.w = this.tip.el.offsetWidth
    this.tipH = this.tip.el.offsetHeight
    this.place()
  }

  /** a card above a place on the map; `lift`: px from the place up to the card's bottom edge */
  setPlaceTip(at: { lon: number; lat: number } | null, html = '', lift = 0) {
    if (!at) {
      this.placeTip?.el.remove()
      this.placeTip = null
      return
    }
    if (!this.placeTip) {
      const el = document.createElement('div')
      el.className = 'ac-tip ac-tip--place'
      this.root.appendChild(el)
      this.placeTip = { el, lon: at.lon, lat: at.lat, lift, w: 0, h: 0 }
    }
    const t = this.placeTip
    Object.assign(t, { lon: at.lon, lat: at.lat, lift })
    if (t.el.innerHTML !== html) {
      t.el.innerHTML = html
      // another place under the pointer: the card comes in again
      for (const an of t.el.getAnimations()) {
        an.cancel()
        an.play()
      }
    }
    t.w = t.el.offsetWidth
    t.h = t.el.offsetHeight
    this.place()
  }

  private place = () => {
    const now = Date.now() / 1000
    const w = this.map.getContainer().clientWidth
    const h = this.map.getContainer().clientHeight
    const taken: [number, number, number, number][] = [] // x1, y1, x2, y2 of labels already placed
    const overlaps = (r: [number, number, number, number]) => taken.some((q) => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1])
    const at = (t: Tag) => {
      const p = reckonNow(t.a, now)
      return this.map.project([p.lon, p.lat])
    }
    if (this.placeTip) {
      const t = this.placeTip
      const s = this.map.project([t.lon, t.lat])
      const x = Math.round(s.x - t.w / 2)
      const y = Math.round(s.y - t.lift - t.h - 6)
      t.el.style.transform = `translate3d(${x}px, ${y}px, 0)`
      taken.push([x, y, x + t.w, y + t.h])
    }
    if (this.tip) {
      const s = at(this.tip)
      const x = Math.round(s.x + this.offset + 4)
      const y = Math.round(s.y - 18)
      this.tip.el.style.transform = `translate3d(${x}px, ${y}px, 0)`
      taken.push([x, y, x + this.tip.w, y + this.tipH])
    }
    for (const t of this.order) {
      const s = at(t)
      const x = Math.round(s.x + this.offset)
      const y = Math.round(s.y - 7)
      const r: [number, number, number, number] = [x - 2, y - 1, x + t.w + 2, y + 15]
      const hide = s.x < -50 || s.y < -50 || s.x > w + 50 || s.y > h + 50 || t.a.hex === this.tip?.a.hex || overlaps(r)
      t.el.style.visibility = hide ? 'hidden' : ''
      if (hide) continue
      taken.push(r)
      t.el.style.transform = `translate3d(${x}px, ${y}px, 0)`
    }
  }
}

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
