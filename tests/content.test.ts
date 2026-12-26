import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { LAST_YEAR, placeOf, prepare, timeAt, type Topic } from '../src/content.ts'
import { statusPage } from '../tools/write_status.ts'

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const { topics } = JSON.parse(read('src/content/topics.json'))
const meta = JSON.parse(read('public/data/geology.json')), relief = JSON.parse(read('public/data/landscape.json'))
const files = topics.filter((t: any) => t.status !== 'planned').map((t: any) => ({ id: t.id, listed: t.sections, topic: prepare(JSON.parse(read(`src/content/${t.id}.json`))) as Topic }))
const geology = files.find((f: any) => f.id === 'geology')!.topic
/** Run a check on every topic file that is not just planned. */
const each = (name: string, check: (topic: any, listed: any[]) => void) => { for (const f of files) test(`${f.id}: ${name}`, () => check(f.topic, f.listed)) }
const onEarth = ([lat, lon]: number[], what: string) => assert.ok(Math.abs(lat) <= 90 && Math.abs(lon) <= 180, `${what} is not on Earth: ${lat}, ${lon}`)

each('every claim has a date, a confidence with its reason, and at least one quoted source', ({ claims, sources }) => {
  for (const [id, c] of Object.entries<any>(claims)) {
    for (const key of ['title', 'when', 'text', 'reason']) assert.ok(c[key]?.trim(), `${id} has no ${key}`)
    assert.ok(['well supported', 'approximate', 'debated'].includes(c.confidence), `${id}: unknown confidence "${c.confidence}"`)
    assert.ok(c.evidence.length > 0, `${id} has no evidence`)
    for (const e of c.evidence) { assert.ok(sources[e.source], `${id} cites unknown source ${e.source}`); assert.ok(e.quote.length > 20, `${id}: quote too short`) }
  }
})

