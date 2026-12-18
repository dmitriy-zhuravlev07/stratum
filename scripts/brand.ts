// Renders Stratum's icons (public/icons, public/favicon.ico) and the link-preview picture
// (public/og.png) with headless Chrome, the traffic in the picture from the running dev server.
//   npm run dev, then: node scripts/brand.ts   (CHROME=<path> if Chrome lives elsewhere)
// favicon.svg is drawn by hand; og.png is then cut to 128 colours (python + Pillow) to stay small.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'

const root = join(import.meta.dirname, '..')
const out = join(root, 'public')
const tmp = mkdtempSync(join(tmpdir(), 'stratum-brand-'))
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'

function shoot(name: string, html: string, w: number, h: number, file: string) {
  const page = join(tmp, name + '.html')
  writeFileSync(page, html)
  execFileSync(CHROME, [
    '--headless=new', '--hide-scrollbars', '--force-device-scale-factor=1', '--default-background-color=00000000',
    `--window-size=${w},${h}`, '--virtual-time-budget=4000', `--screenshot=${file}`, pathToFileURL(page).href,
  ], { stdio: 'ignore' })
  console.log('wrote', file)
}

/* ---------- the mark: logo C, in a 24 box, centred on (12, 12) ---------- */
const INK = '#ecedeb'
const mark = (id: string) => `
  <clipPath id="${id}"><circle cx="12" cy="12" r="10"/></clipPath>
  <g clip-path="url(#${id})" fill="none" stroke="${INK}">
    <circle cx="12" cy="36" r="21" fill="${INK}" stroke="none"/>
    <circle cx="12" cy="36" r="24.6" stroke-width="2.8" stroke-opacity=".6"/>
    <circle cx="12" cy="36" r="29" stroke-width="2.8" stroke-opacity=".3"/>
  </g>`

