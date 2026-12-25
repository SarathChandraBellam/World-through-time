/** Dots and routes drawn on the globe: turns lists of places into arrays for the graphics card. */
import type { Route } from './content.ts'
import { toVec, unpack, type Vec3 } from './plates.ts'

export type Ink = [number, number, number, number]
export interface Dots { place: Float32Array; span: Float32Array; group: Float32Array }
/** Each segment: two points, how far along the route they are, first and last time, ink, dashed or not. */
export interface Segments { a: Float32Array; b: Float32Array; run: Float32Array; span: Float32Array; ink: Float32Array; dash: Float32Array }

const swap = ([x, y, z]: Vec3): Vec3 => [x, z, -y]
export const ROUTE_INKS: Record<string, number> = { forced: 0, free: 1, spread: 2, land: 3, sea: 4, 'roman-sure': 5, 'roman-unsure': 6, 'silk-land': 3, 'silk-sea': 4 }

/** Places with a dated find. Times become thousand years ago. */
export function parseFinds(file: { count: number; base64: string }): Dots {
  const n = file.count, raw = unpack(file), at = new Int16Array(raw, 0, n * 2), years = new Uint16Array(raw, n * 4, n * 2)
  const out = { place: new Float32Array(n * 3), span: new Float32Array(n * 2), group: new Float32Array(n) }
  for (let i = 0; i < n; i++) {
    out.place.set(swap(toVec(at[i * 2] / 180, at[i * 2 + 1] / 180)), i * 3)
    out.span.set([years[i * 2 + 1] / 1000, years[i * 2] / 1000], i * 2)
  }
  return out
}

export interface Languages { dots: Dots; families: [string, number][] }
/** One dot for each language. Families are sorted by number of languages; only the first `named` keep their own group. */
export function parseLanguages(file: { count: number; families: [string, number][]; base64: string }): Languages {
  const n = file.count, raw = new Int16Array(unpack(file)), dots = { place: new Float32Array(n * 3), span: new Float32Array(n * 2), group: new Float32Array(n) }
  for (let i = 0; i < n; i++) {
    dots.place.set(swap(toVec(raw[i] / 180, raw[n + i] / 180)), i * 3)
    dots.span.set([1e9, -1], i * 2)
    dots.group[i] = raw[2 * n + i]
  }
  return { dots, families: file.families }
}

const between = (a: Vec3, b: Vec3, k: number): Vec3 => { const v = a.map((x, i) => x + (b[i] - x) * k), l = Math.hypot(...v); return v.map((x) => x / l) as Vec3 }
const angle = (a: Vec3, b: Vec3) => Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))

type Row = [Vec3, Vec3, number, number, number, number, number, number]
const pack = (rows: Row[]): Segments => ({
  a: new Float32Array(rows.flatMap((r) => swap(r[0]))), b: new Float32Array(rows.flatMap((r) => swap(r[1]))), run: new Float32Array(rows.flatMap((r) => [r[2], r[3]])),
  span: new Float32Array(rows.flatMap((r) => [r[4], r[5]])), ink: new Float32Array(rows.map((r) => r[6])), dash: new Float32Array(rows.map((r) => r[7])),
})

/** Smooth curves through the corners of each route, with an arrowhead at the end of a journey. */
export function drawnRoutes(routes: Route[]): Segments {
  const rows: Row[] = []
  for (const r of routes) {
    const p = r.path.map(([lat, lon]) => toVec(lat, lon)), ink = ROUTE_INKS[r.kind], dash = r.kind === 'spread' ? 1 : 0, line: Vec3[] = []
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[Math.max(0, i - 1)], b = p[i], c = p[i + 1], d = p[Math.min(p.length - 1, i + 2)], n = Math.max(2, Math.ceil(angle(b, c) / 0.02))
      for (let j = 0; j < n; j++) {
        const k = j / n, v = b.map((x, m) => 0.5 * (2 * x + (c[m] - a[m]) * k + (2 * a[m] - 5 * x + 4 * c[m] - d[m]) * k * k + (3 * x - a[m] - 3 * c[m] + d[m]) * k ** 3))
        line.push(between(v as Vec3, v as Vec3, 0))
      }
    }
    line.push(p[p.length - 1])
    let run = 0
    for (let i = 1; i < line.length; i++) { const step = angle(line[i - 1], line[i]); rows.push([line[i - 1], line[i], run, run + step, r.t, r.to, ink, dash]); run += step }
    if (r.kind === 'land' || r.kind === 'sea') continue
    const tip = line[line.length - 1], back = line[Math.max(0, line.length - 2)], size = Math.min(0.03, run / 5), away = tip.map((x, i) => back[i] - x), len = Math.hypot(...away)
    const side = [tip[1] * away[2] - tip[2] * away[1], tip[2] * away[0] - tip[0] * away[2], tip[0] * away[1] - tip[1] * away[0]]
    for (const s of [1, -1]) rows.push([between(tip.map((x, i) => x + (away[i] / len) * size + (side[i] / len) * size * 0.6 * s) as Vec3, tip, 0), tip, 0, 0, r.t, r.to, ink, 0])
  }
  return pack(rows)
}

/** Mapped roads and trade routes, each group shown between two times. */
export function mappedRoutes(file: Record<string, string>, groups: { name: string; t: number; to: number }[]): Segments {
  const rows: Row[] = []
  for (const g of groups) {
    const raw = new Int16Array(unpack({ base64: file[g.name] }))
    for (let i = 0; i < raw.length; i += 4) {
      const a = toVec(raw[i] / 180, raw[i + 1] / 180), b = toVec(raw[i + 2] / 180, raw[i + 3] / 180), n = Math.max(1, Math.ceil(angle(a, b) / 0.05))
      for (let j = 0; j < n; j++) rows.push([between(a, b, j / n), between(a, b, (j + 1) / n), 0, 0, g.t, g.to, ROUTE_INKS[g.name], 0])
    }
  }
  return pack(rows)
}

export function join(...parts: Segments[]): Segments {
  const keys = ['a', 'b', 'run', 'span', 'ink', 'dash'] as const
  return Object.fromEntries(keys.map((k) => { const out = new Float32Array(parts.reduce((n, p) => n + p[k].length, 0)); let at = 0; for (const p of parts) { out.set(p[k], at); at += p[k].length } return [k, out] })) as unknown as Segments
}
