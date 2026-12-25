import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { statusPage } from '../tools/write_status.ts'

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const { claims, sources, sections, periods, labels } = JSON.parse(read('src/content/geology.json'))
const { topics } = JSON.parse(read('src/content/topics.json'))
const meta = JSON.parse(read('public/data/geology.json')), relief = JSON.parse(read('public/data/landscape.json'))

test('every claim has a date, a confidence with its reason, and at least one quoted source', () => {
  for (const [id, c] of Object.entries<any>(claims)) {
    for (const key of ['title', 'when', 'text', 'reason']) assert.ok(c[key]?.trim(), `${id} has no ${key}`)
    assert.ok(['well supported', 'approximate', 'debated'].includes(c.confidence), `${id}: unknown confidence "${c.confidence}"`)
    assert.ok(c.evidence.length > 0, `${id} has no evidence`)
    for (const e of c.evidence) { assert.ok(sources[e.source], `${id} cites unknown source ${e.source}`); assert.ok(e.quote.length > 20, `${id}: quote too short`) }
  }
})

test('every source is used and has a link', () => {
  const used = new Set([...Object.values<any>(claims).flatMap((c) => c.evidence), ...labels.Ma.flatMap((l: any) => l.evidence ?? [])].map((e: any) => e.source))
  for (const [id, s] of Object.entries<any>(sources)) { assert.ok(used.has(id), `${id} is never cited`); assert.match(s.url, /^https:\/\//) }
})

test('sections match the topic list, and their events are real claims inside the time range', () => {
  assert.deepEqual(sections.map((s: any) => s.id), topics[0].sections.map((s: any) => s.id))
  for (const s of sections) for (const stop of s.stops) {
    assert.ok(claims[stop.claim], `${s.id}: unknown claim ${stop.claim}`)
    assert.ok(stop.t >= 0 && stop.t <= s.oldest && s.oldest <= (s.unit === 'Ma' ? relief.tMax : 26), `${s.id}/${stop.claim} is outside the timeline`)
    if (stop.on) { assert.ok(relief.plateIds.includes(stop.on[0]), stop.claim); assert.ok(meta.plateIds.includes(stop.on[1]), stop.claim) }
  }
})

test('land-bridge dates in the text are the ones calculated from the coastline data', () => {
  for (const stop of sections.find((s: any) => s.id === 'coastlines').stops) {
    const { bridge, text, when } = claims[stop.claim]
    if (!bridge) continue
    assert.equal(stop.t, meta.bridges[bridge], stop.claim)
    assert.ok((text + when).includes((stop.t * 1000).toLocaleString('en')), `${stop.claim} does not mention ${stop.t * 1000}`)
  }
})

test('events run from oldest to newest', () => {
  for (const s of sections) s.stops.reduce((before: number, x: any) => { assert.ok(x.t <= before, `${s.id}/${x.claim}`); return x.t }, Infinity)
})

test('a name for something that no longer looks the same needs a source', () => {
  for (const l of labels.Ma) if ((l.kind === 'range' || l.kind === 'sea') && !(l.from <= 30)) assert.ok(sources[l.evidence?.source] && l.evidence.quote.length > 20, l.text)
})

test('periods run in order and labels use plates in the model', () => {
  for (const list of Object.values<any>(periods)) list.reduce((before: number, [name, start]: [string, number]) => { assert.ok(start > before, name); return start }, 0)
  for (const l of labels.Ma) { if (l.plate) assert.ok(meta.plateIds.includes(l.plate), l.text); if (l.relief) assert.ok(relief.plateIds.includes(l.relief), l.text) }
})

test('STATUS.md is up to date (run: npm run status)', () => { assert.equal(read('STATUS.md'), statusPage(topics)) })
