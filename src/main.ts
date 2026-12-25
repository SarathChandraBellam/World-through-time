import '@fontsource-variable/geologica/wght.css'
import './style.css'
import geology from './content/geology.json'
import topicsFile from './content/topics.json'
import { Globe, type Label, type Rgb, type View } from './globe.ts'
import { Landscapes, ages, relief } from './landscapes.ts'
import { Rotations, parseMesh, parseRotations, toVec, unpack, type Meta, type ModelId, type Table } from './plates.ts'

type Unit = 'Ma' | 'ka'
interface Evidence { source: string; quote: string }
interface Claim { title: string; when: string; text: string; confidence: string; reason: string; evidence: Evidence[] }
/** `view` is latitude, longitude, zoom. With `on`, it is a present-day place that moves with a plate: [plate in the relief model, plate in the other two]. */
interface Stop { claim: string; t: number; view: number[]; on?: number[] }
interface Section { id: string; intro: string; unit: string; oldest: number; start: number; view: number[]; on?: number[]; wide?: number[]; mark?: number; highlight: string[]; stops: Stop[] }

const $ = <T extends HTMLElement>(sel: string): T => document.querySelector<T>(sel)!
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = ''): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag)
  if (text) el.textContent = text
  if (cls) el.className = cls
  return el
}
const link = (text: string, href: string) => { const a = make('a', text); a.href = href; a.target = '_blank'; a.rel = 'noopener'; return a }
const para = (...parts: (string | Node)[]) => { const el = make('p'); el.append(...parts); return el }
const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb
const mix = (a: Rgb, b: Rgb, k: number): Rgb => a.map((v, i) => v + (b[i] - v) * k) as Rgb

const SEA = rgb('#0f4c5f'), PLAIN = rgb('#a9c4b4')
const COLORS: Record<string, Rgb> = {
  other: rgb('#a9c4b4'), 'north-america': rgb('#d5cf5c'), 'south-america': rgb('#6cc070'), eurasia: rgb('#b9a2dd'), india: rgb('#f4583f'),
  africa: rgb('#f0b03f'), australia: rgb('#f3a3bb'), antarctica: rgb('#eef6f6'),
}
const MODELS: { id: ModelId; name: string; note: string }[] = [
  { id: 'scotese2018', name: 'Landscapes', note: 'Mountains, lowlands and seas, by Scotese and Wright' },
  { id: 'muller2022', name: 'Plain outlines, version 1', note: 'Today’s land shapes, moved by Müller and others' },
  { id: 'merdith2021', name: 'Plain outlines, version 2', note: 'Today’s land shapes, moved by Merdith and others' },
]
const DELHI = [501, 28.6, 77.2] as const, EUROPE = 301

const topic = topicsFile.topics[0]
const sections = geology.sections as Section[], claims = geology.claims as Record<string, Claim>
const sources = geology.sources as Record<string, { cite: string; url: string; kind: string }>
const calm = matchMedia('(prefers-reduced-motion: reduce)'), phone = matchMedia('(max-width: 760px)'), brief = matchMedia('(max-width: 760px), (max-height: 520px)')
const data = (name: string) => `${import.meta.env.BASE_URL}data/${name}`

let section = sections[0], t = section.start, model: ModelId = 'scotese2018', playing = false, dirty = true, chosen = -1, untouched = true
/** The place the view rides with as time moves, and the last time it was moved for. */
let anchor: { place: number[]; on: number[]; t: number } | null = null
let glide: { from: View; to: View; t0: number; t1: number; began: number } | null = null
let globe: Globe, landscapes: Landscapes, meta: Meta
const rotations: Partial<Record<ModelId, Rotations>> = {}

const unit = (): Unit => section.unit as Unit
const shown = () => (unit() === 'ka' ? Math.round(t * 2) / 2 : t)
const across = (v: number) => 100 - (v / section.oldest) * 100
function dateText(): [string, string] {
  const v = shown()
  if (v < 0.5) return ['Today', '']
  return unit() === 'ka' ? [(v * 1000).toLocaleString('en'), 'years ago'] : [String(Math.round(v)), 'million years ago']
}
const periodAt = (v: number) => geology.periods[unit()].find(([, start]) => v <= (start as number))?.[0] as string

