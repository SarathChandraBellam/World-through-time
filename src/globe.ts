import * as THREE from 'three'
import { Rotations, rotate, toVec, type Meta, type PlateMesh, type Vec3 } from './plates.ts'

export type Rgb = [number, number, number]
export interface View { lat: number; lon: number; zoom: number }
export interface Label { text: string; at: number[]; plate?: number; group?: string }

/** Plate files put north on z; three.js puts it on y. */
const swap = ([x, y, z]: Vec3): Vec3 => [x, z, -y]

const plateVertex = /* glsl */ `
precision highp float; precision highp int; precision highp sampler2D;
uniform mat4 projectionMatrix, modelViewMatrix; uniform vec3 cameraPosition;
uniform sampler2D rot; uniform float step_, time_; uniform vec3 land[8]; uniform vec3 shelf[8];
in vec3 position; in float plate, born, group_, kind;
out vec3 vColor; out float vEdge;
void main() {
  if (time_ > born + 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float s = time_ / step_; int last = textureSize(rot, 0).x - 1; int i = min(int(floor(s)), last - 1);
  vec4 q = normalize(mix(texelFetch(rot, ivec2(i, int(plate)), 0), texelFetch(rot, ivec2(i + 1, int(plate)), 0), s - float(i)));
  vec3 v = normalize(position); vec3 r = v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v);
  vec3 p = vec3(r.x, r.z, -r.y);
  vColor = kind > 0.5 ? land[int(group_)] : shelf[int(group_)];
  vEdge = dot(p, normalize(cameraPosition - p));
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`
const plateFragment = /* glsl */ `
precision highp float; in vec3 vColor; in float vEdge; out vec4 color;
void main() { color = vec4(vColor * mix(0.72, 1.0, smoothstep(0.0, 0.55, vEdge)), 1.0); }`

const seaVertex = /* glsl */ `
precision highp float; uniform mat4 projectionMatrix, modelViewMatrix; in vec3 position; out vec3 vPos;
void main() { vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`
const seaFragment = /* glsl */ `
precision highp float; precision highp sampler2D;
uniform vec3 cameraPosition, sea, line, landNow, landLost; uniform sampler2D coast; uniform float coastStep; uniform bool showCoast;
in vec3 vPos; out vec4 color;
const float PI = 3.14159265;
float rule(float v, float every, float w) { float d = abs(fract(v / every + 0.5) - 0.5) * every; return 1.0 - smoothstep(0.6 * w, 1.6 * w, d); }
vec2 landAt(ivec2 p, ivec2 size) {
  float age = floor(texelFetch(coast, ivec2((p.x + size.x) % size.x, clamp(p.y, 0, size.y - 1)), 0).r * 255.0 / 4.0 + 0.5);
  return vec2(age < 0.5 ? 1.0 : 0.0, age >= 0.5 && age <= coastStep ? 1.0 : 0.0);
}
void main() {
  vec3 n = normalize(vPos); float lat = asin(clamp(n.y, -1.0, 1.0)); float lon = atan(-n.z, n.x);
  float edge = dot(n, normalize(cameraPosition - n));
  vec3 c = sea; vec2 deg = degrees(vec2(lon, lat));
  float lonWidth = min(fwidth(deg.x), fwidth(mod(deg.x + 360.0, 360.0))); // the second form has no jump at 180 degrees
  float meridian = abs(deg.y) > 80.0 ? 0.0 : rule(deg.x, 30.0, lonWidth);
  c = mix(c, line, 0.32 * max(meridian, rule(deg.y, 30.0, fwidth(deg.y))));
  c = mix(c, line, 0.75 * (1.0 - smoothstep(0.8 * fwidth(deg.y), 2.0 * fwidth(deg.y), abs(deg.y))));
  if (showCoast) {
    ivec2 size = textureSize(coast, 0); vec2 px = vec2(lon / (2.0 * PI) + 0.5, 0.5 - lat / PI) * vec2(size) - 0.5; ivec2 b = ivec2(floor(px)); vec2 f = px - vec2(b);
    vec2 m = mix(mix(landAt(b, size), landAt(b + ivec2(1, 0), size), f.x), mix(landAt(b + ivec2(0, 1), size), landAt(b + ivec2(1, 1), size), f.x), f.y);
    c = mix(c, landLost, m.y); c = mix(c, landNow, m.x / max(m.x + m.y, 1.0));
  }
  color = vec4(c * mix(0.72, 1.0, smoothstep(0.0, 0.55, edge)), 1.0);
}`

export class Globe {
  view: View = { lat: 0, lon: 0, zoom: 1 }
  onDrag: () => void = () => {}
  /** Panels drawn over the globe; labels keep clear of them. */
  avoid: HTMLElement[] = []
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(30, 1, 0.05, 20)
  private plateUniforms: Record<string, THREE.IUniform>
  private seaUniforms: Record<string, THREE.IUniform>
  private plates: THREE.Mesh
  private textures = new Map<Rotations, THREE.DataTexture>()
  private labels: { def: Label; el: HTMLElement }[] = []
  private host: HTMLElement
  private labelHost: HTMLElement
  private meta: Meta

