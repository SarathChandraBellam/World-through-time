import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { LAST_YEAR, prepare } from '../src/content.ts'
import { drawnRoutes, mappedRoutes, parseFinds, parseLanguages, ROUTE_INKS, tipAt } from '../src/overlays.ts'
import { angle } from '../src/plates.ts'
import { inside, parseChunk, rings, UNITS, type Chunk } from '../src/states.ts'

const data = (name: string) => JSON.parse(readFileSync(new URL(`../public/data/${name}`, import.meta.url), 'utf8'))
const index = data('states.json'), chunks: Chunk[] = index.chunks.map((_: unknown, i: number) => parseChunk(data(`states-${i}.json`)))
/** Every state that covers a place in a year. */
const at = (year: number, lat: number, lon: number) => {
  const c = chunks.find((x) => year >= x.from && year <= x.to)!
  return c.slices.filter((s) => s.from <= year && s.to >= year && inside(rings(c.bytes, s.at), lat, lon)).map((s) => s.name)
}
const unit = (list: Float32Array) => { for (let i = 0; i < list.length; i += 3) assert.ok(Math.abs(Math.hypot(list[i], list[i + 1], list[i + 2]) - 1) < 1e-3) }

test('the state files cover every year from the first state to the last map without a gap', () => {
  index.chunks.forEach(([from, to]: number[], i: number) => { assert.ok(from <= to); if (i) assert.equal(from, index.chunks[i - 1][1] + 1); assert.deepEqual([chunks[i].from, chunks[i].to], [from, to]) })
  assert.equal(index.chunks.at(-1)[1], LAST_YEAR)
})

test('every state shape can be read and stays on the map', () => {
  for (const c of chunks) for (const s of c.slices) {
    const list = rings(c.bytes, s.at)
    assert.ok(list.length > 0 && s.from <= s.to, s.name)
    for (const { points: p } of list) for (let i = 0; i < p.length; i += 2) assert.ok(Math.abs(p[i]) <= 180 * UNITS && Math.abs(p[i + 1]) <= 90 * UNITS, `${s.name} leaves the map`)
  }
})

test('known places belong to the right state', () => {
  const cases: [number, number, number, string | null][] = [
    [-500, 29.9, 52.9, 'Achaemenid Empire'], [117, 41.9, 12.6, 'Roman Empire'], [-245, 25.6, 85.1, 'Maurya Empire'], [1279, 47.2, 102.8, 'Mongol Empire'],
    [1605, 27.2, 78, 'Mughal Empire'], [1914, 28.6, 77.2, 'British Raj'], [1948, 28.6, 77.2, 'Republic of India'], [1000, -25, 134, null],
  ]
  for (const [year, lat, lon, name] of cases) { const found = at(year, lat, lon); if (name) assert.ok(found.includes(name), `${year}: ${found}`); else assert.deepEqual(found, []) }
})

test('dated finds and languages are read back as points on the globe', () => {
  const file = data('sites.json'), finds = parseFinds(file), speech = data('languages.json'), { dots, families } = parseLanguages(speech)
  assert.equal(finds.place.length, file.count * 3); assert.equal(dots.place.length, speech.count * 3)
  unit(finds.place); unit(dots.place)
  for (let i = 0; i < finds.span.length; i += 2) assert.ok(finds.span[i] >= finds.span[i + 1] && finds.span[i + 1] >= 0)
  for (const g of dots.group) assert.ok(Number.isInteger(g) && g >= 0)
  const wanted = prepare(JSON.parse(readFileSync(new URL('../src/content/culture.json', import.meta.url), 'utf8'))).sections[0].stops.flatMap((s) => s.family ?? [])
  assert.ok(wanted.length > 0); for (const f of wanted) assert.ok(families.some(([name]) => name === f), f)
})

test('routes become short segments of known colours', () => {
  const { segments: drawn, arrows: [arrow] } = drawnRoutes([{ path: [[0, 0], [10, 20], [30, 40]], kind: 'spread', t: 9, to: 2, claim: 'x' }])
  unit(drawn.a); unit(drawn.b); assert.ok(drawn.ink.length > 20 && drawn.ink.every((i) => i === ROUTE_INKS.spread))
  assert.ok(Math.abs(arrow.long - drawn.run.at(-1)!) < 1e-5 && arrow.head)
  const [tip, back] = tipAt(arrow, arrow.long), end = arrow.line.at(-1)!
  tip.forEach((v, i) => assert.ok(Math.abs(v - end[i]) < 1e-6)); assert.ok(angle(tip, back) > 0.01, 'the arrowhead needs a direction')
  for (const far of [0, arrow.long / 3]) assert.ok(tipAt(arrow, far).flat().every(Number.isFinite))
  const file = data('routes.json')
  for (const name of Object.keys(file)) { assert.ok(name in ROUTE_INKS, name); const m = mappedRoutes(file, [{ name, t: 3, to: 1 }]); assert.ok(m.ink.length > 0); unit(m.a) }
})