function drawHeader(): void {
  $('#topics summary').textContent = topic.title
  $('#topics ol').replaceChildren(...topicsFile.topics.map((x) => {
    const li = make('li', x.title, x === topic ? 'here' : '')
    li.append(make('span', x === topic ? 'Open now' : 'Planned'))
    return li
  }))
}

function drawSections(): void {
  const nav = $('#sections')
  nav.replaceChildren(...topic.sections.map((s) => {
    const a = make('a', 'tab' in s ? s.tab : s.title)
    a.href = `#${s.id}`
    if (s.id === section.id) a.setAttribute('aria-current', 'page')
    return a
  }))
  const here = nav.querySelector<HTMLElement>('[aria-current]')
  if (here) nav.scrollLeft = here.offsetLeft - nav.offsetLeft - 16
}

function drawTrack(): void {
  const track = $('#track'), width = track.clientWidth
  track.replaceChildren()
  let from = 0
  for (const [name, start, color] of geology.periods[unit()] as [string, number, string][]) {
    if (from >= section.oldest) break
    const end = Math.min(start, section.oldest), band = make('div', '', 'band'), share = (end - from) / section.oldest
    band.style.cssText = `left:${across(end)}%;width:${share * 100}%;background:${color}`
    const [r, g, b] = rgb(color)
    if (0.3 * r + 0.59 * g + 0.11 * b < 0.42) band.classList.add('dark')
    if (share * width > name.length * 7.4 + 8) band.append(make('b', name))
    track.append(band)
    from = end
  }
  for (const s of section.stops) { const dot = make('i', '', 'tick'); dot.style.left = `${across(s.t)}%`; track.append(dot) }
  track.append(make('div', '', 'hand'))
  track.setAttribute('aria-valuemin', '0')
  track.setAttribute('aria-valuemax', String(section.oldest))
  $('#ends span').textContent = unit() === 'ka' ? `${section.oldest},000 years ago` : `${section.oldest} million years ago`
}

function drawEvent(): void {
  const box = $('#event'), stop = section.stops[chosen]
  box.hidden = !stop
  $('#intro').hidden = Boolean(stop) || !untouched
  const n = section.stops.length, older = nextStop(-1), newer = nextStop(1)
  $('#steps span').textContent = stop ? `${chosen + 1} of ${n}` : `${n} events`
  for (const [id, i, word] of [['#back', older, 'Earlier'], ['#next', newer, 'Later']] as const) {
    const b = $<HTMLButtonElement>(id)
    b.disabled = i < 0
    b.setAttribute('aria-label', i < 0 ? `${word}: no more events` : `${word}: ${claims[section.stops[i].claim].title}`)
  }
  if (!stop) return
  const c = claims[stop.claim]
  if (box.dataset.claim === stop.claim) return
  box.dataset.claim = stop.claim
  const more = make('details', '', c.confidence.replace(' ', '-')), head = make('summary')
  const word = make('u'), name = () => { word.textContent = more.open ? 'Show less' : brief.matches ? 'Read more' : 'Evidence' }
  head.append(make('i'), c.confidence[0].toUpperCase() + c.confidence.slice(1), word)
  more.ontoggle = name
  more.append(head, make('p', c.text, 'phone-text'), make('p', c.reason))
  for (const e of c.evidence) {
    const src = sources[e.source], q = make('blockquote', `“${e.quote}”`)
    q.append(make('br'), link(`${src.cite} (${src.kind})`, src.url))
    more.append(q)
  }
  name()
  box.replaceChildren(make('h2', c.title), ...(c.when === 'Today' || c.when === `About ${stop.t} million years ago` ? [] : [make('p', c.when, 'date')]), make('p', c.text, 'text'), more)
}

/** The event before (-1) or after (1) the present moment. Events run from oldest to newest. */
function nextStop(way: 1 | -1): number {
  const s = section.stops
  if (chosen >= 0) return s[chosen + way] ? chosen + way : -1
  return way === 1 ? s.findIndex((x) => x.t < t) : s.findLastIndex((x) => x.t > t)
}

