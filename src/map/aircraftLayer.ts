import type { CustomLayerInterface, CustomRenderMethodInput, Map as MlMap } from 'maplibre-gl'
import { SILHOUETTES, SILHOUETTE_ORDER } from './silhouettes'
import type { AircraftBuffers } from './pack'

export type { AircraftBuffers }

/*
 * All aircraft in one instanced draw call, on the globe and on the flat map.
 *
 * Each aircraft is uploaded once per data update: position, ground speed, track, the time of the
 * fix, altitude and a few flags. The vertex shader moves it along its track from that time
 * (dead reckoning), so between updates JavaScript does nothing per frame but set the clock.
 * When an update moves an aircraft (it turned or changed speed since the last fix), the shader
 * glides it from where it was being drawn to the new track over two seconds instead of jumping.
 * MapLibre's own `projectTile` places it, so globe and mercator use the same code.
 */

const ICON_PX = 96 // atlas cell size
const HOVER_IN_MS = 160
const HOVER_OUT_MS = 240
const DOT_PX = 4 // dot diameter in css px

const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
const glsl = (h: string) => `vec3(${hex(h).map((v) => v.toFixed(5)).join(', ')})`

/** colours by altitude, lighter is higher; keep in step with --alt-0…4 in tokens.css */
const ALT = ['#7e8084', '#999c9f', '#b4b8bb', '#d1d5d8', '#eff2f6'].map(glsl)

