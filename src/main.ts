import '@fontsource-variable/geologica/wght.css'
import './style.css'
import { prepare, yearBands, yearText, LAST_YEAR, type Layer, type Stop, type Topic, type Unit, type Words, type Evidence } from './content.ts'
import culture from './content/culture.json'
import geology from './content/geology.json'
import people from './content/people.json'
import politics from './content/politics.json'
import topicsFile from './content/topics.json'
import { Globe, type Label, type Look, type Rgb, type View } from './globe.ts'
import { Landscapes, ages, relief } from './landscapes.ts'
import { drawnRoutes, join, mappedRoutes, parseFinds, parseLanguages, type Dots, type Ink, type Languages } from './overlays.ts'
import { Rotations, parseMesh, parseRotations, toVec, unpack, type Meta, type ModelId, type Table } from './plates.ts'
import { States } from './states.ts'

const $ = <T extends HTMLElement>(sel: string): T => document.querySelector<T>(sel)!
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = ''): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag)
  if (text) el.textContent = text
  if (cls) el.className = cls
  return el
}
const link = (text: string, href: string) => { const a = make('a', text); a.href = href; a.target = '_blank'; a.rel = 'noopener'; return a }
const para = (...parts: (string | Node)[]) => { const el = make('p'); el.append(...parts); return el }
/** Reads #rrggbb, and #rgb too, because the build shortens colours where it can. */
const rgb = (hex: string): Rgb => (hex.length === 4 ? [1, 2, 3].map((i) => parseInt(hex[i] + hex[i], 16) / 255) : [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)) as Rgb
const mix = (a: Rgb, b: Rgb, k: number): Rgb => a.map((v, i) => v + (b[i] - v) * k) as Rgb

const COLORS: Record<string, Rgb> = {
  'north-america': rgb('#d5cf5c'), 'south-america': rgb('#6cc070'), eurasia: rgb('#b9a2dd'), india: rgb('#f4583f'),
  africa: rgb('#f0b03f'), australia: rgb('#f3a3bb'), antarctica: rgb('#eef6f6'),
}
/** The colour sets of style.css. The first one is what a new visitor sees. */
const LOOKS = [['white', 'White'], ['cream', 'Cream'], ['blue', 'Blue'], ['teal', 'Teal'], ['black', 'Black']]
const MODELS: { id: ModelId; name: string; note: string }[] = [
  { id: 'scotese2018', name: 'Landscapes', note: 'Mountains, lowlands and seas, by Scotese and Wright' },
  { id: 'muller2022', name: 'Plain outlines, version 1', note: 'Today’s land shapes, moved by Müller and others' },
  { id: 'merdith2021', name: 'Plain outlines, version 2', note: 'Today’s land shapes, moved by Merdith and others' },
]
const DELHI = [501, 28.6, 77.2] as const, EUROPE = 301

/** Line colours and widths, in the order of ROUTE_INKS. */
const ROUTE_LOOKS: Ink[] = [[...rgb('#b3140c'), 3], [...rgb('#0b5fa5'), 3], [...rgb('#5b2a8c'), 3], [...rgb('#7a2c10'), 1.8], [...rgb('#1c4fa0'), 1.8], [...rgb('#8d1b12'), 1.6], [...rgb('#8d1b12'), 1.1], [...rgb('#8d1b12'), 1]]
const FIND: Ink[] = [[...rgb('#d61f78'), 0.95]]
const FAMILY_COLORS = ['#e2574c', '#f0a23a', '#3f7fd0', '#f7d154', '#4fb36b', '#b06fd0', '#38b6b0', '#f08bb8', '#c9c9c9', '#8f8f8f', '#a66a3c', '#7f9b2f', '#ff7f50', '#2e8b8b']
/** The same families in words, in the order of the data. */
const FAMILY_NAMES = ['Austronesian', 'Atlantic-Congo, without Bantu', 'Indo-European', 'Bantu', 'Sino-Tibetan', 'Afro-Asiatic', 'Trans-New Guinea', 'Pama-Nyungan (Australia)', 'Sign languages, of many families', 'Languages with no known relatives', 'Otomanguean (Mexico)', 'Austroasiatic', 'Tai-Kadai', 'Dravidian']