function drawOptions(): void {
  const ma = unit() === 'Ma', box = $('#options'), kids: Node[] = []
  const close = make('button', 'Close', 'close')
  close.type = 'button'; close.setAttribute('popovertarget', 'options'); close.setAttribute('popovertargetaction', 'hide')
  kids.push(close, make('h2', 'Map options'))
  if (ma) {
    const set = make('fieldset')
    set.append(make('legend', 'Three teams’ maps of the past'))
    for (const m of MODELS) {
      const label = make('label'), input = make('input'), words = make('span', m.name)
      input.type = 'radio'; input.name = 'model'; input.value = m.id; input.checked = m.id === model
      words.append(make('small', m.note)); label.append(input, words); set.append(label)
      input.onchange = () => { void setModel(m.id) }
    }
    kids.push(set)
  }
  const show = make('fieldset')
  show.append(make('legend', 'Show'))
  for (const [key, text] of [['names', 'Names'], ...(ma ? [['outline', 'Outline of today’s coasts']] : [])] as ['names' | 'outline', string][]) {
    const label = make('label'), input = make('input')
    input.type = 'checkbox'; input.checked = globe[key]
    input.onchange = () => { globe[key] = input.checked; dirty = true }
    label.append(input, make('span', text)); show.append(label)
  }
  kids.push(show)
  const key = make('div', '', 'key')
  key.append(make('i'), ...['Deep sea', 'Shallow', 'Lowland', 'High', 'Highest'].map((x) => make('span', x)))
  kids.push(make('h3', 'What the colours mean'), key)
  const macrostrat = ['Period dates and colours: ', link('Macrostrat', 'https://macrostrat.org'), ', CC BY 4.0. '] as const
  const etopo = ['Today’s relief: ', link('ETOPO 2022', 'https://doi.org/10.25921/fd45-gt74'), ', US NOAA. Ice areas and coasts: ', link('Natural Earth', 'https://www.naturalearthdata.com'), '.'] as const
  kids.push(...(ma
    ? [para('Colour shows height, not plants, deserts or ice. White on an old map is very high ground. Only today’s map also shows ice in white.'),
       make('h3', 'How sure is this?'),
       para('Old heights and shorelines are one team’s estimate, made from rocks and today’s relief. There is one map for every 5 million years, and the steps between are filled in smoothly. Small details can be wrong.'),
       para('Old maps show Antarctica’s rock without its ice, and parts of that rock lie below sea level.'),
       para('The thin dark lines are today’s coasts, so you can recognise places. The three teams’ maps come from related work. They disagree most about where the continents sat on the globe. India’s speed is measured against Europe.'),
       make('h3', 'Where the names come from'), nameSources(),
       make('h3', 'Data'),
       para('Landscapes: ', link('Scotese and Wright 2018', 'https://doi.org/10.5281/zenodo.5460860'), ', CC BY 4.0, coloured and shaded for this globe, moved with ', link('Scotese’s plate model', 'https://zenodo.org/records/10596610'), ', CC BY 4.0.'),
       para('Outlines: ', link('Müller and others 2022', 'https://zenodo.org/records/13636799'), ' and ', link('Merdith and others 2021', 'https://zenodo.org/records/13635864'), ', CC BY 4.0, simplified for this globe.'),
       para(...macrostrat, ...etopo)]
    : [para('Orange land is under water today. White is ice today, or very high ground. The much larger ice sheets of the ice age are not drawn.'),
       make('h3', 'How sure is this?'),
       para('This map moves in 500-year steps, in cells a few kilometres wide. Dates marked as our own calculation find the last step at which two places were still joined by land.'),
       make('h3', 'Data'),
       para('Coastlines: ', link('De Groeve and others 2022', 'https://doi.org/10.21942/uva.17215094.v1'), ', CC BY 4.0, resampled for this globe. ', ...macrostrat, ...etopo)]),
  para('A personal project. Not reviewed by geologists.'))
  box.replaceChildren(...kids)
}

function nameSources(): HTMLElement {
  const more = make('details'), list = make('ul')
  more.append(make('summary', 'Mountains and lost oceans'), make('p', 'Continents and today’s oceans carry their modern names. Other names appear only from the time their source gives.'), list)
  for (const l of geology.labels.Ma as (Label & { evidence?: Evidence })[]) {
    if (!l.evidence) continue
    const src = sources[l.evidence.source], li = make('li')
    li.append(make('b', l.text), ` “${l.evidence.quote}” `, link(src.cite, src.url))
    list.append(li)
  }
  return more
}

