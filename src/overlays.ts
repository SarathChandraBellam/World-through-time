/** Dots and routes drawn on the globe: turns lists of places into arrays for the graphics card. */
import type { Route } from './content.ts'
import { angle, toVec, unpack, type Vec3 } from './plates.ts'

export type Ink = [number, number, number, number]
export interface Dots { place: Float32Array; span: Float32Array; group: Float32Array }
/** Each segment: two points, how far along the route they are, first and last time, ink, dashed or not, and the number of its route. */
export interface Segments { a: Float32Array; b: Float32Array; run: Float32Array; span: Float32Array; ink: Float32Array; dash: Float32Array; route: Float32Array }
/** A route that is drawn from its start to its end. `inset` is how many pixels the arrowhead stays away from the end, so that a dot there does not cover it. `run` is the distance from the start at each point of `line`. */
export interface Arrow { claim: string; t: number; to: number; ink: number; head: boolean; inset: number; line: Vec3[]; run: number[]; long: number }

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

type Row = [Vec3, Vec3, number, number, number, number, number, number, number]
const pack = (rows: Row[]): Segments => {
  const one = (i: number) => new Float32Array(rows.map((r) => r[i] as number))
  return {
    a: new Float32Array(rows.flatMap((r) => swap(r[0]))), b: new Float32Array(rows.flatMap((r) => swap(r[1]))), run: new Float32Array(rows.flatMap((r) => [r[2], r[3]])),
    span: new Float32Array(rows.flatMap((r) => [r[4], r[5]])), ink: one(6), dash: one(7), route: one(8),
  }
}

/** A smooth curve through the corners of a route. */
function curve(corners: number[][]): Vec3[] {
  const p = corners.map(([lat, lon]) => toVec(lat, lon)), line: Vec3[] = []
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[Math.max(0, i - 1)], b = p[i], c = p[i + 1], d = p[Math.min(p.length - 1, i + 2)], n = Math.max(2, Math.ceil(angle(b, c) / 0.02))
    for (let j = 0; j < n; j++) {
      const k = j / n, v = b.map((x, m) => 0.5 * (2 * x + (c[m] - a[m]) * k + (2 * a[m] - 5 * x + 4 * c[m] - d[m]) * k * k + (3 * x - a[m] - 3 * c[m] + d[m]) * k ** 3))
      line.push(between(v as Vec3, v as Vec3, 0))
    }
  }
  return [...line, p[p.length - 1]]
}

/** The routes of a section. Number 0 is kept for mapped roads, which are always drawn whole. */
export function drawnRoutes(routes: Route[], sites: { at: number[] }[] = []): { segments: Segments; arrows: Arrow[] } {
  const rows: Row[] = [], arrows: Arrow[] = []
  routes.forEach((r, n) => {
    const line = curve(r.path), ink = ROUTE_INKS[r.kind], dash = r.kind === 'spread' ? 1 : 0, run = [0]
    for (let i = 1; i < line.length; i++) { run.push(run[i - 1] + angle(line[i - 1], line[i])); rows.push([line[i - 1], line[i], run[i - 1], run[i], r.t, r.to, ink, dash, n + 1]) }
    arrows.push({ claim: r.claim, t: r.t, to: r.to, ink, head: r.kind !== 'land' && r.kind !== 'sea', inset: sites.some((s) => angle(toVec(s.at[0], s.at[1]), line[line.length - 1]) < 0.02) ? 9 : 0, line: line.map(swap), run, long: run[run.length - 1] })
  })
  return { segments: pack(rows), arrows }
}

/** The point of a route at some distance from its start, and a point just behind it. */
export function tipAt(a: Arrow, far: number): [Vec3, Vec3] {
  const at = (v: number): Vec3 => { const x = Math.max(0, Math.min(a.long, v)), i = Math.max(1, a.run.findIndex((r) => r >= x)); return between(a.line[i - 1], a.line[i], (x - a.run[i - 1]) / Math.max(1e-9, a.run[i] - a.run[i - 1])) }
  const tip = Math.max(far, 0.002)
  return [at(tip), at(tip - Math.min(0.02, tip))]
}

/** Mapped roads and trade routes, each group shown between two times. */
export function mappedRoutes(file: Record<string, string>, groups: { name: string; t: number; to: number }[]): Segments {
  const rows: Row[] = []
  for (const g of groups) {
    const raw = new Int16Array(unpack({ base64: file[g.name] }))
    for (let i = 0; i < raw.length; i += 4) {
      const a = toVec(raw[i] / 180, raw[i + 1] / 180), b = toVec(raw[i + 2] / 180, raw[i + 3] / 180), n = Math.max(1, Math.ceil(angle(a, b) / 0.05))
      for (let j = 0; j < n; j++) rows.push([between(a, b, j / n), between(a, b, (j + 1) / n), 0, 0, g.t, g.to, ROUTE_INKS[g.name], 0, 0])
    }
  }
  return pack(rows)
}

export function join(...parts: Segments[]): Segments {
  const keys = ['a', 'b', 'run', 'span', 'ink', 'dash', 'route'] as const
  return Object.fromEntries(keys.map((k) => { const out = new Float32Array(parts.reduce((n, p) => n + p[k].length, 0)); let at = 0; for (const p of parts) { out.set(p[k], at); at += p[k].length } return [k, out] })) as unknown as Segments
}
