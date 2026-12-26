/** The shape of the topic files in src/content, and the one place that turns their dates into timeline positions. */

/** The last year on the map of states. Sections that use calendar years count back from here. */
export const LAST_YEAR = 2024

/** Million years ago, thousand years ago, or calendar years. */
export type Unit = 'Ma' | 'ka' | 'yr'
export type Layer = 'finds' | 'states' | 'languages' | 'roman-roads' | 'silk-roads'
export interface Evidence { source: string; quote: string }
/** One side of a debate. `source` is one of the sources quoted as evidence. */
export interface Position { name: string; text: string; source: string }
export interface Claim { title: string; when: string; text: string; confidence: string; reason: string; evidence: Evidence[]; bridge?: string; views?: Position[] }
export interface Source { cite: string; url: string; kind: string }
/** `undated` marks something nobody can date: it stands at the start of the timeline and shows no year. `view` is latitude, longitude, zoom. With `on`, it is a present-day place that moves with a plate: [plate in the relief model, plate in the other two]. */
export interface Stop { claim: string; t: number; view: number[]; on?: number[]; before?: number; family?: string; undated?: boolean }
/** A named dot, shown from `t` until `to`. */
export interface Site { name: string; at: number[]; t: number; to: number; claim: string }
/** A drawn route: corners in order of travel. It shows a direction, not an exact path. */
export interface Route { path: number[][]; kind: 'forced' | 'free' | 'spread' | 'land' | 'sea'; t: number; to: number; claim: string }
export interface Section {
  /** With `squeeze`, older time takes up less room on the timeline. The smaller the number, the stronger the effect. */
  squeeze?: number
  /** Names for the timeline, in place of the periods of the topic: name, start, colour. */
  bands?: [string, number, string][]
  id: string; intro: string; unit: Unit; oldest: number; newest: number; start: number; step: number; view: number[]; note: string
  on?: number[]; wide?: number[]; mark?: number; highlight: string[]; layers: Layer[]; stops: Stop[]; sites: Site[]; routes: Route[]
}
export type Words = (string | { text: string; url: string })[]
export interface Topic {
  sources: Record<string, Source>; claims: Record<string, Claim>; sections: Section[]
  labels: Record<string, unknown[]>; periods: Record<string, [string, number, string][]>; about: { title: string; text: Words[] }[]
}

/** Where a time stands on the timeline, from 0 (oldest) to 1 (newest), and back again. */
export function placeOf(s: Section, t: number): number {
  if (s.squeeze === undefined) return (s.oldest - t) / (s.oldest - s.newest)
  const at = (v: number) => Math.log(v + s.squeeze!)
  return (at(s.oldest) - at(t)) / (at(s.oldest) - at(s.newest))
}
export function timeAt(s: Section, place: number): number {
  if (s.squeeze === undefined) return s.oldest - place * (s.oldest - s.newest)
  const c = s.squeeze
  return (s.oldest + c) * ((s.newest + c) / (s.oldest + c)) ** place - c
}

const signed = (year: number) => (year < 0 ? `${-year} BCE` : `${Math.max(1, year)} CE`)
/** A calendar year in words: 221 BCE, 1947 CE. There is no year 0. */
export const yearText = signed

/** Sections in calendar years are written with real years (BCE is negative). Everything else in the app counts back from today. */
export function prepare(file: any): Topic {
  const sections = file.sections.map((s: any): Section => {
    const back = (y: number | undefined) => (y === undefined ? undefined : s.unit === 'yr' ? LAST_YEAR - y : y)
    const dated = (x: any) => ({ ...x, t: back(x.t ?? x.year)!, ...(x.before === undefined ? {} : { before: back(x.before) }) })
    const newest = back(s.newest ?? (s.unit === 'yr' ? LAST_YEAR : 0))!
    const span = (x: any) => ({ ...dated(x), to: back(x.to) ?? newest })
    return {
      highlight: [], layers: [], note: '', ...s, oldest: back(s.oldest)!, newest, start: back(s.start)!, step: s.step ?? (s.unit === 'ka' ? 0.5 : 1),
      stops: s.stops.map(dated), sites: (s.sites ?? []).map(span), routes: (s.routes ?? []).map(span),
    }
  })
  return { labels: {}, periods: {}, about: [], ...file, sections }
}

/** Timeline bands for calendar years: plain centuries or thousands of years, because names such as “Middle Ages” fit only some regions. */
export function yearBands(section: Section): [string, number, string][] {
  const span = section.oldest - section.newest, size = span > 2700 ? 1000 : span > 900 ? 500 : 100, bands: [string, number, string][] = []
  const newest = LAST_YEAR - section.newest
  for (let end = Math.ceil(newest / size) * size, i = 0; LAST_YEAR - end < section.oldest; end -= size, i++) {
    const from = end - size, name = size === 100 ? `${from}s` : from < 0 ? `${-from} to ${end === 0 ? 1 : -end} BCE` : `${from || 1} to ${end} CE`
    bands.push([name, LAST_YEAR - from, `var(--years-${i % 2 ? 'b' : 'a'})`])
  }
  return bands
}
