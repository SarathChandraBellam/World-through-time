import * as THREE from 'three'
import { Landscapes, ramp } from './landscapes.ts'
import { tipAt, type Arrow, type Dots, type Ink, type Segments } from './overlays.ts'
import { Photo, type TileList } from './photo.ts'
import { Rotations, rotate, toLatLon, toVec, type PlateMesh, type Vec3 } from './plates.ts'
import * as glsl from './shaders.ts'
import type { Box, States } from './states.ts'

export type Rgb = [number, number, number]
export interface View { lat: number; lon: number; zoom: number }
export interface Label {
  text: string; kind?: 'land' | 'range' | 'peak' | 'sea' | 'line' | 'site' | 'state' | 'family'; group?: string
  /** Present-day place, carried by a plate... */
  at?: number[]; plate?: number; relief?: number
  /** ...or a path on the ancient globe: [million years ago, latitude, longitude]. */
  path?: number[][]
  from?: number; to?: number
  /** Show only when zoomed in at least this far. */
  near?: number
  /** Present-day area in thousands of km²: the name shows only when it fits. */
  area?: number
  color?: string
  /** For a site: what to do when it is tapped. */
  claim?: string
}
/** `coast` is today's satellite photo with the sea level of the last ice age (`ice`, thousand years ago) or with states (`year`). `t` is the timeline position. */
export type Scene = { map: 'relief'; t: number } | { map: 'plain'; t: number; rotations: Rotations } | { map: 'coast'; t: number; ice: number; year?: number }
type Rect = [number, number, number, number]
const meets = (a: Rect, b: Rect) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]

const swap = ([x, y, z]: Vec3): Vec3 => [x, z, -y]
const floats = (names: [string, ArrayLike<number> & THREE.TypedArray][], g: THREE.BufferGeometry) => { for (const [n, d] of names) g.setAttribute(n, new THREE.BufferAttribute(d, 1)) }

export class Globe {
  view: View = { lat: 0, lon: 0, zoom: 1 }
  onDrag: () => void = () => {}
  /** A tap on the map: the place, or the claim of the named dot that was tapped. */
  onTap: (place: [number, number] | null, claim: string | undefined) => void = () => {}
  /** The claim shown in the panel: its dot is drawn larger. */
  chosen = ''
  /** Panels drawn over the globe. The globe sits in the space they leave, and labels keep clear of them. */
  avoid: HTMLElement[] = []
  /** Free space around the globe in pixels, and how far the globe may grow past it. */
  frame = { left: 0, right: 0, top: 0, bottom: 0, grow: 1 }
  outline = true
  names = true
  relief: Rotations
  /** The view the globe is gliding to. Its photo tiles are fetched first. */
  aim: View | null = null
  private renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
  private scene = new THREE.Scene()
  private full = Math.min(devicePixelRatio, 2)
  private dotSize = 0
  private camera = new THREE.PerspectiveCamera(24, 1, 0.02, 30)
  private uniforms: Record<string, THREE.IUniform>
  private pieces: THREE.Mesh
  private lines: THREE.Mesh
  private plain: THREE.Mesh | null = null
  private textures = new Map<Rotations, THREE.DataTexture>()
  private labels: { def: Label; el: HTMLElement }[] = []
  private stateLabels: { def: Label; el: HTMLElement }[] = []
  private stateHost = document.createElement('div')
  private named: unknown = null
  private tappable: { x: number; y: number; claim: string }[] = []
  private dots: THREE.Points
  private routes: THREE.Mesh
  private tips: THREE.Mesh
  private arrows: (Arrow & { began: number })[] = []
  /** True for people who asked their device for less movement: arrows are then drawn at once. */
  still = false
  private states: States
  private host: HTMLElement
  private labelHost: HTMLElement
  private landscapes: Landscapes
  private photo: Photo
  private plainMaterial: THREE.RawShaderMaterial

