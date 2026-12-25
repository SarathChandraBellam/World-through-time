/** Loads the relief maps (one every 5 million years) as they are needed and keeps only a few in memory. */
import * as THREE from 'three'

export interface Pair { a: THREE.Texture; b: THREE.Texture; ta: number; tb: number; mix: number }

export async function relief(url: string, maxWidth = Infinity): Promise<THREE.Texture> {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`${url}: ${r.status}`)
  const plain: ImageBitmapOptions = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }
  let image = await createImageBitmap(await r.blob(), plain)
  if (image.width > maxWidth) { const big = image; image = await createImageBitmap(big, { ...plain, resizeWidth: maxWidth, resizeHeight: maxWidth / 2, resizeQuality: 'high' }); big.close() }
  const t = new THREE.Texture(image)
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