const VS = (prelude: string, define: string) => `#version 300 es
precision highp float;
${prelude}
${define}
in vec2 a_corner;
in vec2 a_pos;
in vec4 a_kin;
in vec4 a_prev;
in vec2 a_blend;
in vec3 a_meta; // icon, state, zoom the silhouette is shown from

uniform float u_time;
uniform vec2 u_viewport;
uniform float u_size;
uniform float u_icon_size[6];
uniform vec3 u_ground;
uniform vec3 u_highlight;
uniform vec3 u_alert;
uniform float u_icons;
uniform float u_world; // which copy of the world (flat map only)
uniform float u_dot; // atlas index of the dot
uniform float u_dot_size; // device px
uniform float u_zoom;
uniform vec4 u_hover; // instance under the pointer and its glow 0…1, then the one fading out

const float GLIDE = 2.0; // seconds from the old track to the new one
const float DOTS_FROM = 5.0; // keep in step with feed.worker.ts

out vec2 v_uv;
out vec3 v_color;
out float v_alpha;

const float R = 6371008.8;

vec2 toMercator(float lonRad, float latRad) {
  latRad = clamp(latRad, -1.4844, 1.4844);
  return vec2((lonRad + PI) / (2.0 * PI), (PI - log(tan(PI / 4.0 + latRad / 2.0))) / (2.0 * PI));
}

// constants, not a uniform array: with one, a phone drew what looks like its top band in the highlight,
// the uniform declared after it
vec3 altColor(float ft, float state) {
  vec3 c = ${ALT[0]};
  c = mix(c, ${ALT[1]}, step(5000.0, ft));
  c = mix(c, ${ALT[2]}, step(15000.0, ft));
  c = mix(c, ${ALT[3]}, step(25000.0, ft));
  c = mix(c, ${ALT[4]}, step(35000.0, ft));
  return state == 1.0 ? u_ground : c;
}

// dead reckoning: where an aircraft is now, moving along its track since the fix (lon, lat radians)
vec2 reckon(vec2 posDeg, float speed, float track, float fix) {
  float d = speed * clamp(u_time - fix, 0.0, 1800.0);
  float lat = radians(posDeg.y);
  float lon = radians(posDeg.x);
  lat += d * cos(track) / R;
  lon += d * sin(track) / (R * max(cos(lat), 0.05));
  return vec2(lon, lat);
}

void main() {
  float state = a_meta.y;
  vec2 ll = reckon(a_pos, a_kin.x, a_kin.y, a_kin.z);
  float track = a_kin.y;
  if (a_blend.y >= 0.0) {
    float k = smoothstep(0.0, GLIDE, u_time - a_blend.y);
    if (k < 1.0) {
      vec2 old = reckon(a_prev.xy, a_prev.z, a_prev.w, a_blend.x);
      if (ll.x - old.x > PI) old.x += 2.0 * PI; // across the antimeridian
      if (old.x - ll.x > PI) old.x -= 2.0 * PI;
      ll = mix(old, ll, k);
      float turn = mod(a_kin.y - a_prev.w + PI, 2.0 * PI) - PI; // shortest way round
      track = a_prev.w + turn * k;
    }
  }
  vec2 merc = toMercator(ll.x, ll.y) + vec2(u_world, 0.0);

  vec4 p0 = projectTile(merc);
  // which way is north on screen here: project a point a little to the north
  vec4 pn = projectTile(merc - vec2(0.0, 0.00002));
  vec2 north = (pn.xy / pn.w - p0.xy / p0.w) * u_viewport;
  north = length(north) > 1e-6 ? normalize(north) : vec2(0.0, 1.0);
  vec2 east = vec2(north.y, -north.x);
  vec2 fwd = north * cos(track) + east * sin(track);
  vec2 right = vec2(fwd.y, -fwd.x);

  float id = float(gl_InstanceID);
  float hover = id == u_hover.x ? u_hover.y : id == u_hover.z ? u_hover.w : 0.0;
  // far out only one aircraft per neighbourhood is drawn; the rest fade in as the map comes
  // closer (see showFrom in feed.worker.ts), first as faint dots from zoom 5
  float silhouette = max(smoothstep(a_meta.z - 0.5, a_meta.z, u_zoom), hover);
  bool dot = silhouette < 0.02;
  float dotAlpha = 0.55 * smoothstep(DOTS_FROM - 0.5, DOTS_FROM, u_zoom);
  if (dot && dotAlpha < 0.01) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0); // not drawn at this zoom: outside the clip space
    return;
  }
  float icon = dot ? u_dot : a_meta.x;
  float size = dot ? u_dot_size * (1.0 + hover) : u_size * u_icon_size[int(icon)] * (state == 1.0 ? 0.75 : 1.0) * (state >= 2.0 ? 1.3 : 1.0);
  size *= 1.0 + 0.22 * hover;
  vec2 offsetPx = (a_corner.x * right + a_corner.y * fwd) * size * 0.5;
  gl_Position = p0 + vec4(offsetPx * 2.0 / u_viewport * p0.w, 0.0, 0.0);

  v_uv = vec2((icon + a_corner.x * 0.5 + 0.5) / u_icons, 0.5 - a_corner.y * 0.5);
  v_alpha = dot ? dotAlpha : silhouette;
  vec3 base = state == 2.0 ? u_highlight : state == 3.0 ? u_alert : altColor(a_kin.w, state);
  // hover: tinted towards the accent (a selected aircraft is already lime and just grows)
  v_color = state == 3.0 ? base : mix(base, u_highlight, hover * 0.9);
}`

const FS = `#version 300 es
precision mediump float;
in vec2 v_uv;
in vec3 v_color;
in float v_alpha;
uniform sampler2D u_atlas;
out vec4 fragColor;
void main() {
  float a = texture(u_atlas, v_uv).a * v_alpha;
  if (a < 0.02) discard;
  fragColor = vec4(v_color * a, a); // premultiplied
}`

export class AircraftLayer implements CustomLayerInterface {
  readonly id: string
  readonly type = 'custom' as const
  readonly renderingMode = '2d' as const