  constructor(host: HTMLElement, labelHost: HTMLElement, mesh: PlateMesh, meta: Meta, colors: { sea: Rgb; line: Rgb; landNow: Rgb; landLost: Rgb }) {
    this.host = host; this.labelHost = labelHost; this.meta = meta
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    host.append(this.renderer.domElement)

    this.seaUniforms = {
      sea: { value: colors.sea }, line: { value: colors.line }, landNow: { value: colors.landNow }, landLost: { value: colors.landLost },
      coast: { value: null }, coastStep: { value: 0 }, showCoast: { value: false },
    }
    const flat = { glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false }
    const sea = new THREE.Mesh(new THREE.SphereGeometry(1, 160, 100), new THREE.RawShaderMaterial({ ...flat, vertexShader: seaVertex, fragmentShader: seaFragment, uniforms: this.seaUniforms }))

    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3, true))
    for (const [name, data] of [['plate', mesh.plate], ['born', mesh.born], ['group_', mesh.group], ['kind', mesh.kind]] as const) g.setAttribute(name, new THREE.BufferAttribute(data, 1))
    g.setIndex(new THREE.BufferAttribute(mesh.index, 1))
    this.plateUniforms = { rot: { value: null }, step_: { value: meta.step }, time_: { value: 0 }, land: { value: [] }, shelf: { value: [] } }
    this.plates = new THREE.Mesh(g, new THREE.RawShaderMaterial({ ...flat, vertexShader: plateVertex, fragmentShader: plateFragment, uniforms: this.plateUniforms }))
    this.plates.frustumCulled = sea.frustumCulled = false
    this.plates.renderOrder = 1
    this.scene.add(sea, this.plates)
    this.listen()
  }

  get maxTexture(): number { return this.renderer.capabilities.maxTextureSize }

  async loadCoast(url: string): Promise<void> {
    const t = await new THREE.TextureLoader().loadAsync(url)
    t.flipY = false; t.generateMipmaps = false; t.minFilter = t.magFilter = THREE.NearestFilter; t.colorSpace = THREE.NoColorSpace
    this.seaUniforms.coast.value = t
  }

  setLand(land: Rgb[], shelf: Rgb[]): void {
    this.plateUniforms.land.value = land.map((c) => new THREE.Vector3(...c))
    this.plateUniforms.shelf.value = shelf.map((c) => new THREE.Vector3(...c))
  }

  setLabels(defs: Label[]): void {
    this.labelHost.replaceChildren()
    this.labels = defs.map((def) => {
      const el = document.createElement('span')
      el.textContent = def.text
      if (def.text === 'Equator') el.className = 'line'
      this.labelHost.append(el)
      return { def, el }
    })
  }

  resize(): void {
    const { clientWidth: w, clientHeight: h } = this.host
    if (!w || !h) return
    this.renderer.setSize(w, h)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
  }

  /** t is million years ago with plates, thousand years ago with coastlines. */
  draw(t: number, rotations: Rotations | null): void {
    const showCoast = rotations === null
    this.plates.visible = !showCoast
    this.seaUniforms.showCoast.value = showCoast && this.seaUniforms.coast.value !== null
    if (rotations) {
      let tex = this.textures.get(rotations)
      if (!tex) {
        tex = new THREE.DataTexture(rotations.quats, rotations.times, this.meta.plateIds.length, THREE.RGBAFormat, THREE.FloatType)
        tex.needsUpdate = true
        this.textures.set(rotations, tex)
      }
      this.plateUniforms.rot.value = tex
      this.plateUniforms.time_.value = t
    } else this.seaUniforms.coastStep.value = Math.round(t * 2)

    const half = (this.camera.fov * Math.PI) / 360, fit = Math.min(half, Math.atan(Math.tan(half) * this.camera.aspect))
    const far = 1 / Math.sin(fit * (this.camera.aspect < 1 ? 0.985 : 0.93)), d = 1 + (far - 1) * this.view.zoom
    const eye = swap(toVec(this.view.lat, this.view.lon))
    this.camera.position.set(eye[0] * d, eye[1] * d, eye[2] * d)
    this.camera.lookAt(0, 0, 0)
    this.renderer.render(this.scene, this.camera)
    this.placeLabels(t, rotations, d, eye)
  }

  private placeLabels(t: number, rotations: Rotations | null, d: number, eye: Vec3): void {
    const { clientWidth: w, clientHeight: h } = this.host
    const boxes = this.avoid.map((b) => [b.offsetLeft - this.host.offsetLeft, b.offsetTop - this.host.offsetTop, b.offsetWidth, b.offsetHeight])
    const v = new THREE.Vector3(), placed: [number, number, number][] = []
    for (const { def, el } of this.labels) {
      const here = def.text === 'Equator' ? toVec(-2.6 * this.view.zoom, this.view.lon + 34 * this.view.zoom) : toVec(def.at[0], def.at[1])
      const p = swap(rotations && def.plate ? rotate(rotations.at(def.plate, t), here) : here)
      const facing = (p[0] * eye[0] + p[1] * eye[1] + p[2] * eye[2]) * d
      v.set(...p).project(this.camera)
      const x = ((v.x + 1) / 2) * w, y = ((1 - v.y) / 2) * h, half = def.text.length * 4 + 4
      const clear = placed.every(([a, b, r]) => Math.abs(a - x) > r + half || Math.abs(b - y) > 18)
      const covered = boxes.some(([bx, by, bw, bh]) => x + half > bx && x - half < bx + bw && y + 9 > by && y - 9 < by + bh)
      const show = !covered && facing > 1.12 && x > half && x < w - half && y > 8 && y < h - 8 && clear
      el.hidden = !show
      if (show) { placed.push([x, y, half]); el.style.transform = `translate(-50%, -50%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)` }
    }
  }

  private listen(): void {
    const el = this.host, touches = new Map<number, [number, number]>()
    const zoomBy = (k: number) => { this.view.zoom = Math.max(0.14, Math.min(1.15, this.view.zoom * k)); this.onDrag() }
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
        const k = (110 * this.view.zoom) / Math.min(el.clientWidth, el.clientHeight)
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
