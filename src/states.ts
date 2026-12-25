import * as THREE from 'three'
import { unpack } from './plates.ts'

/** One state while its borders stayed the same. `part` names the larger empire or kingdom it belonged to, if any. Years are calendar years, BCE is negative. Area in thousands of km². */
export interface Slice { name: string; from: number; to: number; color: number; lat: number; lon: number; area: number; at: number; part: string }
export interface Chunk { from: number; to: number; slices: Slice[]; bytes: DataView }
/** A window on the map in degrees: west edge, north edge, width, height. */
export interface Box { west: number; north: number; wide: number; high: number }
interface Ring { hole: boolean; points: Int16Array }
interface Shape { rings: Ring[]; fill: Path2D; edge: Path2D; box: number[] }

/** Map units per degree in the state files. */
export const UNITS = 60
export const STATE_COLORS = ['#e9a63f', '#6ea9dd', '#dc7a6e', '#8ac47c', '#b795d8', '#e4cf5d', '#5dbfb2', '#e59cc1', '#bd9166', '#98a6dc']
const WORLD: Box = { west: -180, north: 90, wide: 360, high: 180 }

export function parseChunk(file: { from: number; to: number; parts: string[]; slices: (string | number)[][]; base64: string }): Chunk {
  const slices = file.slices.map(([name, from, to, color, at, lat, lon, area, part]) => ({ name, from, to, color, at, lat, lon, area, part: file.parts[part as number] }) as Slice)
  slices.sort((a, b) => b.area - a.area) // small states are drawn on top of large ones
  return { from: file.from, to: file.to, slices, bytes: new DataView(unpack(file)) }
}

/** The corners of a state's shape, in map units: x to the east, y to the north. */
export function rings(bytes: DataView, at: number): Ring[] {
  const out: Ring[] = [], count = bytes.getUint16(at, true)
  let p = at + 2
  for (let i = 0; i < count; i++) {
    const n = bytes.getUint16(p, true), hole = bytes.getUint16(p + 2, true) === 1, points = new Int16Array(n * 2)
    points[0] = bytes.getInt16(p + 4, true); points[1] = bytes.getInt16(p + 6, true); p += 8
    for (let j = 2; j < n * 2; j++) points[j] = points[j - 2] + bytes.getInt8(p++)
    out.push({ hole, points })
  }
  return out
}

/** Even-odd test: also right for shapes with holes. */
export function inside(list: Ring[], lat: number, lon: number): boolean {
  const x = lon * UNITS, y = lat * UNITS
  let hit = false
  for (const { points: p } of list) for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    if (p[i + 1] > y !== p[j + 1] > y && x < ((p[j] - p[i]) * (y - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) hit = !hit
  }
  return hit
}

function shapeOf(bytes: DataView, at: number): Shape {
  const list = rings(bytes, at), fill = new Path2D(), edge = new Path2D(), box = [Infinity, Infinity, -Infinity, -Infinity], end = 180 * UNITS - 8
  for (const { points: p } of list) {
    let drawn = false // the 180° line is where the map was cut, not a border
    for (let i = 0; i <= p.length; i += 2) {
      const k = i % p.length, x = p[k], y = p[k + 1], cut = i > 0 && Math.abs(x) > end && Math.abs(p[i - 2]) > end
      if (i === 0) fill.moveTo(x, y); else fill.lineTo(x, y)
      if (cut || !drawn) edge.moveTo(x, y); else edge.lineTo(x, y)
      drawn = true
      box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y)
    }
    fill.closePath()
  }
  return { rings: list, fill, edge, box: box.map((v) => v / UNITS) }
}

const covers = (a: Box, b: Box) => a.wide >= 360
  ? a.north >= b.north && a.north - a.high <= b.north - b.high
  : b.wide < 360 && ((b.west - a.west + 720) % 360) + b.wide <= a.wide && a.north >= b.north && a.north - a.high <= b.north - b.high
/** A little more than what is in view, so that a small move needs no new drawing. */
function roomy(b: Box): Box {
  if (b.wide > 230) return WORLD
  const north = Math.min(90, b.north + b.high * 0.15), south = Math.max(-90, b.north - b.high * 1.15)
  return { west: b.west - b.wide * 0.15, north, wide: b.wide * 1.3, high: north - south }
}

/** States of the world, painted onto a flat map of the part in view. The globe wraps that picture around itself. */
export class States {
  readonly texture: THREE.CanvasTexture
  box: Box = WORLD
  /** What is painted now. */
  shown: Slice[] = []
  private chunks = new Map<number, Chunk>()
  private asked = new Map<number, Promise<void>>()
  private shapes = new Map<Slice, Shape>()
  private index: [number, number][] = []
  private lives = new Map<string, [number, number]>()
  private painted = false
  private next = 0
  private ctx: CanvasRenderingContext2D
  private get: (name: string) => Promise<any>
  private onReady: () => void