  private map?: MlMap
  private programs = new Map<string, { prog: WebGLProgram; loc: Record<string, WebGLUniformLocation | null>; attr: Record<string, number> }>()
  private vao?: WebGLVertexArrayObject
  private vaoProgram?: WebGLProgram
  private corner?: WebGLBuffer
  private bPos?: WebGLBuffer
  private bKin?: WebGLBuffer
  private bMeta?: WebGLBuffer
  private bPrev?: WebGLBuffer
  private bBlend?: WebGLBuffer
  /** which aircraft each instance is (same order as the buffers) */
  hex: string[] = []
  /** hover glow: the aircraft under the pointer eases in, the previous one eases out */
  private hoverHex: string | null = null
  private hoverAt = 0
  private fadeHex: string | null = null
  private fadeAt = 0
  private fadeFrom = 0
  private atlas?: WebGLTexture
  private count = 0
  private pending?: AircraftBuffers
  /** the layer clock counts seconds from this moment (epoch s); kept small so float32 stays precise */
  readonly clockBase = Date.now() / 1000

  /** icon size in px at 1x; changes with zoom so the sky does not turn into a carpet */
  // small marks on the globe, full silhouettes from regional zoom on
  sizeAtZoom = (zoom: number) => Math.max(7, Math.min(22, 4 + zoom * 2))

  constructor(id = 'aircraft') {
    this.id = id
  }

  /** seconds on the layer clock; fix times in `kin` use the same clock */
  now() {
    return Date.now() / 1000 - this.clockBase
  }

  /** light up the aircraft under the pointer; null lets it go */
  private paused = false
  /** stop the frame loop while nothing can see the map; frames still come when the map changes */
  /** aircraft on the ground are dim, out of the way; when they are what the filter asks for, they show up */
  private groundColor = '#595b5d'
  setGroundFocus(on: boolean) {
    this.groundColor = on ? '#c4c8cb' : '#595b5d'
    this.map?.triggerRepaint()
  }

  setPaused(paused: boolean) {
    this.paused = paused
    if (!paused) this.map?.triggerRepaint()
  }

  setHover(hex: string | null) {
    if (hex === this.hoverHex) return
    const t = performance.now()
    if (this.hoverHex) {
      this.fadeHex = this.hoverHex
      this.fadeFrom = this.glow(t - this.hoverAt, HOVER_IN_MS)
      this.fadeAt = t
    }
    this.hoverHex = hex
    this.hoverAt = t
    this.map?.triggerRepaint()
  }

  /** ease-out cubic over `ms` */
  private glow(elapsed: number, ms: number) {
    const k = Math.min(1, Math.max(0, elapsed / ms))
    return 1 - (1 - k) ** 3
  }

  setData(data: AircraftBuffers) {
    this.pending = data
    this.map?.triggerRepaint()
  }

  onAdd(map: MlMap, gl: WebGL2RenderingContext) {
    this.map = map
    this.corner = gl.createBuffer()!
    gl.bindBuffer(gl.ARRAY_BUFFER, this.corner)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
    this.bPos = gl.createBuffer()!
    this.bKin = gl.createBuffer()!
    this.bMeta = gl.createBuffer()!
    this.bPrev = gl.createBuffer()!
    this.bBlend = gl.createBuffer()!
    this.atlas = this.buildAtlas(gl)
  }

  onRemove(_map: MlMap, gl: WebGL2RenderingContext) {
    for (const { prog } of this.programs.values()) gl.deleteProgram(prog)
    ;[this.corner, this.bPos, this.bKin, this.bMeta, this.bPrev, this.bBlend].forEach((b) => b && gl.deleteBuffer(b))
    if (this.atlas) gl.deleteTexture(this.atlas)
    if (this.vao) gl.deleteVertexArray(this.vao)
  }