const viewOf = (view: number[], on: number[] | undefined, time: number): View => {
  const [lat, lon, zoom] = view
  if (!on || unit() !== 'Ma') return { lat, lon, zoom }
  const [a, b] = rotations[model]!.position(on[model === 'scotese2018' ? 0 : 1], lat, lon, time)
  return { lat: a, lon: b, zoom }
}

/** Keep the place being looked at in the same spot on screen while its plate moves. */
function ride(): void {
  if (!anchor || anchor.t === t) return
  const a = viewOf(anchor.place, anchor.on, anchor.t), b = viewOf(anchor.place, anchor.on, t), v = globe.view
  globe.view = { lat: Math.max(-89, Math.min(89, v.lat + b.lat - a.lat)), lon: ((v.lon + b.lon - a.lon + 540) % 360) - 180, zoom: v.zoom }
  anchor.t = t
}
const rideWith = (view: number[], on: number[] | undefined, time: number) => { anchor = on && unit() === 'Ma' ? { place: view, on, t: time } : null }

function openSection(id: string): void {
  section = sections.find((s) => s.id === id) ?? sections[0]
  playing = false; glide = null; t = section.start; untouched = true; chosen = section.stops.findIndex((s) => s.t === t)
  globe.view = viewOf(section.view, section.on, t); rideWith(section.view, section.on, t)
  const tint = meta.groups.map((g) => (section.highlight.includes(g) ? COLORS[g] : PLAIN))
  globe.setLand(tint, tint.map((c) => mix(SEA, c, 0.36)))
  globe.mark(section.mark ? globe.relief.row(section.mark) : -1)
  globe.setLabels(geology.labels[unit()] as Label[])
  $('#intro').textContent = section.intro
  if (section.id === 'india') void Promise.all([rotation('muller2022'), rotation('merdith2021')]).then(() => { dirty = true })
  drawSections(); drawTrack(); drawEvent(); drawOptions(); fit()
  landscapes.want(t, 1)
  dirty = true
}

function flyTo(i: number): void {
  const stop = section.stops[i], to = viewOf(stop.view, stop.on, stop.t)
  playing = false; chosen = i; untouched = false
  rideWith(stop.view, stop.on, stop.t)
  if (unit() === 'Ma') landscapes.want(stop.t)
  if (calm.matches) { t = stop.t; globe.view = to } else {
    const from = { ...globe.view }
    from.lon = to.lon - (((to.lon - from.lon + 540) % 360) - 180)
    glide = { from, to, t0: t, t1: stop.t, began: performance.now() }
  }
  drawEvent(); dirty = true
}

function setTime(v: number): void {
  glide = null; playing = false; untouched = false
  t = Math.max(0, Math.min(section.oldest, v))
  dirty = true
}

/** Angle between two points of view, in degrees. */
function apart(a: View, b: View): number {
  const p = toVec(a.lat, a.lon), q = toVec(b.lat, b.lon)
  return (Math.acos(Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2])) * 180) / Math.PI
}

/** The event at this moment, if one is close and in view. Keeps the chosen one when two share a date. */
function settle(): void {
  if (glide) return
  const near = section.oldest * 0.012, off = (i: number) => Math.abs(section.stops[i].t - t)
  const inView = (s: Stop) => { const v = viewOf(s.view, s.on, t); return apart(v, globe.view) < 30 + 60 * globe.view.zoom }
  let best = chosen >= 0 && off(chosen) <= near ? chosen : -1
  section.stops.forEach((s, i) => { if (off(i) <= near && inView(s) && (best < 0 || off(i) < off(best))) best = i })
  if (best !== chosen) { chosen = best; drawEvent() }
}

function readout(): void {
  const box = $('#readout'), all = MODELS.map((m) => rotations[m.id])
  box.hidden = section.id !== 'india' || all.some((r) => !r)
  if (box.hidden) return
  const lats = all.map((r) => Math.round(r!.position(...DELHI, t)[0])).sort((a, b) => a - b), lo = lats[0], hi = lats[2]
  const side = (v: number) => (v === 0 ? 'the equator' : `${Math.abs(v)}° ${v < 0 ? 'south' : 'north'}`)
  const where = t < 1 || lo === hi ? side(hi) : lo < 0 && hi < 0 ? `${-hi}° to ${-lo}° south` : lo > 0 && hi > 0 ? `${lo}° to ${hi}° north` : `${side(lo)} to ${side(hi)}`
  const speed = Math.round(rotations[model]!.relativeSpeed(DELHI[0], EUROPE, DELHI[1], DELHI[2], t))
  box.textContent = `Delhi: ${where}${t < 1 ? '' : ', depending on the map'}. India’s speed: about ${speed} cm a year (our calculation).`
}