  constructor(width: number, get: (name: string) => Promise<any>, onReady: () => void) {
    this.get = get; this.onReady = onReady
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = width / 2
    this.ctx = canvas.getContext('2d')!
    this.texture = new THREE.CanvasTexture(canvas)
    this.texture.generateMipmaps = false; this.texture.minFilter = THREE.LinearFilter; this.texture.flipY = false; this.texture.premultiplyAlpha = true
  }

  async open(): Promise<void> {
    if (this.index.length) return
    const file = await this.get('states.json')
    this.index = file.chunks; this.lives = new Map(file.names.map(([name, from, to]: [string, number, number]) => [name, [from, to]]))
  }

  /** First and last year of a state in the whole dataset. */
  life(name: string): [number, number] | undefined { return this.lives.get(name) }

  private chunkFor(year: number): number { return this.index.findIndex(([from, to]) => year >= from && year <= to) }

  ready(year: number): boolean { return this.chunks.has(this.chunkFor(year)) }

  want(year: number): void {
    const n = this.chunkFor(year)
    if (n < 0 || this.asked.has(n)) return
    this.asked.set(n, this.get(`states-${n}.json`).then((f) => { this.chunks.set(n, parseChunk(f)); this.onReady() }, () => { setTimeout(() => { this.asked.delete(n); this.onReady() }, 4000) }))
  }

  at(year: number): Slice[] { return this.chunks.get(this.chunkFor(year))?.slices.filter((s) => s.from <= year && s.to >= year) ?? [] }

  private shape(s: Slice): Shape {
    let shape = this.shapes.get(s)
    if (!shape) { shape = shapeOf([...this.chunks.values()].find((c) => c.slices.includes(s))!.bytes, s.at); this.shapes.set(s, shape) }
    return shape
  }

  /** Paint this year for the part of the world in view. `pixel` is the size of a screen pixel in degrees. */
  update(year: number, need: Box, pixel: number): void {
    if (!this.ready(year)) { this.want(year); return }
    const list = this.at(year), same = this.painted && list.length === this.shown.length && list.every((s, i) => s === this.shown[i])
    const fits = covers(this.box, need), sharp = this.box.wide < need.wide * 2.4
    if (same && fits && sharp) return
    const now = performance.now()
    if (this.painted && fits && now < this.next) { setTimeout(this.onReady, this.next - now); return }
    if (!fits || !sharp) this.box = roomy(need)
    this.shown = list
    this.paint(pixel)
    this.painted = true
    this.next = performance.now() + Math.max(50, (performance.now() - now) * 2)
  }

  private paint(pixel: number): void {
    const { ctx, box } = this, { width: w, height: h } = ctx.canvas, sx = w / box.wide, sy = h / box.high
    ctx.clearRect(0, 0, w, h)
    ctx.lineJoin = 'round'
    const seen: { color: string; fill: Path2D; edge: Path2D }[] = []
    for (const s of this.shown) {
      const { fill, edge, box: b } = this.shape(s)
      if (b[1] > box.north || b[3] < box.north - box.high) continue
      for (const turn of [-360, 0, 360]) {
        if (b[2] + turn < box.west || b[0] + turn > box.west + box.wide) continue
        const m = { a: sx / UNITS, b: 0, c: 0, d: -sy / UNITS, e: (turn - box.west) * sx, f: box.north * sy }, f = new Path2D(), e = new Path2D()
        f.addPath(fill, m); e.addPath(edge, m)
        seen.push({ color: STATE_COLORS[s.color], fill: f, edge: e })
      }
    }
    ctx.lineWidth = 0.3 * sx // first a wider band, so that simplified shapes still reach the coast
    for (const s of seen) { ctx.strokeStyle = s.color; ctx.stroke(s.edge) }
    for (const s of seen) { ctx.fillStyle = s.color; ctx.fill(s.fill, 'evenodd') }
    ctx.lineWidth = Math.max(1, 1.3 * pixel * sx); ctx.strokeStyle = '#17313a'
    for (const s of seen) ctx.stroke(s.edge)
    this.texture.needsUpdate = true
  }

  /** The smallest state at this place, among those painted. */
  pick(lat: number, lon: number): Slice | null {
    return this.shown.findLast((s) => { const { box: b, rings: r } = this.shape(s); return lon >= b[0] && lon <= b[2] && lat >= b[1] && lat <= b[3] && inside(r, lat, lon) }) ?? null
  }
}