  private buildAtlas(gl: WebGL2RenderingContext) {
    const n = SILHOUETTE_ORDER.length + 1 // silhouettes, then the dot
    const cv = document.createElement('canvas')
    cv.width = ICON_PX * n
    cv.height = ICON_PX
    const ctx = cv.getContext('2d')!
    ctx.fillStyle = '#fff'
    SILHOUETTE_ORDER.forEach((k, i) => {
      ctx.save()
      // 2 px of padding inside each cell keeps mipmaps from bleeding into neighbours
      const s = (ICON_PX - 4) / 24
      ctx.translate(i * ICON_PX + 2, 2)
      ctx.scale(s, s)
      ctx.fill(new Path2D(SILHOUETTES[k].path))
      ctx.restore()
    })
    ctx.beginPath()
    ctx.arc(n * ICON_PX - ICON_PX / 2, ICON_PX / 2, ICON_PX / 2 - 4, 0, Math.PI * 2)
    ctx.fill()
    const tex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return tex
  }

  private program(gl: WebGL2RenderingContext, args: CustomRenderMethodInput) {
    const key = args.shaderData.variantName
    const cached = this.programs.get(key)
    if (cached) return cached
    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type)!
      gl.shaderSource(sh, src)
      gl.compileShader(sh)
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) ?? 'shader error')
      return sh
    }
    const prog = gl.createProgram()!
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VS(args.shaderData.vertexShaderPrelude, args.shaderData.define)))
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FS))
    gl.linkProgram(prog)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'link error')
    const names = [
      'u_projection_matrix', 'u_projection_fallback_matrix', 'u_projection_tile_mercator_coords', 'u_projection_clipping_plane',
      'u_projection_tile_origin', 'u_projection_tile_origin_position', 'u_projection_transition',
      'u_time', 'u_world', 'u_dot', 'u_dot_size', 'u_hover', 'u_zoom', 'u_viewport', 'u_size', 'u_icon_size', 'u_ground', 'u_highlight', 'u_alert', 'u_icons', 'u_atlas',
    ]
    const loc: Record<string, WebGLUniformLocation | null> = {}
    for (const n of names) loc[n] = gl.getUniformLocation(prog, n)
    const attr: Record<string, number> = {}
    for (const n of ['a_corner', 'a_pos', 'a_kin', 'a_prev', 'a_blend', 'a_meta']) attr[n] = gl.getAttribLocation(prog, n)
    const entry = { prog, loc, attr }
    this.programs.set(key, entry)
    return entry
  }

  private bindVao(gl: WebGL2RenderingContext, prog: WebGLProgram, attr: Record<string, number>) {
    if (this.vao && this.vaoProgram === prog) return
    if (this.vao) gl.deleteVertexArray(this.vao)
    this.vao = gl.createVertexArray()!
    this.vaoProgram = prog
    gl.bindVertexArray(this.vao)
    const bind = (buf: WebGLBuffer, name: string, size: number, divisor: number) => {
      const l = attr[name]
      if (l < 0) return
      gl.bindBuffer(gl.ARRAY_BUFFER, buf)
      gl.enableVertexAttribArray(l)
      gl.vertexAttribPointer(l, size, gl.FLOAT, false, 0, 0)
      gl.vertexAttribDivisor(l, divisor)
    }
    bind(this.corner!, 'a_corner', 2, 0)
    bind(this.bPos!, 'a_pos', 2, 1)
    bind(this.bKin!, 'a_kin', 4, 1)
    bind(this.bPrev!, 'a_prev', 4, 1)
    bind(this.bBlend!, 'a_blend', 2, 1)
    bind(this.bMeta!, 'a_meta', 3, 1)
  }

  private visibleWorlds(args: CustomRenderMethodInput) {
    if (!args.shaderData.define.includes('PROJECTION_MERCATOR') || !this.map) return [0]
    const b = this.map.getBounds()
    const first = Math.max(-3, Math.floor((b.getWest() + 180) / 360))
    const last = Math.min(3, Math.floor((b.getEast() + 180) / 360))
    const out: number[] = []
    for (let w = first; w <= last; w++) out.push(w)
    return out
  }

  render(gl: WebGL2RenderingContext, args: CustomRenderMethodInput) {
    if (this.pending) {
      const d = this.pending
      this.pending = undefined
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bPos!)
      gl.bufferData(gl.ARRAY_BUFFER, d.pos, gl.DYNAMIC_DRAW)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bKin!)
      gl.bufferData(gl.ARRAY_BUFFER, d.kin, gl.DYNAMIC_DRAW)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bMeta!)
      gl.bufferData(gl.ARRAY_BUFFER, d.meta, gl.DYNAMIC_DRAW)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bPrev!)
      gl.bufferData(gl.ARRAY_BUFFER, d.prev, gl.DYNAMIC_DRAW)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bBlend!)
      gl.bufferData(gl.ARRAY_BUFFER, d.blend, gl.DYNAMIC_DRAW)
      this.count = d.count
      this.hex = d.hex
    }
    if (!this.count || !this.map) return

    const { prog, loc, attr } = this.program(gl, args)
    gl.useProgram(prog)
    const p = args.defaultProjectionData
    if (loc.u_projection_matrix) gl.uniformMatrix4fv(loc.u_projection_matrix, false, p.mainMatrix)
    if (loc.u_projection_fallback_matrix) gl.uniformMatrix4fv(loc.u_projection_fallback_matrix, false, p.fallbackMatrix)
    if (loc.u_projection_tile_mercator_coords) gl.uniform4f(loc.u_projection_tile_mercator_coords, ...p.tileMercatorCoords)
    if (loc.u_projection_clipping_plane) gl.uniform4f(loc.u_projection_clipping_plane, ...p.clippingPlane)
    if (loc.u_projection_tile_origin) gl.uniform4f(loc.u_projection_tile_origin, ...p.tileOrigin)
    if (loc.u_projection_tile_origin_position) gl.uniform2f(loc.u_projection_tile_origin_position, ...p.tileOriginPosition)
    if (loc.u_projection_transition) gl.uniform1f(loc.u_projection_transition, p.projectionTransition)

    const canvas = this.map.getCanvas()
    const dpr = canvas.width / canvas.clientWidth
    gl.uniform1f(loc.u_time, this.now())
    gl.uniform2f(loc.u_viewport, canvas.width, canvas.height)
    gl.uniform1f(loc.u_size, this.sizeAtZoom(this.map.getZoom()) * dpr)
    gl.uniform1fv(loc.u_icon_size, [...SILHOUETTE_ORDER.map((k) => SILHOUETTES[k].size), 1])
    gl.uniform1f(loc.u_dot, SILHOUETTE_ORDER.length)
    gl.uniform1f(loc.u_dot_size, DOT_PX * dpr)
    gl.uniform1f(loc.u_zoom, this.map.getZoom())
    gl.uniform3fv(loc.u_ground, hex(this.groundColor))
    gl.uniform3fv(loc.u_highlight, hex('#d8f05f'))
    gl.uniform3fv(loc.u_alert, hex('#ed4a49'))
    gl.uniform1f(loc.u_icons, SILHOUETTE_ORDER.length + 1)
    const t = performance.now()
    const idx = (h: string | null) => (h ? this.hex.indexOf(h) : -1)
    const fade = this.fadeHex ? this.fadeFrom * (1 - this.glow(t - this.fadeAt, HOVER_OUT_MS)) : 0
    if (this.fadeHex && fade <= 0) this.fadeHex = null
    gl.uniform4f(loc.u_hover, idx(this.hoverHex), this.hoverHex ? this.glow(t - this.hoverAt, HOVER_IN_MS) : 0, idx(this.fadeHex), fade)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.atlas!)
    gl.uniform1i(loc.u_atlas, 0)

    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.disable(gl.DEPTH_TEST)
    this.bindVao(gl, prog, attr)
    gl.bindVertexArray(this.vao!)
    // the flat map repeats the world sideways when zoomed out; draw the aircraft on every visible copy
    for (const w of this.visibleWorlds(args)) {
      gl.uniform1f(loc.u_world, w)
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count)
    }
    gl.bindVertexArray(null)

    // the shader animates by time, so keep frames coming (unless the map is covered by a page)
    if (!this.paused) this.map.triggerRepaint()
  }
}