/** Tells the globe how much room the panels leave. */
function fit(): void {
  const head = $('header').getBoundingClientRect(), time = $('#time').getBoundingClientRect(), card = $('#card').getBoundingClientRect()
  globe.frame = phone.matches
    ? { left: 0, right: 0, top: head.bottom, bottom: innerHeight - card.bottom + 128, grow: 1.24 }
    : { left: innerWidth > 1000 ? card.right - 90 : 0, right: 0, top: head.bottom - 14, bottom: innerHeight - time.top - 14, grow: 1.05 }
}

/** True when the relief on the globe is not yet the one for this date, and has not been for a moment. */
let lateFrom = 0
function isLate(): boolean {
  if (glide || unit() !== 'Ma' || model !== 'scotese2018' || landscapes.sharp(t)) { lateFrom = 0; return false }
  if (!lateFrom) { lateFrom = performance.now(); setTimeout(() => { dirty = true }, 350) }
  return performance.now() - lateFrom > 300
}

function paint(): void {
  settle()
  if (!glide) ride()
  const [big, small] = dateText(), v = shown(), track = $('#track')
  $('#when strong').textContent = big
  $('#when span').textContent = small ? `${small}, ${periodAt(v)}` : ''
  $('#play').textContent = playing ? 'Pause' : 'Play'
  track.querySelector<HTMLElement>('.hand')!.style.left = `${across(t)}%`
  track.setAttribute('aria-valuenow', String(v)); track.setAttribute('aria-valuetext', `${big} ${small}`.trim())
  $('#intro').hidden = chosen >= 0 || !untouched
  const unsure = unit() === 'Ma' && t > 320, late = isLate(), notice = $('#notice')
  notice.hidden = !unsure && !late
  if (late) notice.textContent = `${landscapes.stuck(t) ? 'The map for this date did not load. Trying again.' : 'The map for this date is still loading.'} The mountains and seas shown belong to another date.`
  else if (unsure) notice.textContent = 'Before 320 million years ago, positions are much less certain.'
  readout()
  if (unit() === 'ka') globe.draw({ map: 'coast', t })
  else if (model === 'scotese2018') { landscapes.want(glide ? glide.t1 : t, playing ? 5 : 1); globe.draw({ map: 'relief', t }) }
  else globe.draw({ map: 'plain', t, rotations: rotations[model]! })
}

let last = 0
function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000)
  last = now
  if (glide) {
    const k = Math.min(1, (now - glide.began) / 1600), e = k * k * (3 - 2 * k), lerp = (a: number, b: number) => a + (b - a) * e
    t = lerp(glide.t0, glide.t1)
    globe.view = { lat: lerp(glide.from.lat, glide.to.lat), lon: lerp(glide.from.lon, glide.to.lon), zoom: lerp(glide.from.zoom, glide.to.zoom) }
    if (k === 1) glide = null
    dirty = true
  } else if (playing) {
    if (unit() === 'ka' || model !== 'scotese2018' || landscapes.sharp(t)) t = Math.max(0, t - (section.oldest / 30) * dt) // waits for a map that is still loading
    if (t === 0) playing = false
    dirty = true
  }
  if (dirty) { dirty = false; paint() }
  requestAnimationFrame(frame)
}

const get = async (name: string) => { const r = await fetch(data(name)); if (!r.ok) throw new Error(`${name}: ${r.status}`); return r.json() }
const asked: Partial<Record<ModelId, Promise<void>>> = {}
function rotation(id: 'muller2022' | 'merdith2021'): Promise<void> {
  return (asked[id] ??= get(`rotations-${id}.json`).then((f) => { rotations[id] = new Rotations(parseRotations(unpack(f)), meta) }))
}
let plain: Promise<void> | null = null
async function setModel(id: ModelId): Promise<void> {
  if (id !== 'scotese2018') {
    plain ??= get('plates.json').then((f) => globe.addPlain(parseMesh(unpack(f))))
    await Promise.all([plain, rotation(id)])
  }
  model = id
  if (anchor) globe.view = viewOf(anchor.place, anchor.on, t)
  dirty = true
}

