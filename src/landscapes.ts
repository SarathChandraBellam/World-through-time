/** Loads the ancient height maps (one every 5 million years) as they are needed and keeps only a few in memory. */
import * as THREE from 'three'

export interface Pair { a: THREE.Texture; b: THREE.Texture; ta: number; tb: number; mix: number }

/** Colours for heights in metres. They show height only, not plants, deserts or ice. The sea matches the satellite photo. */
export const SEA_COLORS: [number, string][] = [[-7000, '#040a20'], [-5200, '#071230'], [-3800, '#0c1f48'], [-2400, '#143564'], [-1000, '#1d4a83'], [-200, '#28598f'], [-30, '#33699f'], [0, '#4583b0']]
export const LAND_COLORS: [number, string][] = [[0, '#5d7344'], [150, '#6c7d49'], [450, '#8a8a55'], [900, '#a6905f'], [1700, '#a07d55'], [2700, '#8c6b50'], [3700, '#8f8078'], [4700, '#cfcac4'], [5800, '#ffffff'], [7000, '#ffffff']]

/** The height in metres that each of the 256 steps of a height map stands for. The steps are set in tools/build_landscapes.py. */
export const heightOf = (step: number): number => { const off = Math.max(-1, Math.min(1, (step - 128) / 110)); return off * Math.abs(off) * 7000 }
/** One row of colours, one for each step. */
export function ramp(): THREE.DataTexture {
  const out = new Uint8Array(256 * 4), part = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16)
  for (let s = 0; s < 256; s++) {
    const z = heightOf(s), list = s < 128 ? SEA_COLORS : LAND_COLORS, j = Math.max(1, list.findIndex(([h]) => h >= z)), [h0, c0] = list[j - 1], [h1, c1] = list[j], k = (z - h0) / (h1 - h0)
    out.set([...[0, 1, 2].map((i) => part(c0, i) + (part(c1, i) - part(c0, i)) * k), 255], s * 4)
  }
  const t = new THREE.DataTexture(out, 256, 1)
  t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true
  return t
}

/** Loads a world map. A grey one takes a quarter of the memory. */
export async function picture(from: string | Promise<Response>, grey = false): Promise<THREE.Texture> {
  const r = await (typeof from === 'string' ? fetch(from) : from)
  if (!r.ok) throw new Error(`${r.url}: ${r.status}`)
  const plain: ImageBitmapOptions = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }
  const image = await createImageBitmap(await r.blob(), plain)
  const t = new THREE.Texture(image)
  if (grey) t.format = THREE.RedFormat
  t.flipY = false; t.wrapS = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 4; t.needsUpdate = true
  t.onUpdate = () => { image.close(); t.onUpdate = null }
  return t
}

/** The ice-age coastline file: each pixel holds a date, so it must be read without smoothing. */
export async function ages(url: string): Promise<THREE.Texture> {
  const t = await new THREE.TextureLoader().loadAsync(url)
  t.flipY = false; t.generateMipmaps = false; t.minFilter = t.magFilter = THREE.NearestFilter; t.colorSpace = THREE.NoColorSpace
  return t
}

export class Landscapes {
  private ready = new Map<number, THREE.Texture>()
  private busy = new Set<number>()
  private failed = new Set<number>()
  private wanted: number[] = []
  private step: number
  private last: number
  private keep: number
  private load: (t: number) => Promise<THREE.Texture>
  private onReady: () => void

  constructor(opts: { step: number; last: number; keep: number; load: (t: number) => Promise<THREE.Texture>; onReady: () => void }) {
    this.step = opts.step; this.last = opts.last; this.keep = opts.keep; this.load = opts.load; this.onReady = opts.onReady
  }

  /** Ask for the maps around t. `ahead` is how many more to fetch towards today, for playing. */
  want(t: number, ahead = 0): void {
    const low = Math.floor(t / this.step) * this.step
    this.wanted = [low, low + this.step]
    for (let i = 1; i <= ahead; i++) this.wanted.push(low - i * this.step)
    this.wanted = this.wanted.filter((x) => x >= 0 && x <= this.last)
    this.pump()
  }

  /** The nearest loaded maps on either side of t. */
  pair(t: number): Pair | null {
    let lo = -Infinity, hi = Infinity
    for (const x of this.ready.keys()) { if (x <= t && x > lo) lo = x; if (x >= t && x < hi) hi = x }
    if (lo === -Infinity) lo = hi
    if (hi === Infinity) hi = lo
    const a = this.ready.get(lo), b = this.ready.get(hi)
    return a && b ? { a, b, ta: lo, tb: hi, mix: hi === lo ? 0 : (t - lo) / (hi - lo) } : null
  }

  /** True when the two maps on either side of t are both here. */
  sharp(t: number): boolean {
    const low = Math.floor(t / this.step) * this.step
    return this.ready.has(low) && (t === low || this.ready.has(low + this.step))
  }

  /** True when a map needed for t could not be loaded. It is tried again every few seconds. */
  stuck(t: number): boolean {
    const low = Math.floor(t / this.step) * this.step
    return this.failed.has(low) || (t !== low && this.failed.has(low + this.step))
  }

  private pump(): void {
    for (const t of this.wanted) {
      if (this.busy.size >= 4) return
      if (this.ready.has(t) || this.busy.has(t) || this.failed.has(t)) continue
      this.busy.add(t)
      this.load(t).then((tex) => { this.ready.set(t, tex); this.trim() }, (err: unknown) => { console.error(err); this.failed.add(t); setTimeout(() => { this.failed.delete(t); this.onReady(); this.pump() }, 4000) })
        .finally(() => { this.busy.delete(t); this.onReady(); this.pump() })
    }
  }

  private trim(): void {
    if (this.ready.size <= this.keep) return
    const near = this.wanted[0] ?? 0
    const spare = [...this.ready.keys()].filter((t) => t > 0 && !this.wanted.includes(t)).sort((p, q) => Math.abs(q - near) - Math.abs(p - near))
    while (this.ready.size > this.keep && spare.length) { const t = spare.shift()!; this.ready.get(t)!.dispose(); this.ready.delete(t) }
  }
}
