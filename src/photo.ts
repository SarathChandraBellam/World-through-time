/** NASA's satellite photo: a base map of the whole Earth, and sharper tiles that load for the part in view when someone zooms in. */
import * as THREE from 'three'
import { angle, toVec } from './plates.ts'
import type { Box } from './states.ts'
import type { View } from './globe.ts'

export interface TileList { tile: number; levels: Record<string, { wide: number; tiles: [number, number][] }> }
interface Tile { level: number; x: number; y: number }
interface Slot { key: string; wanted: number; shown: number }
const key = (t: Tile) => `${t.level}/${t.x}-${t.y}`

/** The level that is sharp enough for this many screen pixels per radian. 0 is the base map. */
export function levelFor(list: TileList, baseWide: number, pixels: number): number {
  let level = 0, wide = baseWide
  for (const l of [1, 2]) { if (pixels > (wide / (2 * Math.PI)) * 1.15) level = l; wide = list.levels[l].wide }
  return level
}

/** The tiles that cover a part of the world, nearest to the middle of the view first. */
export function tilesFor(list: TileList, has: Set<string>, level: number, view: View, box: Box): Tile[] {
  if (!level) return []
  const across = list.levels[level].wide / list.tile, down = across / 2, size = 360 / across, middle = toVec(view.lat, view.lon), out: (Tile & { off: number })[] = []
  const first = Math.floor((box.west + 180) / size), count = Math.min(across, Math.floor((box.west + 180 + box.wide) / size) - first + 1)
  for (let y = Math.max(0, Math.floor((90 - box.north) / size)); y < down && y * size < 90 - box.north + box.high; y++) for (let i = 0; i < count; i++) {
    const x = (((first + i) % across) + across) % across, t = { level, x, y }
    if (has.has(key(t))) out.push({ ...t, off: angle(middle, toVec(90 - (y + 0.5) * size, (x + 0.5) * size - 180)) })
  }
  return out.sort((a, b) => a.off - b.off)
}

export class Photo {
  readonly atlas: THREE.DataTexture
  readonly book: THREE.DataTexture
  readonly slots: THREE.Vector2
  private list: TileList
  private has: Set<string>
  private held: Slot[]
  private loading = new Set<string>()
  private failed = new Map<string, number>()
  private wanted: Tile[] = []
  private turn = 0
  private folder: string
  private baseWide: number
  private renderer: THREE.WebGLRenderer
  private onReady: () => void

  constructor(renderer: THREE.WebGLRenderer, list: TileList, folder: string, baseWide: number, slots: [number, number], onReady: () => void) {
    this.renderer = renderer; this.list = list; this.folder = folder; this.baseWide = baseWide; this.onReady = onReady
    this.has = new Set(Object.entries(list.levels).flatMap(([l, { tiles }]) => tiles.map(([x, y]) => `${l}/${x}-${y}`)))
    this.slots = new THREE.Vector2(...slots)
    this.held = Array.from({ length: slots[0] * slots[1] }, () => ({ key: '', wanted: -1, shown: 0 }))
    this.atlas = new THREE.DataTexture(null, slots[0] * list.tile, slots[1] * list.tile)
    this.atlas.source.dataReady = false // makes room for the tiles without filling it
    this.atlas.minFilter = this.atlas.magFilter = THREE.LinearFilter; this.atlas.needsUpdate = true
    this.book = new THREE.DataTexture(new Uint8Array(32 * 24 * 4), 32, 24); this.book.needsUpdate = true
  }

  /** Ask for the tiles of a view. The ones in view stay, and the ones not seen for the longest time make room. */
  want(view: View, box: Box, pixels: number): void {
    const level = levelFor(this.list, this.baseWide, pixels), all = tilesFor(this.list, this.has, level, view, box)
    this.wanted = all.slice(0, this.held.length)
    this.turn++
    for (const t of this.wanted) { const slot = this.held.find((s) => s.key === key(t)); if (slot) slot.wanted = this.turn }
    this.pump()
  }

  /** True when no tile in view is still on its way. */
  get settled(): boolean { return this.wanted.every((t) => this.held.some((s) => s.key === key(t) && s.shown === 255) || this.failed.has(key(t))) }

  /** Fades new tiles in. Returns true while there is more to do. */
  step(): boolean {
    let busy = false
    this.held.forEach((s, i) => { if (s.key && s.shown < 255) { s.shown = Math.min(255, s.shown + 40); this.note(s, i); busy = true } })
    return busy
  }

  private note(s: Slot, i: number): void {
    const [level, x, y] = s.key.split(/[/-]/).map(Number), across = this.slots.x
    this.book.image.data!.set([i % across, Math.floor(i / across), 0, s.shown], ((y + (level === 1 ? 16 : 0)) * 32 + x) * 4)
    this.book.needsUpdate = true
  }

  private pump(): void {
    for (const t of this.wanted) {
      const k = key(t)
      if (this.loading.size >= 6) return
      if (this.loading.has(k) || this.held.some((s) => s.key === k) || performance.now() - (this.failed.get(k) ?? -1e9) < 8000) continue
      this.loading.add(k)
      this.load(`${this.folder}${k}.webp`).then((image) => { this.failed.delete(k); this.put(k, image); image.close() }, (err: unknown) => { console.error(err); this.failed.set(k, performance.now()) })
        .finally(() => { this.loading.delete(k); this.onReady(); this.pump() })
    }
  }

  private async load(url: string): Promise<ImageBitmap> {
    const r = await fetch(url)
    if (!r.ok) throw new Error(`${url}: ${r.status}`)
    return createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
  }

  private put(k: string, image: ImageBitmap): void {
    if (!this.wanted.some((t) => key(t) === k)) return // the view has moved on
    let i = 0
    this.held.forEach((s, j) => { if (s.wanted < this.held[i].wanted) i = j })
    const slot = this.held[i]
    if (slot.wanted === this.turn) return
    if (slot.key) { slot.shown = 0; this.note(slot, i) }
    const from = new THREE.Texture(image), at = new THREE.Vector2(i % this.slots.x, Math.floor(i / this.slots.x)).multiplyScalar(this.list.tile)
    this.renderer.copyTextureToTexture(from, this.atlas, null, at)
    from.dispose()
    Object.assign(slot, { key: k, wanted: this.turn, shown: 1 })
  }
}