  constructor(host: HTMLElement, labelHost: HTMLElement, parts: { pieces: PlateMesh; outline: ArrayBuffer; relief: Rotations; landscapes: Landscapes; base: THREE.Texture; tiles: TileList; tileFolder: string; slots: [number, number]; states: States; routeInks: Ink[]; colors: Record<'sea' | 'grid' | 'drowned' | 'faint' | 'strong' | 'glow', Rgb>; onReady: () => void }) {
    this.host = host; this.labelHost = labelHost; this.relief = parts.relief; this.landscapes = parts.landscapes; this.states = parts.states
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace
    this.renderer.setPixelRatio(this.full)
    host.append(this.renderer.domElement)
    this.photo = new Photo(this.renderer, parts.tiles, parts.tileFolder, (parts.base.image as ImageBitmap).width, parts.slots, parts.onReady)

    const u = (value: unknown) => ({ value })
    this.uniforms = {
      ...Object.fromEntries(Object.entries(parts.colors).map(([k, v]) => [k, u(v)])),
      base: u(parts.base), atlas: u(this.photo.atlas), book: u(this.photo.book), slots: u(this.photo.slots), ramp: u(ramp()), sun: u(new THREE.Vector3()), today: u(0),
      rot: u(null), step_: u(5), time_: u(0), timeA: u(0), timeB: u(0), mapA: u(null), mapB: u(null), blend: u(0), mode: u(0),
      coast: u(null), coastStep: u(0), land: u([]), shelf: u([]), thin: u(1), thick: u(2.5), opacity: u(0.42), screen: u(new THREE.Vector2()), marked: u(-1),
      areas: u(parts.states.texture), areaBox: u(new THREE.Vector4()), areaOn: u(0), mute: u(0), now_: u(0), dotSize: u(6), dashes: u(1), clock: u(0), routes: u(Array.from({ length: 64 }, () => new THREE.Vector2(0, 1))),
      dotInks: u(Array.from({ length: 24 }, () => new THREE.Vector4())), routeInks: u(parts.routeInks.map((c) => new THREE.Vector4(...c))),
    }
    const material = (vertexShader: string, fragmentShader: string, more: THREE.ShaderMaterialParameters = {}) =>
      new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, uniforms: this.uniforms, vertexShader, fragmentShader, ...more })
    this.plainMaterial = material(glsl.plainVertex, glsl.plainFragment)

    const air = new THREE.Mesh(new THREE.SphereGeometry(1.08, 96, 64), material(glsl.seaVertex, glsl.airFragment, { transparent: true }))
    const sea = new THREE.Mesh(new THREE.SphereGeometry(1, 160, 100), material(glsl.seaVertex, glsl.seaFragment))
    this.pieces = new THREE.Mesh(this.geometry(parts.pieces), material(glsl.pieceVertex, glsl.pieceFragment, { transparent: true }))

    // Each coast segment: two points as int16 x 3, then plate and birth date as uint16.
    const raw = new Int16Array(parts.outline), n = raw.length / 8, g = new THREE.InstancedBufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -1, 1, -1, 1, 1, 0, 1]), 2)); g.setIndex([0, 1, 2, 0, 2, 3])
    const pick = (k: number, size: number) => { const out = new Int16Array(n * size); for (let i = 0; i < n; i++) for (let j = 0; j < size; j++) out[i * size + j] = raw[i * 8 + k + j]; return out }
    g.setAttribute('a', new THREE.InstancedBufferAttribute(pick(0, 3), 3, true)); g.setAttribute('b', new THREE.InstancedBufferAttribute(pick(3, 3), 3, true))
    g.setAttribute('plate', new THREE.InstancedBufferAttribute(new Uint16Array(pick(6, 1)), 1)); g.setAttribute('born', new THREE.InstancedBufferAttribute(new Uint16Array(pick(7, 1)), 1))
    g.instanceCount = n; g.boundingSphere = new THREE.Sphere()
    this.lines = new THREE.Mesh(g, material(glsl.lineVertex, glsl.lineFragment, { transparent: true, side: THREE.DoubleSide }))
    this.routes = new THREE.Mesh(new THREE.BufferGeometry(), material(glsl.routeVertex, glsl.routeFragment, { transparent: true, side: THREE.DoubleSide }))
    this.tips = new THREE.Mesh(new THREE.BufferGeometry(), material(glsl.tipVertex, glsl.tipFragment, { transparent: true, side: THREE.DoubleSide }))
    this.dots = new THREE.Points(new THREE.BufferGeometry(), material(glsl.dotVertex, glsl.dotFragment, { transparent: true }))
    this.routes.visible = this.tips.visible = this.dots.visible = false
    ;[air, sea, this.pieces, this.lines, this.dots, this.routes, this.tips].forEach((m, i) => { m.renderOrder = i; m.frustumCulled = false; this.scene.add(m) })
    this.listen()
  }

  get maxTexture(): number { return this.renderer.capabilities.maxTextureSize }

  /** Swaps in a sharper photo of the whole Earth. */
  setBase(t: THREE.Texture): void {
    const old = this.uniforms.base.value as THREE.Texture
    this.uniforms.base.value = t
    this.photo.baseWide = (t.image as ImageBitmap).width
    old.dispose()
  }

  private geometry(mesh: PlateMesh): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3, true))
    floats([['plate', mesh.plate], ['born', mesh.born], ['group_', mesh.group], ['kind', mesh.kind]], g)
    g.setIndex(new THREE.BufferAttribute(mesh.index, 1))
    return g
  }

  /** The plain outline map of the other two reconstructions. Loaded only when someone asks for it. */
  addPlain(mesh: PlateMesh): void {
    this.plain = new THREE.Mesh(this.geometry(mesh), this.plainMaterial)
    this.plain.renderOrder = 2; this.plain.frustumCulled = false
    this.scene.add(this.plain)
  }

  /** Fewer pixels while the globe moves, for a device that cannot keep up. A picture that stands still always has all of them. */
  get light(): boolean { return this.renderer.getPixelRatio() < this.full }
  set light(on: boolean) { const ratio = on ? Math.max(1, this.full * 0.6) : this.full; if (this.renderer.getPixelRatio() !== ratio) this.renderer.setPixelRatio(ratio) }
  /** The colour of the haze around the globe. */
  set glow(c: Rgb) { this.uniforms.glow.value = c }

  setCoast(t: THREE.Texture): void { this.uniforms.coast.value = t }

  setLand(land: Rgb[], shelf: Rgb[]): void {
    this.uniforms.land.value = land.map((c) => new THREE.Vector3(...c))
    this.uniforms.shelf.value = shelf.map((c) => new THREE.Vector3(...c))
  }

  /** Draw one plate's coast in the strong colour, or none with -1. */
  mark(plateRow: number): void { this.uniforms.marked.value = plateRow }

  setLabels(defs: Label[]): void {
    this.labelHost.replaceChildren(this.stateHost)
    this.labels = defs.map((def) => this.label(def, this.labelHost))
  }

  private label(def: Label, host: HTMLElement): { def: Label; el: HTMLElement } {
    const el = document.createElement('span')
    if (def.kind === 'site') { const b = document.createElement('b'); b.textContent = def.text; el.append(b) } else el.textContent = def.text
    el.className = def.kind ?? 'land'
    if (def.color) el.style.color = def.color
    el.hidden = true
    host.append(el)
    return { def, el }
  }

  /** How strongly the photo is toned down, so that what is drawn on top stands out. */
  set mute(v: number) { this.uniforms.mute.value = v }

  setDots(d: Dots | null, inks: Ink[], size: number): void {
    this.dots.visible = Boolean(d)
    if (!d) return
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(d.place, 3)); g.setAttribute('span', new THREE.BufferAttribute(d.span, 2)); g.setAttribute('group_', new THREE.BufferAttribute(d.group, 1))
    this.dots.geometry.dispose(); this.dots.geometry = g
    this.dotSize = size
    this.setInks(inks)
  }

  /** Colours of the dot groups. The last one is used for every later group. */
  setInks(inks: Ink[]): void { (this.uniforms.dotInks.value as THREE.Vector4[]).forEach((v, i) => v.set(...inks[Math.min(i, inks.length - 1)])) }

  setRoutes(s: Segments | null, arrows: Arrow[]): void {
    this.routes.visible = Boolean(s?.ink.length); this.tips.visible = arrows.length > 0
    this.arrows = arrows.map((a) => ({ ...a, began: 0 }))
    const tips = new THREE.InstancedBufferGeometry()
    tips.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0.35, 0, 0, -0.95, 0.62, 0, -0.95, -0.62, 0]), 3))
    for (const [name, size] of [['tip', 3], ['back', 3], ['look', 3]] as const) tips.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, arrows.length) * size), size))
    tips.instanceCount = arrows.length; tips.boundingSphere = new THREE.Sphere()
    this.tips.geometry.dispose(); this.tips.geometry = tips
    if (!s?.ink.length) return
    const g = new THREE.InstancedBufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -1, 1, -1, 1, 1, 0, 1]), 2)); g.setIndex([0, 1, 2, 0, 2, 3])
    for (const [name, size] of [['a', 3], ['b', 3], ['run', 2], ['span', 2], ['ink', 1], ['dash', 1], ['route', 1]] as const) g.setAttribute(name, new THREE.InstancedBufferAttribute(s[name], size))
    g.instanceCount = s.ink.length; g.boundingSphere = new THREE.Sphere()
    this.routes.geometry.dispose(); this.routes.geometry = g
  }

  /** Draw the arrows of an event again from the start. */
  redraw(claim: string): void { for (const a of this.arrows) if (a.claim === claim) a.began = 0 }

  /** Moves the arrows on: each one grows from its start to its end when its time comes. Returns how many milliseconds to wait before the next picture. */
  private march(t: number, now: number): number {
    const mine = this.arrows.some((a) => a.claim === this.chosen && t <= a.t && t >= a.to), g = this.tips.geometry, routes = this.uniforms.routes.value as THREE.Vector2[]
    let wait = Infinity
    this.arrows.forEach((a, i) => {
      const on = t <= a.t && t >= a.to
      if (!on) a.began = 0; else if (!a.began) a.began = now
      const k = on ? (this.still ? 1 : Math.min(1, (now - a.began) / (900 + 1500 * Math.min(1, a.long)))) : 0, far = a.long * k * k * (3 - 2 * k), strong = !mine || a.claim === this.chosen
      routes[i + 1].set(on ? far : -1, strong ? 1 : 0.4)
      if (on && k < 1) wait = 0
      const [tip, back] = tipAt(a, far)
      g.getAttribute('tip').setXYZ(i, ...tip); g.getAttribute('back').setXYZ(i, ...back); g.getAttribute('look').setXYZ(i, a.ink, on && a.head ? (strong ? 1 : 0.4) : 0, a.inset * Math.max(0, Math.min(1, (k - 0.8) * 5)))
    })
    for (const name of ['tip', 'back', 'look']) g.getAttribute(name).needsUpdate = true
    if (this.still) return Infinity
    this.uniforms.clock.value = (now / 1400) % 1000
    return mine ? Math.min(wait, 33) : wait
  }

  /** The place under a point of the screen, or null beside the globe. */
  pick(x: number, y: number): [number, number] | null {
    const { clientWidth: w, clientHeight: h } = this.host, eye = this.camera.position, ray = new THREE.Vector3((x / w) * 2 - 1, 1 - (y / h) * 2, 0.5).unproject(this.camera).sub(eye).normalize()
    const b = eye.dot(ray), k = b * b - eye.lengthSq() + 1
    if (k < 0) return null
    const p = ray.multiplyScalar(-b - Math.sqrt(k)).add(eye)
    return toLatLon([p.x, -p.z, p.y])
  }

  /** The part of the world in view, as a box in degrees, and the size of a pixel there. */
  private window(view: View, d: number, scale: number): { box: Box; pixel: number } {
    const { clientWidth: w, clientHeight: h } = this.host, f = this.frame, half = Math.tan((this.camera.fov * Math.PI) / 360)
    const cx = f.left + (w - f.left - f.right) / 2, cy = f.top + (h - f.top - f.bottom) / 2, far = Math.hypot(Math.max(cx, w - cx), Math.max(cy, h - cy)), a = Math.atan((far * half) / (h / 2)), s = d * Math.sin(a)
    const reach = s >= 1 ? Math.acos(1 / d) : Math.asin(s) - a, deg = 180 / Math.PI, { lat, lon } = view, high = reach * deg
    const wide = Math.abs(lat) + high >= 89 ? 180 : Math.asin(Math.min(1, Math.sin(reach) / Math.cos(lat / deg))) * deg
    return { box: { west: lon - wide, north: Math.min(90, lat + high), wide: wide * 2, high: Math.min(90, lat + high) - Math.max(-90, lat - high) }, pixel: deg / scale }
  }

  resize(): void {
    const { clientWidth: w, clientHeight: h } = this.host
    if (!w || !h) return
    this.renderer.setSize(w, h)
    this.camera.aspect = w / h
    this.uniforms.screen.value.set(w, h)
  }

  /** Distance from the Earth's centre that gives the wanted size on screen, and the pixels per radian at the middle of the view. */
  private place(zoom = this.view.zoom): { d: number; scale: number } {
    const { clientWidth: w, clientHeight: h } = this.host, f = this.frame
    const wide = w - f.left - f.right, high = h - f.top - f.bottom
    const radius = (Math.min(wide, high) * f.grow) / 2, half = Math.tan((this.camera.fov * Math.PI) / 360)
    const far = 1 / Math.sin(Math.atan((radius * half) / (h / 2))), d = 1 + (far - 1) * zoom
    this.camera.setViewOffset(w, h, (f.right - f.left) / 2, (f.bottom - f.top) / 2, w, h)
    return { d, scale: h / 2 / half / (d - 1) }
  }

  /** Draws one picture. Returns how many milliseconds to wait before the next one, or Infinity when nothing on the globe is moving. */
  draw(s: Scene): number {
    const u = this.uniforms, relief = s.map === 'relief', pair = relief ? this.landscapes.pair(s.t) : null
    const now = relief && s.t === 0 // today the photo covers everything, so the old landscape is not worked out at all
    u.mode.value = relief && !now ? 0 : s.map === 'plain' ? 1 : 2
    this.pieces.visible = relief && !now
    if (now) u.coastStep.value = 0
    this.lines.visible = this.outline && s.map === 'relief' && s.t > 0
    if (this.plain) this.plain.visible = s.map === 'plain'
    if (pair) { u.mapA.value = pair.a; u.mapB.value = pair.b; u.timeA.value = pair.ta; u.timeB.value = pair.tb; u.blend.value = pair.mix }
    if (s.map === 'coast') u.coastStep.value = Math.round(s.ice * 2)
    const today = s.map === 'coast' ? 1 : relief ? Math.max(0, 1 - s.t / 2.5) : 0 // the photo takes over during the last 2.5 million years
    u.today.value = today * today * (3 - 2 * today)
    u.now_.value = s.t; u.dotSize.value = this.dotSize * this.renderer.getPixelRatio()
    const turning = s.map === 'plain' ? s.rotations : this.relief
    if (s.map !== 'coast') {
      let tex = this.textures.get(turning)
      if (!tex) {
        tex = new THREE.DataTexture(turning.quats, turning.times, turning.rows, THREE.RGBAFormat, THREE.FloatType)
        tex.needsUpdate = true
        this.textures.set(turning, tex)
      }
      u.rot.value = tex; u.time_.value = s.t
    }
    let wait = this.arrows.length ? this.march(s.t, performance.now()) : Infinity
    const { d, scale } = this.place(), eye = swap(toVec(this.view.lat, this.view.lon))
    u.dashes.value = scale / 11
    const withStates = s.map === 'coast' && s.year !== undefined
    u.areaOn.value = withStates && this.states.shown.length ? 0.86 : 0
    if (withStates) {
      const { box, pixel } = this.window(this.view, d, scale), had = this.states.shown.length
      this.states.update(s.year!, box, pixel)
      const b = this.states.box
      u.areaBox.value.set(b.west, b.north, b.wide, b.high)
      if (!had && this.states.shown.length) u.areaOn.value = 0.86
      if (this.named !== this.states.shown) { this.named = this.states.shown; this.nameStates() }
    }
    this.stateHost.hidden = !withStates
    u.thick.value = this.view.zoom < 0.5 ? 3 : 2.5
    this.camera.position.set(eye[0] * d, eye[1] * d, eye[2] * d)
    this.camera.lookAt(0, 0, 0)
    this.camera.updateMatrixWorld()
    u.sun.value.set(-0.62, 0.62, 0.95).normalize().transformDirection(this.camera.matrixWorld)
    if (today) {
      const to = this.aim ?? this.view, near = this.aim ? this.place(to.zoom) : { d, scale }
      this.photo.want(to, this.window(to, near.d, near.scale).box, near.scale * this.full)
      if (this.photo.step()) wait = 0
    }
    this.renderer.render(this.scene, this.camera)
    this.placeLabels(s, d, eye, scale, withStates)
    return wait
  }

  /** Names for the largest states. Spans are reused, because the list changes often. */
  private nameStates(): void {
    const list = this.states.shown.slice(0, 90)
    while (this.stateLabels.length < list.length) this.stateLabels.push(this.label({ text: '', kind: 'state' }, this.stateHost))
    this.stateLabels.forEach((l, i) => {
      const s = list[i]
      if (!s) { l.def = { text: '' }; l.el.hidden = true; return }
      if (l.def.text !== s.name) l.el.textContent = s.name
      l.def = { text: s.name, kind: 'state', at: [s.lat, s.lon], area: s.area }
    })
  }

  private where(def: Label, s: Scene): Vec3 | null {
    if (this.view.zoom > (def.near ?? Infinity) || !def.text) return null
    if (s.t > (def.from ?? Infinity) || s.t < (def.to ?? 0)) return null
    if (def.kind === 'line') return toVec(-2.6 * this.view.zoom, this.view.lon + 34 * this.view.zoom)
    if (def.path) {
      const i = Math.max(1, def.path.findIndex(([t]) => t >= s.t)), [t0, a0, o0] = def.path[i - 1], [t1, a1, o1] = def.path[i], k = (s.t - t0) / (t1 - t0)
      return toVec(a0 + (a1 - a0) * k, o0 + (o1 - o0) * k)
    }
    const here = toVec(def.at![0], def.at![1])
    if (s.map === 'coast') return here
    if (s.map === 'plain') return def.plate ? rotate(s.rotations.at(def.plate, s.t), here) : null
    return def.relief ? rotate(this.relief.at(def.relief, s.t), here) : null
  }

  private placeLabels(s: Scene, d: number, eye: Vec3, scale: number, withStates: boolean): void {
    const { clientWidth: w, clientHeight: h } = this.host, v = new THREE.Vector3()
    const taken: Rect[] = this.avoid.filter((b) => b.offsetWidth).map((b) => { const r = b.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom] })
    const panels = [...taken], free = (r: Rect) => r[0] >= 0 && r[2] <= w && r[1] >= 0 && r[3] <= h && !taken.some((b) => meets(b, r))
    const spot = (def: Label): [number, number] | null => {
      const at = this.where(def, s)
      if (!at) return null
      const p = swap(at), facing = (p[0] * eye[0] + p[1] * eye[1] + p[2] * eye[2]) * d
      if (facing < 1 + (d - 1) * (def.kind === 'site' ? 0.12 : 0.26)) return null
      v.set(...p).project(this.camera)
      return [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * h]
    }
    const sites: { def: Label; el: HTMLElement; x: number; y: number }[] = []
    this.tappable = []
    for (const { def, el } of this.labels) {
      if (def.kind !== 'site') continue
      el.hidden = true
      const at = spot(def)
      if (!at || panels.some((b) => meets(b, [at[0] - 7, at[1] - 7, at[0] + 7, at[1] + 7]))) continue
      sites.push({ def, el, x: at[0], y: at[1] })
      if (def.claim) this.tappable.push({ x: at[0], y: at[1], claim: def.claim })
    }
    sites.sort((a, b) => Number(b.def.claim === this.chosen) - Number(a.def.claim === this.chosen))
    for (const { x, y } of sites) taken.push([x - 7, y - 7, x + 7, y + 7])
    for (const { def, el, x, y } of sites) {
      const wide = def.text.length * 7.4 + 4, side = !this.names ? 'bare' : free([x + 8, y - 9, x + 12 + wide, y + 9]) ? 'right' : free([x - 12 - wide, y - 9, x - 8, y + 9]) ? 'left' : 'bare'
      if (side !== 'bare') taken.push(side === 'right' ? [x + 8, y - 9, x + 12 + wide, y + 9] : [x - 12 - wide, y - 9, x - 8, y + 9])
      el.className = `site ${side}${def.claim === this.chosen ? ' chosen' : ''}`
      el.hidden = false; el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`
    }
    for (const { def, el } of [...this.labels, ...(withStates ? this.stateLabels : [])]) {
      if (def.kind === 'site') continue
      el.hidden = true
      const at = this.names ? spot(def) : null
      if (!at) continue
      const [x, y] = at
      let half = def.text.length * 4.1 + (def.kind === 'range' || def.kind === 'peak' ? 12 : 5), tall = 10
      if (def.kind === 'state') {
        const across = (Math.sqrt(def.area! * 1000) / 6371) * scale, size = Math.max(12, Math.min(19, (across / def.text.length) * 1.5)) // about as wide as the state itself
        half = def.text.length * size * 0.29 + 3; tall = size * 0.7
        if (across < half * 1.25) continue
        el.style.fontSize = `${size.toFixed(1)}px`
      }
      if (!free([x - half, y - tall, x + half, y + tall])) continue
      el.hidden = false; taken.push([x - half, y - tall, x + half, y + tall])
      el.style.transform = `translate(-50%, -50%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`
    }
  }

  private listen(): void {
    const el = this.host, touches = new Map<number, [number, number]>()
    const zoomBy = (k: number) => { this.view.zoom = Math.max(0.1, Math.min(1.25, this.view.zoom * k)); this.onDrag() }
    let still: [number, number] | null = null // where a press began, while it may still be a tap
    el.addEventListener('pointerdown', (e) => { el.setPointerCapture(e.pointerId); touches.set(e.pointerId, [e.clientX, e.clientY]); still = touches.size === 1 ? [e.clientX, e.clientY] : null })
    const end = (e: PointerEvent) => touches.delete(e.pointerId)
    el.addEventListener('pointercancel', end)
    el.addEventListener('pointerup', (e) => {
      end(e)
      if (!still) return
      const [x, y] = still, hit = this.tappable.map((p) => ({ ...p, off: Math.hypot(p.x - x, p.y - y) })).sort((a, b) => a.off - b.off)[0]
      this.onTap(this.pick(x, y), hit && hit.off < 22 ? hit.claim : undefined)
    })
    el.addEventListener('pointermove', (e) => {
      const from = touches.get(e.pointerId)
      if (!from) return
      const now: [number, number] = [e.clientX, e.clientY]
      if (still && Math.hypot(now[0] - still[0], now[1] - still[1]) < 5) return
      still = null
      if (touches.size === 2) {
        const other = [...touches].find(([id]) => id !== e.pointerId)![1]
        const before = Math.hypot(from[0] - other[0], from[1] - other[1]), after = Math.hypot(now[0] - other[0], now[1] - other[1])
        if (before > 0 && after > 0) zoomBy(before / after)
      } else {
        const k = 57.3 / this.place().scale // the ground follows the finger
        this.view.lon = ((this.view.lon - ((now[0] - from[0]) * k) / Math.max(0.35, Math.cos((this.view.lat * Math.PI) / 180)) + 540) % 360) - 180
        this.view.lat = Math.max(-89, Math.min(89, this.view.lat + (now[1] - from[1]) * k))
        this.onDrag()
      }
      touches.set(e.pointerId, now)
    })
    el.addEventListener('wheel', (e) => { e.preventDefault(); zoomBy(Math.exp(e.deltaY * 0.0012)) }, { passive: false })
    el.addEventListener('keydown', (e) => {
      const step = 12 * this.view.zoom, move: Record<string, [number, number]> = { ArrowLeft: [0, -step], ArrowRight: [0, step], ArrowUp: [step, 0], ArrowDown: [-step, 0] }
      if (e.key === '+' || e.key === '=') zoomBy(0.85)
      else if (e.key === '-') zoomBy(1 / 0.85)
      else if (move[e.key]) {
        this.view.lat = Math.max(-89, Math.min(89, this.view.lat + move[e.key][0])); this.view.lon = ((this.view.lon + move[e.key][1] + 540) % 360) - 180; this.onDrag()
      } else return
      e.preventDefault()
    })
  }
}