each('every source is used and has a link', ({ claims, sources, labels }) => {
  const used = new Set([...Object.values<any>(claims).flatMap((c) => c.evidence), ...Object.values<any>(labels).flat().flatMap((l: any) => l.evidence ?? [])].map((e: any) => e.source))
  for (const [id, s] of Object.entries<any>(sources)) { assert.ok(used.has(id), `${id} is never cited`); assert.ok(s.cite?.trim(), `${id} has no name`); assert.match(s.url, /^https:\/\//) }
})

each('sections match the topic list, and every claim is an event in at least one of them', ({ sections, claims }, listed) => {
  assert.deepEqual(sections.map((s: any) => s.id), listed.map((s: any) => s.id))
  const shown = new Set(sections.flatMap((s: any) => s.stops.map((x: any) => x.claim)))
  for (const id of Object.keys(claims)) assert.ok(shown.has(id), `${id} is never shown`)
  for (const id of shown) assert.ok(claims[id as string], `unknown claim ${id}`)
})

each('events run from oldest to newest, inside the timeline', ({ sections }) => {
  for (const s of sections) {
    assert.ok(s.oldest > s.newest && s.newest >= 0 && s.start <= s.oldest && s.start >= s.newest, `${s.id}: odd timeline`)
    s.stops.reduce((before: number, x: any) => { assert.ok(x.t <= before, `${s.id}/${x.claim} is out of order`); return x.t }, Infinity)
    for (const x of s.stops) {
      onEarth(x.view, `${s.id}/${x.claim}`)
      for (const t of [x.t, x.before ?? x.t]) assert.ok(Number.isFinite(t) && t <= s.oldest && t >= s.newest, `${s.id}/${x.claim} is outside the timeline`)
      if (x.undated) assert.equal(x.t, s.oldest, `${s.id}/${x.claim} has no date, so it belongs at the start`)
      if (x.before !== undefined) assert.ok(x.before > x.t, `${s.id}/${x.claim}: "before" is not before`)
      if (x.on) { assert.ok(relief.plateIds.includes(x.on[0]), x.claim); assert.ok(meta.plateIds.includes(x.on[1]), x.claim) }
    }
  }
})

each('dots and routes are on Earth, can be seen and lead to an event of their section', ({ sections }) => {
  for (const s of sections) for (const x of [...s.sites, ...s.routes]) {
    const name = `${s.id}/${x.name ?? x.claim}`
    for (const place of x.path ?? [x.at]) onEarth(place, name)
    assert.ok(x.t > x.to && x.to < s.oldest && x.t > s.newest, `${name}: ${x.t} to ${x.to} is never on the timeline`)
    assert.ok(s.stops.some((y: any) => y.claim === x.claim), `${name} leads to ${x.claim}, which is not an event here`)
    if (x.path) { assert.ok(x.path.length > 1, name); assert.ok(['forced', 'free', 'spread', 'land', 'sea'].includes(x.kind), name) }
  }
})

each('the dots and routes of an event are on the map when its date is reached', ({ sections }) => {
  const later = ['madjedbebe'] // here the arrow shows a later journey than the event
  for (const s of sections) for (const x of s.stops) for (const list of [s.sites, s.routes]) {
    if (x.undated || (list === s.routes && later.includes(x.claim))) continue
    const mine = list.filter((y: any) => y.claim === x.claim)
    if (mine.length) assert.ok(mine.some((y: any) => y.t >= x.t && y.to <= x.t), `${s.id}/${x.claim}: nothing to see at ${x.t}`)
  }
})

each('the timeline can be read both ways, also where old time is squeezed', ({ sections }) => {
  for (const s of sections) {
    assert.ok(s.squeeze === undefined || s.newest + s.squeeze > 0, s.id)
    assert.ok(Math.abs(placeOf(s, s.oldest)) < 1e-9 && Math.abs(placeOf(s, s.newest) - 1) < 1e-9, s.id)
    for (const x of s.stops) assert.ok(Math.abs(timeAt(s, placeOf(s, x.t)) - x.t) < 1e-6 * s.oldest, `${s.id}/${x.claim}`)
  }
})

each('a debate gives at least two positions, each from a source that is quoted', ({ claims }) => {
  for (const [id, c] of Object.entries<any>(claims)) {
    if (!c.views) continue
    assert.equal(c.confidence, 'debated', id); assert.ok(c.views.length > 1, id)
    for (const v of c.views) { assert.ok(v.name.trim() && v.text.trim(), id); assert.ok(c.evidence.some((e: any) => e.source === v.source), `${id}: ${v.source} is not quoted`) }
  }
})

each('periods run in order', ({ periods }) => {
  for (const list of Object.values<any>(periods)) list.reduce((before: number, [name, start]: [string, number]) => { assert.ok(start > before, name); return start }, 0)
})

test('section names are not used twice, because they are the page addresses', () => {
  const ids = files.flatMap((f: any) => f.topic.sections.map((s: any) => s.id))
  assert.equal(new Set(ids).size, ids.length)
})

test('calendar years become years before the end of the state map', () => {
  const s = prepare({ sections: [{ id: 'x', unit: 'yr', oldest: -500, start: -100, stops: [{ claim: 'a', year: 1947, before: 1946 }], sites: [{ name: 'b', at: [0, 0], year: -221, to: 1, claim: 'a' }] }] }).sections[0]
  assert.deepEqual([s.oldest, s.newest, s.start], [LAST_YEAR + 500, 0, LAST_YEAR + 100])
  assert.deepEqual([s.stops[0].t, s.stops[0].before, s.sites[0].t, s.sites[0].to], [LAST_YEAR - 1947, LAST_YEAR - 1946, LAST_YEAR + 221, LAST_YEAR - 1])
})

test('geology stays inside the range of its maps', () => { for (const s of geology.sections) assert.ok(s.oldest <= (s.unit === 'Ma' ? relief.tMax : 26), s.id) })

test('land-bridge dates in the text are the ones calculated from the coastline data', () => {
  for (const stop of geology.sections.find((s: any) => s.id === 'coastlines')!.stops) {
    const { bridge, text, when } = geology.claims[stop.claim]
    if (!bridge) continue
    assert.equal(stop.t, meta.bridges[bridge], stop.claim)
    assert.ok((text + when).includes((stop.t * 1000).toLocaleString('en')), `${stop.claim} does not mention ${stop.t * 1000}`)
  }
})

test('geology labels use plates in the model, and a name for something that no longer looks the same needs a source', () => {
  for (const l of geology.labels.Ma as any[]) {
    if ((l.kind === 'range' || l.kind === 'sea') && !(l.from <= 30)) assert.ok(geology.sources[l.evidence?.source] && l.evidence.quote.length > 20, l.text)
    if (l.plate) assert.ok(meta.plateIds.includes(l.plate), l.text)
    if (l.relief) assert.ok(relief.plateIds.includes(l.relief), l.text)
  }
})

test('STATUS.md is up to date (run: npm run status)', () => { assert.equal(read('STATUS.md'), statusPage(topics)) })
