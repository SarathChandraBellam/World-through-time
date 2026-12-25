import * as THREE from 'three'
import { Landscapes } from './landscapes.ts'
import { Rotations, rotate, toVec, type PlateMesh, type Vec3 } from './plates.ts'
import * as glsl from './shaders.ts'

export type Rgb = [number, number, number]
export interface View { lat: number; lon: number; zoom: number }
export interface Label {
  text: string; kind?: 'land' | 'range' | 'peak' | 'sea' | 'line'; group?: string
  /** Present-day place, carried by a plate... */
  at?: number[]; plate?: number; relief?: number
  /** ...or a path on the ancient globe: [million years ago, latitude, longitude]. */
  path?: number[][]
  from?: number; to?: number
  /** Show only when zoomed in at least this far. */
  near?: number
}
export type Scene = { map: 'relief'; t: number } | { map: 'plain'; t: number; rotations: Rotations } | { map: 'coast'; t: number }

const swap = ([x, y, z]: Vec3): Vec3 => [x, z, -y]
const floats = (names: [string, ArrayLike<number> & THREE.TypedArray][], g: THREE.BufferGeometry) => { for (const [n, d] of names) g.setAttribute(n, new THREE.BufferAttribute(d, 1)) }

export class Globe {
  view: View = { lat: 0, lon: 0, zoom: 1 }
  onDrag: () => void = () => {}
  /** Panels drawn over the globe. The globe sits in the space they leave, and labels keep clear of them. */
  avoid: HTMLElement[] = []
  /** Free space around the globe in pixels, and how far the globe may grow past it. */
  frame = { left: 0, right: 0, top: 0, bottom: 0, grow: 1 }
  outline = true
  names = true
  relief: Rotations
  private renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(24, 1, 0.02, 30)
  private uniforms: Record<string, THREE.IUniform>
  private pieces: THREE.Mesh
  private lines: THREE.Mesh
  private plain: THREE.Mesh | null = null
  private textures = new Map<Rotations, THREE.DataTexture>()
  private labels: { def: Label; el: HTMLElement }[] = []
  private host: HTMLElement
  private labelHost: HTMLElement
  private landscapes: Landscapes
  private today: THREE.Texture
  private plainMaterial: THREE.RawShaderMaterial