const TOPICS: Record<string, Topic> = { geology: prepare(geology), people: prepare(people), politics: prepare(politics), culture: prepare(culture) }
const topicOf = (id: string) => topicsFile.topics.find((x) => x.sections.some((s) => s.id === id) && TOPICS[x.id]) ?? topicsFile.topics[0]
const calm = matchMedia('(prefers-reduced-motion: reduce)'), phone = matchMedia('(max-width: 760px)'), brief = matchMedia('(max-width: 760px), (max-height: 520px)')
const data = (name: string) => `${import.meta.env.BASE_URL}data/${name}`

let topic = topicsFile.topics[0], content = TOPICS.geology, section = content.sections[0], t = section.start, model: ModelId = 'scotese2018', playing = false, dirty = true, chosen = -1, untouched = true
/** The place the view rides with as time moves, and the last time it was moved for. */
let anchor: { place: number[]; on: number[]; t: number } | null = null
let glide: { from: View; to: View; t0: number; t1: number; began: number } | null = null
let globe: Globe, landscapes: Landscapes, states: States, meta: Meta, languages: Languages | null = null
/** The state that was tapped last. */
let picked = ''
const rotations: Partial<Record<ModelId, Rotations>> = {}

const unit = (): Unit => section.unit
const span = () => section.oldest - section.newest
const has = (layer: Layer) => section.layers.includes(layer)
/** The date in words: exact at an event, and in round steps in between. */
function shown(): number {
  if (unit() === 'Ma' || section.stops.some((s) => s.t === t || s.before === t)) return t
  const round = (v: number) => Math.round(v / section.step) * section.step
  return unit() === 'yr' ? Math.max(section.newest, Math.min(section.oldest, LAST_YEAR - round(LAST_YEAR - t))) : round(t)
}
const year = () => LAST_YEAR - Math.round(shown())
const across = (v: number) => ((section.oldest - v) / span()) * 100
function dateText(v = shown()): [string, string] {
  if (unit() === 'yr') { const [n, era] = yearText(LAST_YEAR - Math.round(v)).split(' '); return [n, era] }
  if (v < (unit() === 'ka' ? section.step : 0.5)) return ['Today', '']
  return unit() === 'ka' ? [Math.round(v * 1000).toLocaleString('en'), 'years ago'] : [String(Math.round(v)), 'million years ago']
}
const bands = () => (unit() === 'yr' ? yearBands(section) : content.periods[unit()])
const periodAt = (v: number) => (unit() === 'yr' ? '' : bands().find(([, start]) => v <= start)?.[0] ?? '')

function drawHeader(): void {
  $('#topics summary').textContent = topic.title
  $('#topics ol').replaceChildren(...topicsFile.topics.map((x) => {
    const li = make('li', '', x === topic ? 'here' : ''), first = TOPICS[x.id]?.sections[0], row = first ? make('a', x.title) : make('div', x.title)
    if (row instanceof HTMLAnchorElement) row.href = `#${first.id}`
    row.append(make('span', x === topic ? 'Open now' : first ? '' : 'Planned'))
    li.append(row)
    return li
  }))
}

