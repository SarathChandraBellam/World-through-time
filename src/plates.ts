/** Reading the plate files made by the scripts in tools/, and the rotation maths. No drawing here. */

export type Vec3 = [number, number, number]
export type Quat = [number, number, number, number]
export type ModelId = 'scotese2018' | 'muller2022' | 'merdith2021'

/** Which plates a rotation file holds, and its time steps. */
export interface Table { plateIds: number[]; step: number; tMax: number }
export interface Meta extends Table { groups: string[]; models: ModelId[]; bridges: Record<string, number> }

export interface PlateMesh { positions: Int16Array; plate: Uint16Array; born: Uint16Array; group: Uint8Array; kind: Uint8Array; index: Uint32Array }

const VERTEX_BYTES = 12

/** The data files hold binary data as base64 text, because some web hosts refuse .bin files. */
export function unpack(file: { base64: string }): ArrayBuffer {
  return Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0)).buffer
}

export function parseMesh(buf: ArrayBuffer): PlateMesh {
  const view = new DataView(buf)
  const nv = view.getUint32(0, true), nf = view.getUint32(4, true)
  const out: PlateMesh = {
    positions: new Int16Array(nv * 3), plate: new Uint16Array(nv), born: new Uint16Array(nv),
    kind: new Uint8Array(nv), group: new Uint8Array(nv), index: new Uint32Array(buf.slice(8 + nv * VERTEX_BYTES, 8 + nv * VERTEX_BYTES + nf * 12)),
  }
  for (let i = 0; i < nv; i++) {
    const o = 8 + i * VERTEX_BYTES
    for (let k = 0; k < 3; k++) out.positions[i * 3 + k] = view.getInt16(o + k * 2, true)
    out.plate[i] = view.getUint16(o + 6, true)
    out.born[i] = view.getUint16(o + 8, true)
    out.kind[i] = view.getUint8(o + 10)
    out.group[i] = view.getUint8(o + 11)
  }
  return out
}

/** One rotation per plate per time step: quats[(plate * times + step) * 4]. */
export function parseRotations(buf: ArrayBuffer): Float32Array {
  return Float32Array.from(new Int16Array(buf), (v) => v / 32767)
}

export function toVec(lat: number, lon: number): Vec3 {
  const a = (lat * Math.PI) / 180, b = (lon * Math.PI) / 180
  return [Math.cos(a) * Math.cos(b), Math.cos(a) * Math.sin(b), Math.sin(a)]
}

/** Angle between two directions, in radians. */
export const angle = (a: Vec3, b: Vec3): number => Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))

export function toLatLon([x, y, z]: Vec3): [number, number] {
  return [(Math.asin(Math.max(-1, Math.min(1, z))) * 180) / Math.PI, (Math.atan2(y, x) * 180) / Math.PI]
}

export function rotate([x, y, z, w]: Quat, [a, b, c]: Vec3): Vec3 {
  const tx = 2 * (y * c - z * b), ty = 2 * (z * a - x * c), tz = 2 * (x * b - y * a)
  return [a + w * tx + y * tz - z * ty, b + w * ty + z * tx - x * tz, c + w * tz + x * ty - y * tx]
}

export class Rotations {
  readonly times: number
  readonly quats: Float32Array
  readonly rows: number
  private meta: Table
  constructor(quats: Float32Array, meta: Table) {
    this.quats = quats
    this.meta = meta
    this.rows = meta.plateIds.length
    this.times = meta.tMax / meta.step + 1
    if (quats.length !== this.rows * this.times * 4) throw new Error('The rotation file does not match its list of plates. Run the build scripts in tools/ again.')
  }

  row(plateId: number): number { return this.meta.plateIds.indexOf(plateId) }

  at(plateId: number, t: number): Quat {
    const row = this.row(plateId)
    if (row < 0) throw new Error(`Plate ${plateId} is not in the model`)
    const s = Math.max(0, Math.min(this.times - 1, t / this.meta.step)), i = Math.min(Math.floor(s), this.times - 2), f = s - i
    const a = (row * this.times + i) * 4
    const q = [0, 1, 2, 3].map((k) => this.quats[a + k] * (1 - f) + this.quats[a + 4 + k] * f)
    const n = Math.hypot(...q)
    return q.map((v) => v / n) as Quat
  }

  /** Where a present-day place was at time t (million years ago). */
  position(plateId: number, lat: number, lon: number, t: number): [number, number] {
    return toLatLon(rotate(this.at(plateId, t), toVec(lat, lon)))
  }

  /** Speed of a place relative to another plate in cm a year, averaged over two time steps. */
  relativeSpeed(plateId: number, otherId: number, lat: number, lon: number, t: number): number {
    const a = Math.max(0, t - this.meta.step), b = Math.min(this.meta.tMax, a + 2 * this.meta.step)
    const seen = (time: number): Vec3 => {
      const [x, y, z, w] = this.at(otherId, time)
      return rotate([-x, -y, -z, w], rotate(this.at(plateId, time), toVec(lat, lon)))
    }
    const p = seen(a), q = seen(b)
    return (angle(p, q) * 6371e5) / ((b - a) * 1e6)
  }
}