  constructor(host: HTMLElement, labelHost: HTMLElement, parts: { pieces: PlateMesh; outline: ArrayBuffer; relief: Rotations; landscapes: Landscapes; today: THREE.Texture; colors: Record<'sea' | 'line' | 'drowned' | 'faint' | 'strong', Rgb> }) {
    this.host = host; this.labelHost = labelHost; this.relief = parts.relief; this.landscapes = parts.landscapes; this.today = parts.today
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    host.append(this.renderer.domElement)

    const u = (value: unknown) => ({ value })
    this.uniforms = {
      ...Object.fromEntries(Object.entries(parts.colors).map(([k, v]) => [k, u(v)])),
      rot: u(null), step_: u(5), time_: u(0), timeA: u(0), timeB: u(0), mapA: u(null), mapB: u(null), blend: u(0), mode: u(0),
      coast: u(null), coastStep: u(0), land: u([]), shelf: u([]), thin: u(1), thick: u(2.5), opacity: u(0.42), screen: u(new THREE.Vector2()), marked: u(-1),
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
    ;[air, sea, this.pieces, this.lines].forEach((m, i) => { m.renderOrder = i; m.frustumCulled = false; this.scene.add(m) })
    this.listen()
  }

  get maxTexture(): number { return this.renderer.capabilities.maxTextureSize }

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

  setCoast(t: THREE.Texture): void { this.uniforms.coast.value = t }

  setLand(land: Rgb[], shelf: Rgb[]): void {
    this.uniforms.land.value = land.map((c) => new THREE.Vector3(...c))
    this.uniforms.shelf.value = shelf.map((c) => new THREE.Vector3(...c))
  }

  /** Draw one plate's coast in the strong colour, or none with -1. */
  mark(plateRow: number): void { this.uniforms.marked.value = plateRow }

  setLabels(defs: Label[]): void {
    this.labelHost.replaceChildren()
    this.labels = defs.map((def) => {
      const el = document.createElement('span')
      el.textContent = def.text
      el.className = def.kind ?? 'land'
      this.labelHost.append(el)
      return { def, el }
    })
  }

  resize(): void {
    const { clientWidth: w, clientHeight: h } = this.host
    if (!w || !h) return
    this.renderer.setSize(w, h)
    this.camera.aspect = w / h
    this.uniforms.screen.value.set(w, h)
  }

  /** Distance from the Earth's centre that gives the wanted size on screen, and the pixels per radian at the middle of the view. */
  private place(): { d: number; scale: number } {
    const { clientWidth: w, clientHeight: h } = this.host, f = this.frame
    const wide = w - f.left - f.right, high = h - f.top - f.bottom
    const radius = (Math.min(wide * f.grow, high * 1.06) / 2), half = Math.tan((this.camera.fov * Math.PI) / 360)
    const far = 1 / Math.sin(Math.atan((radius * half) / (h / 2))), d = 1 + (far - 1) * this.view.zoom
    this.camera.setViewOffset(w, h, (f.right - f.left) / 2, (f.bottom - f.top) / 2, w, h)
    return { d, scale: h / 2 / half / (d - 1) }
  }

  draw(s: Scene): void {
    const u = this.uniforms, relief = s.map === 'relief', pair = relief ? this.landscapes.pair(s.t) : null
    u.mode.value = relief ? 0 : s.map === 'plain' ? 1 : 2
    this.pieces.visible = relief
    this.lines.visible = this.outline && s.map === 'relief' && s.t > 0
    if (this.plain) this.plain.visible = s.map === 'plain'
    if (pair) { u.mapA.value = pair.a; u.mapB.value = pair.b; u.timeA.value = pair.ta; u.timeB.value = pair.tb; u.blend.value = pair.mix }
    if (s.map === 'coast') { u.mapA.value = u.mapB.value = this.today; u.coastStep.value = Math.round(s.t * 2) }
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
    const { d } = this.place(), eye = swap(toVec(this.view.lat, this.view.lon))
    u.thick.value = this.view.zoom < 0.5 ? 3 : 2.5
    this.camera.position.set(eye[0] * d, eye[1] * d, eye[2] * d)
    this.camera.lookAt(0, 0, 0)
    this.renderer.render(this.scene, this.camera)
    this.placeLabels(s, d, eye)
  }

  private where(def: Label, s: Scene): Vec3 | null {
    if (this.view.zoom > (def.near ?? Infinity)) return null
    if (s.map !== 'coast' && (s.t > (def.from ?? Infinity) || s.t < (def.to ?? 0))) return null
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

  private placeLabels(s: Scene, d: number, eye: Vec3): void {
    const { clientWidth: w, clientHeight: h } = this.host
    const boxes = this.avoid.filter((b) => b.offsetWidth).map((b) => b.getBoundingClientRect())
    const v = new THREE.Vector3(), placed: [number, number, number][] = []
    for (const { def, el } of this.labels) {
      const at = this.names ? this.where(def, s) : null
      el.hidden = true
      if (!at) continue
      const p = swap(at), facing = (p[0] * eye[0] + p[1] * eye[1] + p[2] * eye[2]) * d
      v.set(...p).project(this.camera)
      const x = ((v.x + 1) / 2) * w, y = ((1 - v.y) / 2) * h, half = def.text.length * 4.1 + (def.kind === 'range' || def.kind === 'peak' ? 12 : 5)
      const clear = placed.every(([a, b, r]) => Math.abs(a - x) > r + half || Math.abs(b - y) > 19)
      const covered = boxes.some((b) => x + half > b.left && x - half < b.right && y + 9 > b.top && y - 9 < b.bottom)
      if (covered || !clear || facing < 1 + (d - 1) * 0.26 || x < half || x > w - half || y < 8 || y > h - 8) continue
      el.hidden = false; placed.push([x, y, half])
      el.style.transform = `translate(-50%, -50%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`
    }
  }

  private listen(): void {
    const el = this.host, touches = new Map<number, [number, number]>()
    const zoomBy = (k: number) => { this.view.zoom = Math.max(0.1, Math.min(1.25, this.view.zoom * k)); this.onDrag() }
    el.addEventListener('pointerdown', (e) => { el.setPointerCapture(e.pointerId); touches.set(e.pointerId, [e.clientX, e.clientY]) })
    const end = (e: PointerEvent) => touches.delete(e.pointerId)
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end)
    el.addEventListener('pointermove', (e) => {
      const from = touches.get(e.pointerId)
      if (!from) return
      const now: [number, number] = [e.clientX, e.clientY]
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