/** a square icon: `round` a tile with soft corners, else full bleed; `k` the mark's share of the side */
function icon(size: number, { round, k }: { round: boolean; k: number }) {
  const s = (size * k) / 20 // the mark's circle is 20 of its 24 units across
  const x = size / 2 - 12 * s
  const y = size / 2 - 12 * s - size * 0.03 // the drawn part sits low in its circle: lift it a little
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
    <rect width="${size}" height="${size}" rx="${round ? size * 0.225 : 0}" fill="#18191a"/>
    <g transform="translate(${x} ${y}) scale(${s})">${mark('m')}</g></svg>`
  return `<!doctype html><style>html,body{margin:0;background:transparent}svg{display:block}</style>${svg}`
}

shoot('apple', icon(180, { round: false, k: 0.56 }), 180, 180, join(out, 'icons/apple-touch-icon.png'))
shoot('i192', icon(192, { round: true, k: 0.6 }), 192, 192, join(out, 'icons/icon-192.png'))
shoot('i512', icon(512, { round: true, k: 0.6 }), 512, 512, join(out, 'icons/icon-512.png'))
// maskable: the launcher crops to a circle or squircle; the mark stays inside the safe zone
shoot('mask', icon(512, { round: false, k: 0.46 }), 512, 512, join(out, 'icons/icon-maskable-512.png'))
shoot('f32', icon(32, { round: true, k: 0.66 }), 32, 32, join(tmp, 'favicon-32.png'))

/* ---------- the Open Graph image, 1200 × 630 ---------- */
const world = (await fetch('http://localhost:5190/api/global').then((r) => r.json())) as {
  n: number; lon: number[]; lat: number[]; alt: (number | null)[]; trk: (number | null)[]; f: number[]
}
const ap = JSON.parse(readFileSync(join(out, 'data/airports.json'), 'utf8'))
const planes: number[][] = []
for (let i = 0; i < world.n; i++) {
  if (world.f[i] & 1) continue // on the ground
  planes.push([world.lon[i] / 1e5, world.lat[i] / 1e5, world.alt[i] ?? 0, world.trk[i] == null ? 0 : world.trk[i]! / 10])
}
const airports: number[][] = []
for (let i = 0; i < ap.n; i++) if (ap.size[i] === 0 && ap.sched[i]) airports.push([ap.lon[i] / 1e4, ap.lat[i] / 1e4])
const font = pathToFileURL(join(root, 'node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2')).href
const jet = 'M12 1.6c.75 0 1.25.9 1.25 2v5.5l8.25 4.65v2.05l-8.25-2.45v4.55l2.4 1.8v1.4L12 20.1l-3.65 1v-1.4l2.4-1.8v-4.55L2.5 15.8v-2.05l8.25-4.65V3.6c0-1.1.5-2 1.25-2z'

const og = `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: Manrope; src: url(${font}) format('woff2'); font-weight: 200 800; }
html, body { margin: 0; width: 1200px; height: 630px; background: #101113; overflow: hidden; }
canvas { position: absolute; inset: 0; }
.text { position: absolute; left: 72px; top: 64px; bottom: 64px; width: 520px; display: flex; flex-direction: column; font-family: Manrope; color: #ecedeb; }
.brand { display: flex; align-items: center; gap: 14px; font-size: 30px; font-weight: 600; letter-spacing: -0.01em; }
.brand svg { width: 40px; height: 40px; }
h1 { margin: auto 0 0; font-size: 66px; line-height: 1.04; font-weight: 300; letter-spacing: -0.025em; }
p { margin: 22px 0 0; font-size: 24px; line-height: 1.4; font-weight: 400; color: rgba(236, 237, 235, 0.62); }
.chip { margin-top: 40px; align-self: flex-start; display: flex; align-items: center; gap: 10px; height: 44px; padding: 0 18px; border-radius: 14px;
  background: #18191a; box-shadow: inset 0 0 0 1px rgba(255,255,255,0.08); font-size: 18px; font-weight: 500; color: rgba(236,237,235,0.8); }
.dot { width: 8px; height: 8px; border-radius: 50%; background: #d8f05f; }
</style></head><body>
<canvas id="c" width="1200" height="630"></canvas>
<div class="text">
  <div class="brand"><svg viewBox="0 0 24 24">${mark('b')}</svg>Stratum</div>
  <h1>Live air traffic,<br>worldwide</h1>
  <p>Flights, airports and aircraft on one calm map, from open ADS-B data.</p>
  <div class="chip"><span class="dot"></span>Live map · Flights · Airports · Insights</div>
</div>
<script>
const planes = ${JSON.stringify(planes)}
const airports = ${JSON.stringify(airports)}
const c = document.getElementById('c').getContext('2d')
const W = 1200, H = 630
// Mercator, Europe on the right two thirds: 5° W at x 540, 49° N at mid-height
const K = 23.5 * 180 / Math.PI // px per radian
const merc = (lat) => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360))
const X = (lon) => 540 + (lon + 5) * Math.PI / 180 * K
const Y = (lat) => H / 2 - (merc(lat) - merc(49)) * K
const jet = new Path2D('${jet}')

// airports, as on the map: small blue points
c.fillStyle = '#4b42f0'
for (const [lon, lat] of airports) { const x = X(lon), y = Y(lat); if (x < 0 || x > W || y < 0 || y > H) continue; c.beginPath(); c.arc(x, y, 2.2, 0, 7); c.fill() }

// aircraft: one silhouette per 15 px cell (the highest), the rest faint dots, lighter is higher (the map's legend)
const cell = new Map()
const on = planes.map(([lon, lat, alt, trk]) => ({ x: X(lon), y: Y(lat), alt, trk })).filter((p) => p.x > -10 && p.x < W + 10 && p.y > -10 && p.y < H + 10)
for (const p of on) { const k = Math.floor(p.x / 16) + ',' + Math.floor(p.y / 16); const q = cell.get(k); if (!q || p.alt > q.alt) cell.set(k, p) }
const shown = new Set(cell.values())
const tone = (alt) => 0.35 + 0.6 * Math.min(1, Math.max(0, alt) / 40000)
for (const p of on) if (!shown.has(p)) { c.fillStyle = 'rgba(236,237,235,' + tone(p.alt) * 0.35 + ')'; c.fillRect(p.x - 0.8, p.y - 0.8, 1.6, 1.6) }
for (const p of shown) {
  c.save(); c.translate(p.x, p.y); c.rotate(p.trk * Math.PI / 180); c.scale(0.5, 0.5); c.translate(-12, -12)
  c.fillStyle = 'rgba(236,237,235,' + tone(p.alt) + ')'; c.fill(jet); c.restore()
}

// the text side: the page colour, fading out into the map
const g = c.createLinearGradient(0, 0, 700, 0)
g.addColorStop(0, 'rgba(16,17,19,1)'); g.addColorStop(0.62, 'rgba(16,17,19,0.94)'); g.addColorStop(1, 'rgba(16,17,19,0)')
c.fillStyle = g; c.fillRect(0, 0, 700, H)

// one selected flight, as Stratum draws it: London to Vienna, the flown part in lime, the rest dashed
const gc = (a, b, n) => { const r = Math.PI / 180, [l1, p1] = [a[0] * r, a[1] * r], [l2, p2] = [b[0] * r, b[1] * r]
  const d = 2 * Math.asin(Math.sqrt(Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin((l2 - l1) / 2) ** 2)); const out = []
  for (let i = 0; i <= n; i++) { const f = i / n, A = Math.sin((1 - f) * d) / Math.sin(d), B = Math.sin(f * d) / Math.sin(d)
    const x = A * Math.cos(p1) * Math.cos(l1) + B * Math.cos(p2) * Math.cos(l2), y = A * Math.cos(p1) * Math.sin(l1) + B * Math.cos(p2) * Math.sin(l2), z = A * Math.sin(p1) + B * Math.sin(p2)
    out.push([Math.atan2(y, x) / r, Math.atan2(z, Math.hypot(x, y)) / r]) } return out }
const LHR = [-0.4599, 51.4707], VIE = [16.5697, 48.1103]
const path = gc(LHR, VIE, 60).map(([lon, lat]) => [X(lon), Y(lat)])
const at = 36
c.lineCap = 'round'; c.lineJoin = 'round'
c.strokeStyle = 'rgba(239,242,246,0.5)'; c.lineWidth = 1.5; c.setLineDash([3, 5]); c.beginPath(); path.slice(at).forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.stroke()
c.setLineDash([]); c.strokeStyle = '#d8f05f'; c.lineWidth = 2.5; c.beginPath(); path.slice(0, at + 1).forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.stroke()
for (const [x, y] of [path[0], path[path.length - 1]]) { c.beginPath(); c.arc(x, y, 5, 0, 7); c.fillStyle = '#18191a'; c.fill(); c.lineWidth = 2; c.strokeStyle = '#eff2f6'; c.stroke() }
const [px, py] = path[at], [qx, qy] = path[at + 1]
c.save(); c.translate(px, py); c.rotate(Math.atan2(qx - px, py - qy)); c.scale(1.05, 1.05); c.translate(-12, -12); c.fillStyle = '#d8f05f'; c.fill(jet); c.restore()
</script></body></html>`
shoot('og', og, 1200, 630, join(out, 'og.png'))

// favicon.ico (32 and 16) and a lighter og.png
execFileSync('python', ['-c', `
from PIL import Image
im = Image.open(r'${join(tmp, 'favicon-32.png')}').convert('RGBA')
im.save(r'${join(out, 'favicon.ico')}', sizes=[(32, 32), (16, 16)], append_images=[im.resize((16, 16), Image.LANCZOS)])
og = Image.open(r'${join(out, 'og.png')}').convert('RGB')
og.quantize(colors=128, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).save(r'${join(out, 'og.png')}', optimize=True)
`], { stdio: 'inherit' })