function listen(): void {
  const track = $('#track'), at = (e: PointerEvent) => { const r = track.getBoundingClientRect(); return (1 - (e.clientX - r.left) / r.width) * section.oldest }
  let moved = false, from = 0
  track.addEventListener('pointerdown', (e) => { track.setPointerCapture(e.pointerId); moved = false; from = e.clientX })
  track.addEventListener('pointermove', (e) => { if (track.hasPointerCapture(e.pointerId) && (moved || Math.abs(e.clientX - from) > 3)) { moved = true; setTime(at(e)) } })
  track.addEventListener('pointerup', (e) => {
    if (moved) return
    const v = at(e), reach = (10 / track.clientWidth) * section.oldest
    const hit = section.stops.reduce((best, s, i) => (Math.abs(s.t - v) < reach && (best < 0 || Math.abs(s.t - v) < Math.abs(section.stops[best].t - v)) ? i : best), -1)
    if (hit >= 0) flyTo(hit); else setTime(v)
  })
  track.addEventListener('keydown', (e) => {
    const small = unit() === 'ka' ? 0.5 : 1, step: Record<string, number> = { ArrowLeft: small, ArrowRight: -small, ArrowUp: -small, ArrowDown: small, PageUp: -small * 10, PageDown: small * 10, Home: 1e4, End: -1e4 }
    if (step[e.key] === undefined) return
    e.preventDefault(); setTime(t + step[e.key])
  })
  $('#back').addEventListener('click', () => { const i = nextStop(-1); if (i >= 0) flyTo(i) })
  $('#next').addEventListener('click', () => { const i = nextStop(1); if (i >= 0) flyTo(i) })
  $('#play').addEventListener('click', () => { glide = null; untouched = false; if (!playing && t === 0) { const [lat, lon, zoom] = section.wide ?? section.view; t = section.oldest; globe.view = { lat, lon, zoom }; anchor = null } playing = !playing; dirty = true })
  globe.onDrag = () => { if (glide) { t = glide.t1; glide = null } dirty = true }
  addEventListener('hashchange', () => { if (sections.some((s) => `#${s.id}` === location.hash)) openSection(location.hash.slice(1)) })
  addEventListener('click', (e) => { const menu = $<HTMLDetailsElement>('#topics'); if (!menu.contains(e.target as Node)) menu.open = false })
  addEventListener('keydown', (e) => { if (e.key === 'Escape') $<HTMLDetailsElement>('#topics').open = false })
  new ResizeObserver(() => { globe.resize(); fit(); drawTrack(); dirty = true }).observe($('#globe'))
}

async function start(): Promise<void> {
  const small = innerWidth < 900
  const today = relief(data(small ? 'today-small.webp' : 'today.webp'))
  landscapes = new Landscapes({ step: 5, last: 540, keep: small ? 7 : 12, onReady: () => { dirty = true }, load: (at) => (at === 0 ? today : relief(data(`land/${at}.webp`), small ? 2048 : undefined)) })
  const [m, table, pieces, turns, outline] = (await Promise.all(['geology', 'landscape', 'carriers', 'rotations-scotese2018', 'outline'].map((n) => get(`${n}.json`)))) as [Meta, Table, ...{ base64: string }[]]
  meta = m
  rotations.scotese2018 = new Rotations(parseRotations(unpack(turns)), table)
  globe = new Globe($('#globe'), $('#labels'), {
    pieces: parseMesh(unpack(pieces)), outline: unpack(outline), relief: rotations.scotese2018, landscapes, today: await today,
    colors: { sea: SEA, line: rgb('#a5dbe0'), drowned: rgb('#f5a13b'), faint: rgb('#1d3b33'), strong: rgb('#c8230f') },
  })
  globe.avoid = [$('#brand'), $('#sections'), $('#open-options'), $('#card'), $('#time')]
  globe.resize()
  listen()
  openSection(location.hash.slice(1))
  requestAnimationFrame(frame)
  globe.setCoast(await ages(data(globe.maxTexture >= 8192 && !small ? 'coast-age.png' : 'coast-age-small.png')))
  dirty = true
}

drawHeader()
start().catch((err: unknown) => {
  console.error(err)
  $('#intro').textContent = 'The globe could not start. It needs a browser with WebGL 2, and the map files must finish loading. Reload the page to try again.'
})