function drawSections(): void {
  const nav = $('#sections')
  nav.replaceChildren(...topic.sections.map((s) => {
    const a = make('a', 'tab' in s ? (s.tab as string) : s.title)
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
  let from = section.newest
  for (const [name, start, color] of bands()) {
    if (from >= section.oldest) break
    if (start <= from) continue
    const end = Math.min(start, section.oldest), band = make('div', '', 'band'), share = (end - from) / span()
    band.style.cssText = `left:${across(end)}%;width:${share * 100}%;background:${color}`
    const [r, g, b] = color[0] === '#' ? rgb(color) : [1, 1, 1]
    if (0.3 * r + 0.59 * g + 0.11 * b < 0.42) band.classList.add('dark')
    if (share * width > name.length * 7.4 + 8) band.append(make('b', name))
    track.append(band)
    from = end
  }
  for (const s of section.stops) { const dot = make('i', '', 'tick'); dot.style.left = `${across(s.t)}%`; track.append(dot) }
  track.append(make('div', '', 'hand'))
  track.setAttribute('aria-valuemin', String(section.newest))
  track.setAttribute('aria-valuemax', String(section.oldest))
  const [first, last] = $('#ends').children
  first.textContent = dateText(section.oldest).join(' '); last.textContent = dateText(section.newest).join(' ').trim()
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
    b.setAttribute('aria-label', i < 0 ? `${word}: no more events` : `${word}: ${content.claims[section.stops[i].claim].title}`)
  }
  if (!stop) return
  const c = content.claims[stop.claim]
  if (box.dataset.claim === stop.claim) return
  box.dataset.claim = stop.claim
  const more = make('details', '', c.confidence.replace(' ', '-')), head = make('summary')
  const word = make('u'), name = () => { word.textContent = more.open ? 'Show less' : brief.matches ? 'Read more' : 'Evidence' }
  head.append(make('i'), c.confidence[0].toUpperCase() + c.confidence.slice(1), word)
  more.ontoggle = name
  more.append(head, make('p', c.text, 'phone-text'), make('p', c.reason))
  for (const e of c.evidence) {
    const src = content.sources[e.source], q = make('blockquote', `“${e.quote}”`)
    q.append(make('br'), link(`${src.cite} (${src.kind})`, src.url))
    more.append(q)
  }
  name()
  box.replaceChildren(make('h2', c.title), ...(c.when === 'Today' || c.when === `About ${stop.t} million years ago` || c.when === dateText(stop.t).join(' ') ? [] : [make('p', c.when, 'date')]), ...(stop.before === undefined ? [] : [compare(stop)]), make('p', c.text, 'text'), more)
}

/** Two buttons that move the map between the date before a change and the date after it. */
function compare(stop: Stop): HTMLElement {
  const box = make('div', '', 'compare')
  for (const [word, at] of [['Before', stop.before!], ['After', stop.t]] as const) {
    const b = make('button', `${word}, ${dateText(at).join(' ')}`)
    b.type = 'button'; b.dataset.at = String(at)
    b.onclick = () => { playing = false; travel({ ...globe.view }, at) }
    box.append(b)
  }
  return box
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
  kids.push(close, make('h2', 'Map options'), looks())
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
  if (topic.id !== 'geology') { kids.push(...about()); box.replaceChildren(...kids); return }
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

/** The colour choices. Each sample wears its own colour set. */
function looks(): HTMLElement {
  const set = make('fieldset', '', 'looks'), now = document.documentElement.dataset.look
  set.append(make('legend', 'Colours'))
  for (const [id, name] of LOOKS) {
    const label = make('label'), input = make('input'), sample = make('i')
    input.type = 'radio'; input.name = 'look'; input.value = id; input.checked = id === now
    input.onchange = () => {
      wear(id); globe.look = seaLook(); paintLand(); dirty = true
      try { localStorage.setItem('look', id) } catch { /* Some browsers block saving. The choice then lasts until the page closes. */ }
    }
    sample.dataset.look = id
    label.append(input, sample, name); set.append(label)
  }
  return set
}
const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim()
const seaLook = (): Look => ({ deep: rgb(css('deep')), mid: rgb(css('mid')), shallow: rgb(css('shallow')), grid: rgb(css('grid')), glow: rgb(css('glow')), rim: Number(css('rim')) })
function wear(id: string | null): void {
  document.documentElement.dataset.look = LOOKS.some(([x]) => x === id) ? id! : LOOKS[0][0]
  $<HTMLMetaElement>('meta[name=theme-color]').content = css('page')
}
/** Colours of the plain outline maps. The shelf around the land is a mix of land and sea. */
function paintLand(): void {
  const sea = rgb(css('deep')), plain = rgb(css('plain')), tint = meta.groups.map((g) => (section.highlight.includes(g) ? COLORS[g] : plain))
  globe.setLand(tint, tint.map((c) => mix(sea, c, 0.36)))
}

const words = (w: Words) => para(...w.map((x) => (typeof x === 'string' ? x : link(x.text, x.url))))
function about(): Node[] {
  const kids: Node[] = []
  if (section.routes.length || has('roman-roads') || has('silk-roads')) {
    const kinds: [string, string, boolean][] = [['forced', 'Forced movement', true], ['free', 'Movement by choice, or mostly so', true], ['spread', 'A spread or journey whose path is not known', true], ['land', 'Trade by land', false], ['sea', 'Trade by sea', false]]
    const used = new Set<string>([...section.routes.map((r) => r.kind), ...(has('silk-roads') ? ['land', 'sea'] : [])]), list = make('ul', '', 'lines')
    const row = (text: string, n: number, dashed = false) => { const li = make('li', text), i = make('i'); i.style.borderTop = `${Math.max(2, ROUTE_LOOKS[n][3])}px ${dashed ? 'dashed' : 'solid'} rgb(${ROUTE_LOOKS[n].slice(0, 3).map((v) => Math.round(v * 255))})`; li.prepend(i); list.append(li) }
    kinds.forEach(([kind, text], i) => { if (used.has(kind)) row(text, i, kind === 'spread') })
    if (has('roman-roads')) row('Roman main roads: thicker where the course is certain', 5)
    kids.push(make('h3', 'Lines on the map'), list)
  }
  if (has('languages')) {
    const list = make('ul', '', 'lines')
    FAMILY_NAMES.forEach((name, i) => { const li = make('li', name), dot = make('i', '', 'dot'); dot.style.background = FAMILY_COLORS[i]; li.prepend(dot); list.append(li) })
    kids.push(make('h3', 'Language families'), make('p', 'At an event, only the family it is about has a colour.'), list)
  }
  for (const a of content.about) kids.push(make('h3', a.title), ...a.text.map(words))
  return kids
}

function nameSources(): HTMLElement {
  const more = make('details'), list = make('ul')
  more.append(make('summary', 'Mountains and lost oceans'), make('p', 'Continents and today’s oceans carry their modern names. Other names appear only from the time their source gives.'), list)
  for (const l of geology.labels.Ma as (Label & { evidence?: Evidence })[]) {
    if (!l.evidence) continue
    const src = content.sources[l.evidence.source], li = make('li')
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
  topic = topicOf(id); content = TOPICS[topic.id]
  section = content.sections.find((s) => s.id === id) ?? content.sections[0]
  playing = false; glide = null; t = section.start; untouched = true; picked = ''; chosen = section.stops.findIndex((s) => s.t === t)
  globe.view = viewOf(section.view, section.on, t); rideWith(section.view, section.on, t)
  paintLand()
  globe.mark(section.mark ? globe.relief.row(section.mark) : -1)
  globe.mute = topic.id === 'geology' ? 0 : has('states') ? 0.8 : 0.25
  globe.setLabels([...section.sites.map((s): Label => ({ text: s.name, kind: 'site', at: s.at, from: s.t + section.step / 2, to: s.to, claim: s.claim })), ...((content.labels[section.id] ?? content.labels[unit()] ?? []) as Label[])])
  $('#intro').textContent = section.intro
  $('#event').dataset.claim = ''
  if (section.id === 'india') void Promise.all([rotation('muller2022'), rotation('merdith2021')]).then(() => { dirty = true })
  document.body.dataset.topic = topic.id
  drawHeader(); drawSections(); drawTrack(); drawEvent(); drawOptions(); fit()
  void addLayers()
  if (topic.id === 'geology') landscapes.want(t, 1)
  dirty = true
}

/** Fetches what this section draws on the globe, and puts it there. */
let finds: Dots | null = null
async function addLayers(): Promise<void> {
  const mine = section, drawn = drawnRoutes(section.routes), now = () => section === mine
  globe.setDots(null, [], 0); globe.setRoutes(drawn)
  if (has('states')) await states.open()
  if (has('finds')) { finds ??= parseFinds(await get('sites.json')); if (now()) globe.setDots(finds, FIND, 7.5) }
  if (has('languages')) { languages ??= parseLanguages(await get('languages.json')); if (now()) { globe.setDots(languages.dots, familyInks(), 6.5) } }
  if (has('roman-roads') || has('silk-roads')) {
    const file = await get('routes.json'), back = (y: number) => LAST_YEAR - y
    if (now()) globe.setRoutes(join(mappedRoutes(file, [
      ...(has('silk-roads') ? [{ name: 'silk-sea', t: back(-130), to: back(1500) }, { name: 'silk-land', t: back(-130), to: back(1500) }] : []),
      ...(has('roman-roads') ? [{ name: 'roman-unsure', t: back(100), to: back(400) }, { name: 'roman-sure', t: back(100), to: back(400) }] : [])]), drawn))
  }
  dirty = true
}

/** The family an event is about stands out. Without one, the largest families have their own colours. */
function familyInks(): Ink[] {
  const one = section.stops[chosen]?.family, names = languages!.families.map(([name]) => name)
  return Array.from({ length: 24 }, (_, i): Ink => {
    if (one) return names[i] === one ? [...rgb('#ff6a3d'), 1] : [...rgb('#ffffff'), 0.28]
    return i < FAMILY_COLORS.length ? [...rgb(FAMILY_COLORS[i]), 0.95] : [...rgb('#dfe7e6'), 0.75]
  })
}

/** Glide to a view and a date. */
function travel(to: View, time: number): void {
  if (calm.matches) { t = time; globe.view = to } else {
    const from = { ...globe.view }
    from.lon = to.lon - (((to.lon - from.lon + 540) % 360) - 180)
    glide = { from, to, t0: t, t1: time, began: performance.now() }
  }
  dirty = true
}

function flyTo(i: number): void {
  const stop = section.stops[i], to = viewOf(stop.view, stop.on, stop.t)
  playing = false; chosen = i; untouched = false
  rideWith(stop.view, stop.on, stop.t)
  if (unit() === 'Ma') landscapes.want(stop.t)
  travel(to, stop.t)
  drawEvent()
}

function setTime(v: number): void {
  glide = null; playing = false; untouched = false
  t = Math.max(section.newest, Math.min(section.oldest, v))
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
  const near = span() * 0.012, off = (i: number) => Math.abs(section.stops[i].t - t)
  const { t: end, before } = section.stops[chosen] ?? { t: 0 } as Stop, comparing = before !== undefined && t <= before + near && t >= end - near
  const inView = (s: Stop) => { const v = viewOf(s.view, s.on, t); return apart(v, globe.view) < 30 + 60 * globe.view.zoom }
  if (comparing) return
  let best = chosen >= 0 && off(chosen) <= near ? chosen : -1
  section.stops.forEach((s, i) => { if (off(i) <= near && inView(s) && (best < 0 || off(i) < off(best))) best = i })
  if (best !== chosen) { chosen = best; drawEvent() }
}

function readout(): void {
  const box = $('#readout'), all = MODELS.map((m) => rotations[m.id])
  if (topic.id !== 'geology') {
    const state = has('states') ? states.shown.find((s) => s.name === picked) : undefined, life = state && states.life(picked)
    box.textContent = life ? `${picked}${state.part ? ` (part of: ${state.part})` : ''}. On this map from ${yearText(life[0])} to ${life[1] >= LAST_YEAR ? 'today' : yearText(life[1])}.` : section.note
    box.hidden = !box.textContent
    return
  }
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
  if (glide || (unit() === 'Ma' ? model !== 'scotese2018' || landscapes.sharp(t) : !has('states') || states.ready(year()))) { lateFrom = 0; return false }
  if (!lateFrom) { lateFrom = performance.now(); setTimeout(() => { dirty = true }, 350) }
  return performance.now() - lateFrom > 300
}

function paint(): void {
  settle()
  if (!glide) ride()
  const undated = section.stops[chosen]?.undated && Math.abs(section.stops[chosen].t - t) < 0.5
  const [big, small] = undated ? ['No date', ''] : dateText(), v = shown(), track = $('#track'), period = periodAt(v)
  $('#when strong').textContent = big
  $('#when span').textContent = small && period ? `${small}, ${period}` : small
  $('#play').textContent = playing ? 'Pause' : 'Play'
  track.querySelector<HTMLElement>('.hand')!.style.left = `${across(t)}%`
  track.setAttribute('aria-valuenow', String(v)); track.setAttribute('aria-valuetext', `${big} ${small}`.trim())
  $('#intro').hidden = chosen >= 0 || !untouched
  for (const b of document.querySelectorAll<HTMLElement>('.compare button')) b.setAttribute('aria-pressed', String(Math.abs(Number(b.dataset.at) - t) < 0.5))
  const unsure = unit() === 'Ma' && t > 320, late = isLate(), noShore = unit() === 'ka' && v > 26, notice = $('#notice')
  notice.hidden = !unsure && !late && !noShore
  if (noShore) notice.textContent = 'Before 26,000 years ago you see today’s coasts.'
  else if (late && has('states')) notice.textContent = 'The borders for this date are still loading. The map shows another date.'
  else if (late) notice.textContent = `${landscapes.stuck(t) ? 'The map for this date did not load. Trying again.' : 'The map for this date is still loading.'} The mountains and seas shown belong to another date.`
  else if (unsure) notice.textContent = 'Before 320 million years ago, positions are much less certain.'
  readout()
  globe.chosen = section.stops[chosen]?.claim ?? ''
  if (has('languages') && languages) globe.setInks(familyInks())
  if (unit() !== 'Ma') globe.draw({ map: 'coast', t, ice: unit() === 'ka' && v <= 26 ? v : 0, year: has('states') ? year() : undefined })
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
    if (k === 1) { t = glide.t1; globe.view = glide.to; glide = null }
    dirty = true
  } else if (playing) {
    if (unit() === 'Ma' ? model !== 'scotese2018' || landscapes.sharp(t) : !has('states') || states.ready(year())) t = Math.max(section.newest, t - (span() / 30) * dt) // waits for a map that is still loading
    if (t <= section.newest) playing = false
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
  const track = $('#track'), at = (e: PointerEvent) => { const r = track.getBoundingClientRect(); return section.oldest - ((e.clientX - r.left) / r.width) * span() }
  let moved = false, from = 0
  track.addEventListener('pointerdown', (e) => { track.setPointerCapture(e.pointerId); moved = false; from = e.clientX })
  track.addEventListener('pointermove', (e) => { if (track.hasPointerCapture(e.pointerId) && (moved || Math.abs(e.clientX - from) > 3)) { moved = true; setTime(at(e)) } })
  track.addEventListener('pointerup', (e) => {
    if (moved) return
    const v = at(e), reach = (10 / track.clientWidth) * span()
    const hit = section.stops.reduce((best, s, i) => (Math.abs(s.t - v) < reach && (best < 0 || Math.abs(s.t - v) < Math.abs(section.stops[best].t - v)) ? i : best), -1)
    if (hit >= 0) flyTo(hit); else setTime(v)
  })
  track.addEventListener('keydown', (e) => {
    const small = unit() === 'yr' && span() > 1000 ? 10 : section.step, step: Record<string, number> = { ArrowLeft: small, ArrowRight: -small, ArrowUp: -small, ArrowDown: small, PageUp: -small * 10, PageDown: small * 10, Home: 1e6, End: -1e6 }
    if (step[e.key] === undefined) return
    e.preventDefault(); setTime(t + step[e.key])
  })
  $('#back').addEventListener('click', () => { const i = nextStop(-1); if (i >= 0) flyTo(i) })
  $('#next').addEventListener('click', () => { const i = nextStop(1); if (i >= 0) flyTo(i) })
  $('#play').addEventListener('click', () => { glide = null; untouched = false; if (!playing && t <= section.newest) { const [lat, lon, zoom] = section.wide ?? section.view; t = section.oldest; globe.view = { lat, lon, zoom }; anchor = null } playing = !playing; dirty = true })
  globe.onTap = (place, claim) => {
    const i = claim ? section.stops.findIndex((s) => s.claim === claim) : -1
    if (i >= 0) { flyTo(i); return }
    if (!place || !has('states')) return
    picked = states.pick(...place)?.name ?? ''; dirty = true
  }
  globe.onDrag = () => { if (glide) { t = glide.t1; glide = null } dirty = true }
  addEventListener('hashchange', () => { const id = location.hash.slice(1); if (Object.values(TOPICS).some((x) => x.sections.some((s) => s.id === id))) { $<HTMLDetailsElement>('#topics').open = false; openSection(id) } })
  addEventListener('click', (e) => { const menu = $<HTMLDetailsElement>('#topics'); if (!menu.contains(e.target as Node)) menu.open = false })
  addEventListener('keydown', (e) => { if (e.key === 'Escape') $<HTMLDetailsElement>('#topics').open = false })
  new ResizeObserver(() => { globe.resize(); fit(); drawTrack(); dirty = true }).observe($('#globe'))
}

async function start(): Promise<void> {
  let saved: string | null = null
  try { saved = localStorage.getItem('look') } catch { /* Saving is blocked. */ }
  wear(saved)
  const small = innerWidth < 900
  const today = relief(data(small ? 'today-small.webp' : 'today.webp'))
  landscapes = new Landscapes({ step: 5, last: 540, keep: small ? 7 : 12, onReady: () => { dirty = true }, load: (at) => (at === 0 ? today : relief(data(`land/${at}.webp`), small ? 2048 : undefined)) })
  const [m, table, pieces, turns, outline] = (await Promise.all(['geology', 'landscape', 'carriers', 'rotations-scotese2018', 'outline'].map((n) => get(`${n}.json`)))) as [Meta, Table, ...{ base64: string }[]]
  meta = m
  rotations.scotese2018 = new Rotations(parseRotations(unpack(turns)), table)
  states = new States(small || devicePixelRatio * innerWidth < 1500 ? 2048 : 4096, get, () => { dirty = true })
  globe = new Globe($('#globe'), $('#labels'), {
    pieces: parseMesh(unpack(pieces)), outline: unpack(outline), relief: rotations.scotese2018, landscapes, today: await today, states, routeInks: ROUTE_LOOKS,
    look: seaLook(),
    colors: { drowned: rgb('#f5a13b'), faint: rgb('#1d3b33'), strong: rgb('#c8230f') },
  })
  globe.avoid = [$('#brand'), $('#sections'), $('#open-options'), $('#card'), $('#time')]
  globe.resize()
  listen()
  openSection(location.hash.slice(1))
  requestAnimationFrame(frame)
  globe.setCoast(await ages(data(globe.maxTexture >= 8192 && !small ? 'coast-age.png' : 'coast-age-small.png')))
  dirty = true
}

start().catch((err: unknown) => {
  console.error(err)
  $('#intro').textContent = 'The globe could not start. It needs a browser with WebGL 2, and the map files must finish loading. Reload the page to try again.'
})
