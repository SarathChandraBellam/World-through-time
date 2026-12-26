import '@fontsource-variable/geologica/wght.css'
import './style.css'
import { placeOf, prepare, timeAt, yearBands, yearText, LAST_YEAR, type Layer, type Stop, type Topic, type Unit, type Words, type Evidence } from './content.ts'
import geology from './content/geology.json'
import topicsFile from './content/topics.json'
import { Globe, type Label, type Rgb, type View } from './globe.ts'
import { Landscapes, ages, picture, LAND_COLORS, SEA_COLORS } from './landscapes.ts'
import { drawnRoutes, join, mappedRoutes, parseFinds, parseLanguages, type Dots, type Ink, type Languages } from './overlays.ts'
import type { TileList } from './photo.ts'
import { Rotations, angle, parseMesh, parseRotations, toVec, unpack, type Meta, type ModelId, type Table } from './plates.ts'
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
/** Colours of the globe itself. They are the same in every colour set, because the ground is a photo. */
const SEA = rgb('#0c1f48'), PLAIN = rgb('#8fa387')
/** The colour sets of style.css. The first one is what a new visitor sees. */
const LOOKS = [['paper', 'Paper'], ['white', 'White'], ['cream', 'Cream'], ['blue', 'Blue'], ['teal', 'Teal'], ['black', 'Black']]
const MODELS: { id: ModelId; name: string; note: string }[] = [
  { id: 'scotese2018', name: 'Landscapes', note: 'Mountains, lowlands and seas, by Scotese and Wright' },
  { id: 'muller2022', name: 'Plain outlines, version 1', note: 'Today’s land shapes, moved by Müller and others' },
  { id: 'merdith2021', name: 'Plain outlines, version 2', note: 'Today’s land shapes, moved by Merdith and others' },
]
const DELHI = [501, 28.6, 77.2] as const, EUROPE = 301

/** Line colours and widths, in the order of ROUTE_INKS. */
const ROUTE_LOOKS: Ink[] = [[...rgb('#e02a1c'), 3.4], [...rgb('#0a78d8'), 3.4], [...rgb('#a3239b'), 3.4], [...rgb('#c2410c'), 2.4], [...rgb('#0a78d8'), 2.4], [...rgb('#b3140c'), 1.6], [...rgb('#b3140c'), 1.1], [...rgb('#b3140c'), 1]]
const FIND: Ink[] = [[...rgb('#d61f78'), 0.95]]
const FAMILY_COLORS = ['#e2574c', '#f0a23a', '#3f7fd0', '#f7d154', '#4fb36b', '#b06fd0', '#38b6b0', '#f08bb8', '#c9c9c9', '#8f8f8f', '#a66a3c', '#7f9b2f', '#ff7f50', '#2e8b8b']
/** The same families in words, in the order of the data. */
const FAMILY_NAMES = ['Austronesian', 'Atlantic-Congo, without Bantu', 'Indo-European', 'Bantu', 'Sino-Tibetan', 'Afro-Asiatic', 'Trans-New Guinea', 'Pama-Nyungan (Australia)', 'Sign languages, of many families', 'Languages with no known relatives', 'Otomanguean (Mexico)', 'Austroasiatic', 'Tai-Kadai', 'Dravidian']

/** Geology comes with the page. The other topics load when someone opens them, so the first visit downloads less. */
const TOPICS: Record<string, Topic> = { geology: prepare(geology) }
const LATER: Record<string, () => Promise<{ default: unknown }>> = { people: () => import('./content/people.json'), politics: () => import('./content/politics.json'), culture: () => import('./content/culture.json') }
const built = (x: (typeof topicsFile.topics)[number]) => x.sections.filter((s) => s.status === 'built')
const topicOf = (id: string) => topicsFile.topics.find((x) => built(x).some((s) => s.id === id)) ?? topicsFile.topics[0]
async function loadTopic(id: string): Promise<void> { if (!TOPICS[id] && LATER[id]) TOPICS[id] = prepare((await LATER[id]()).default) }
const calm = matchMedia('(prefers-reduced-motion: reduce)'), phone = matchMedia('(max-width: 760px)'), brief = matchMedia('(max-width: 760px), (max-height: 520px)')
const data = (name: string) => `${import.meta.env.BASE_URL}data/${name}`

let topic = topicsFile.topics[0], content = TOPICS.geology, section = content.sections[0], t = section.start, model: ModelId = 'scotese2018', playing = false, dirty = true, chosen = -1, untouched = true
/** The place the view rides with as time moves, and the last time it was moved for. */
let anchor: { place: number[]; on: number[]; t: number } | null = null
/** A move to a view and a date. `k` runs from 0 to 1. `via` is a date to stop at on the way, for a before-and-after. With `loose`, someone has taken hold of the globe, so only the date moves. */
let glide: { from: View; to: View; t0: number; t1: number; via?: number; k: number; ms: number; zoomed: boolean; loose: boolean } | null = null
/** The zoom that the + and - and Fit buttons are easing towards. */
let zoomGoal: number | null = null
/** While playing: the moment to move on to the next event. */
let leave = 0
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
  const step = section.step * (section.squeeze !== undefined && t < 10 ? 0.2 : 1), round = (v: number) => Math.round(v / step) * step
  return unit() === 'yr' ? Math.max(section.newest, Math.min(section.oldest, LAST_YEAR - round(LAST_YEAR - t))) : round(t)
}
const year = () => LAST_YEAR - Math.round(shown())
const across = (v: number) => placeOf(section, v) * 100
function dateText(v = shown()): [string, string] {
  if (unit() === 'yr') { const [n, era] = yearText(LAST_YEAR - Math.round(v)).split(' '); return [n, era] }
  if (v < (unit() === 'ka' ? section.step : 0.5)) return ['Today', '']
  return unit() === 'ka' ? [Math.round(v * 1000).toLocaleString('en'), 'years ago'] : [String(Math.round(v)), 'million years ago']
}
const periods = () => (unit() === 'yr' ? yearBands(section) : content.periods[unit()])
const periodAt = (v: number) => (unit() === 'yr' ? '' : periods().find(([, start]) => v <= start)?.[0] ?? '')

function drawHeader(): void {
  $('#topics summary').textContent = topic.title
  $('#topics ol').replaceChildren(...topicsFile.topics.map((x) => {
    const li = make('li', '', x === topic ? 'here' : ''), first = built(x)[0], row = first ? make('a', x.title) : make('div', x.title)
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
  for (const [name, start, color] of section.bands ?? periods()) {
    if (from >= section.oldest) break
    if (start <= from) continue
    const end = Math.min(start, section.oldest), band = make('div', '', 'band'), share = (across(from) - across(end)) / 100
    band.style.cssText = `left:${across(end)}%;width:${share * 100}%;background:color-mix(in srgb, ${color} 42%, var(--page))`
    if (share * width > name.length * 7.4 + 8) band.append(make('b', name))
    track.append(band)
    from = end
  }
  for (const s of section.stops) { const dot = make('i', '', 'tick'); dot.style.left = `${across(s.t)}%`; track.append(dot) }
  track.append(make('div', '', 'hand'))
  track.setAttribute('aria-valuemin', String(section.newest))
  track.setAttribute('aria-valuemax', String(section.oldest))
  const [first, middle, last] = $('#ends').children
  middle.textContent = section.squeeze === undefined ? '' : 'Older times are squeezed'
  first.textContent = dateText(section.oldest).join(' '); last.textContent = dateText(section.newest).join(' ').trim()
}

/** Every event of the section as a list beside the globe. The chosen one opens with its story and source. */
function drawList(): void {
  $('#events').replaceChildren(...section.stops.map((s, i) => {
    const li = make('li'), b = make('button', '', 'item'), c = content.claims[s.claim]
    b.type = 'button'
    b.append(make('small', s.undated ? 'No date' : dateText(s.t).join(' ').trim()), make('span', c.title))
    b.onclick = () => { if (chosen === i) return; goTo(i) }
    li.append(b)
    return li
  }))
}

function drawEvent(): void {
  const box = $('#event'), stop = section.stops[chosen]
  const items = $('#events').children
  for (let i = 0; i < items.length; i++) items[i].classList.toggle('on', i === chosen)
  const here = items[chosen] as HTMLElement | undefined
  if (here && box.parentElement !== here) here.append(box)
  else if (!here && box.parentElement !== $('#card')) $('#steps').before(box)
  if (here) requestAnimationFrame(() => here.scrollIntoView({ block: 'nearest', behavior: calm.matches ? 'auto' : 'smooth' }))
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
  more.ontoggle = () => { name(); if (more.open && playing && more.dataset.auto !== '1') halt(); delete more.dataset.auto }
  if (!brief.matches) { more.dataset.auto = '1'; more.open = true }
  more.append(head, make('p', c.text, 'phone-text'), make('p', c.reason))
  for (const e of c.evidence) {
    const src = content.sources[e.source], q = make('blockquote', `“${e.quote}”`)
    q.append(make('br'), link(`${src.cite} (${src.kind})`, src.url))
    more.append(q)
  }
  name()
  const debate = c.views?.length ? make('div', '', 'views') : null
  debate?.append(make('h3', 'Where experts disagree'), ...c.views!.map((v) => para(make('b', `${v.name}: `), `${v.text} `, link(content.sources[v.source].cite, content.sources[v.source].url))))
  if (debate) more.querySelector('.phone-text')!.after(debate.cloneNode(true))
  const close = stop.view[2] < 0.7 ? make('button', 'Zoom in here', 'closer') : null
  if (close) { close.type = 'button'; close.onclick = () => { halt(); const i = section.stops.indexOf(stop); chosen = i; travel(viewOf(stop.view, stop.on, stop.t), stop.t, 1400, undefined, true) } }
  box.replaceChildren(make('h2', c.title), ...(c.when === 'Today' || c.when === `About ${stop.t} million years ago` || c.when === dateText(stop.t).join(' ') ? [] : [make('p', c.when, 'date')]), ...(stop.before === undefined ? [] : [compare(stop)]), make('p', c.text, 'text'), ...(debate ? [debate] : []), more, ...(close ? [close] : []))
}

/** Two buttons that move the map between the date before a change and the date after it. */
function compare(stop: Stop): HTMLElement {
  const box = make('div', '', 'compare')
  for (const [word, at] of [['Before', stop.before!], ['After', stop.t]] as const) {
    const b = make('button', `${word}, ${dateText(at).join(' ')}`)
    b.type = 'button'; b.dataset.at = String(at)
    b.onclick = () => { halt(); travel({ ...globe.view }, at) }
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
  const bar = make('i')
  bar.style.background = `linear-gradient(90deg, ${[...SEA_COLORS, ...LAND_COLORS].map(([h, c]) => `${c} ${(h < 0 ? 40 - 40 * Math.sqrt(-h / 7000) : 40 + 60 * Math.sqrt(h / 7000)).toFixed(1)}%`).join(', ')})`
  key.append(bar, ...['Deep sea', 'Shallow', 'Lowland', 'High', 'Highest'].map((x) => make('span', x)))
  kids.push(make('h3', 'What the colours mean'), key)
  const macrostrat = ['Period dates and colours: ', link('Macrostrat', 'https://macrostrat.org'), ', CC BY 4.0. '] as const
  const photo = ['Satellite picture: ', link('Blue Marble Next Generation', 'https://science.nasa.gov/earth/earth-observatory/collections/blue-marble/'), ', NASA Earth Observatory, July 2004. Coasts: ', link('Natural Earth', 'https://www.naturalearthdata.com'), '.'] as const
  kids.push(...(ma
    ? [para('On old maps, colour shows height, not plants, deserts or ice. White is very high ground. The last 2.5 million years fade into a satellite picture of today.'),
       make('h3', 'How sure is this?'),
       para('Old heights and shorelines are one team’s estimate, made from rocks and today’s relief. There is one map for every 5 million years, and the steps between are filled in smoothly. Small details can be wrong.'),
       para('Old maps show Antarctica’s rock without its ice, and parts of that rock lie below sea level.'),
       para('The thin white lines are today’s coasts, so you can recognise places. The three teams’ maps come from related work. They disagree most about where the continents sat on the globe. India’s speed is measured against Europe.'),
       make('h3', 'Where the names come from'), nameSources(),
       make('h3', 'Data'),
       para('Landscapes: ', link('Scotese and Wright 2018', 'https://doi.org/10.5281/zenodo.5460860'), ', CC BY 4.0, coloured and shaded for this globe, moved with ', link('Scotese’s plate model', 'https://zenodo.org/records/10596610'), ', CC BY 4.0.'),
       para('Outlines: ', link('Müller and others 2022', 'https://zenodo.org/records/13636799'), ' and ', link('Merdith and others 2021', 'https://zenodo.org/records/13635864'), ', CC BY 4.0, simplified for this globe.'),
       para(...macrostrat, ...photo)]
    : [para('Orange land is under water today. The rest of the ground is a satellite picture from July 2004, with today’s fields, cities and deserts. The large ice sheets of the ice age are not drawn.'),
       make('h3', 'How sure is this?'),
       para('This map moves in 500-year steps, in cells a few kilometres wide. Dates marked as our own calculation find the last step at which two places were still joined by land.'),
       make('h3', 'Data'),
       para('Coastlines: ', link('De Groeve and others 2022', 'https://doi.org/10.21942/uva.17215094.v1'), ', CC BY 4.0, resampled for this globe. ', ...macrostrat, ...photo)]),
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
      wear(id); globe.glow = rgb(css('glow')); dirty = true
      try { localStorage.setItem('look', id) } catch { /* Some browsers block saving. The choice then lasts until the page closes. */ }
    }
    sample.dataset.look = id
    label.append(input, sample, name); set.append(label)
  }
  return set
}
const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim()
function wear(id: string | null): void {
  document.documentElement.dataset.look = LOOKS.some(([x]) => x === id) ? id! : LOOKS[0][0]
  $<HTMLMetaElement>('meta[name=theme-color]').content = css('page')
}
/** Colours of the plain outline maps. The shelf around the land is a mix of land and sea. */
function paintLand(): void {
  const tint = meta.groups.map((g) => (section.highlight.includes(g) ? COLORS[g] : PLAIN))
  globe.setLand(tint, tint.map((c) => mix(SEA, c, 0.36)))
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
  for (const l of TOPICS.geology.labels.Ma as (Label & { evidence?: Evidence })[]) {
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

/** Opens a section, loading its topic first if needed. */
async function go(id: string): Promise<void> {
  const wanted = topicOf(id)
  if (!TOPICS[wanted.id]) { document.body.classList.add('busy'); try { await loadTopic(wanted.id) } finally { document.body.classList.remove('busy') } }
  if (location.hash.slice(1) === id || !id) openSection(id)
}

function openSection(id: string): void {
  topic = topicOf(id); content = TOPICS[topic.id]
  section = content.sections.find((s) => s.id === id) ?? content.sections[0]
  halt(); t = section.start; untouched = true; picked = ''; chosen = section.stops.findIndex((s) => s.t === t)
  globe.view = { ...viewOf(section.view, section.on, t), zoom: 1 }; zoomGoal = null; rideWith(section.view, section.on, t)
  paintLand()
  globe.mark(section.mark ? globe.relief.row(section.mark) : -1)
  globe.mute = topic.id === 'geology' ? 0 : has('states') ? 0.8 : 0.25
  globe.setLabels([...section.sites.map((s): Label => ({ text: s.name, kind: 'site', at: s.at, from: s.t + section.step / 2, to: s.to, claim: s.claim })), ...((content.labels[section.id] ?? content.labels[unit()] ?? []) as Label[])])
  $('#intro').textContent = section.intro
  $('#event').dataset.claim = ''
  if (section.id === 'india') void Promise.all([rotation('muller2022'), rotation('merdith2021')]).then(() => { dirty = true })
  document.body.dataset.topic = topic.id
  drawHeader(); drawSections(); drawTrack(); drawList(); drawEvent(); drawOptions(); fit()
  void addLayers()
  if (topic.id === 'geology') landscapes.want(t, 1)
  if (unit() !== 'Ma') needCoast()
  dirty = true
}

/** Fetches what this section draws on the globe, and puts it there. */
let finds: Dots | null = null
async function addLayers(): Promise<void> {
  const mine = section, drawn = drawnRoutes(section.routes, section.sites), now = () => section === mine
  globe.setDots(null, [], 0); globe.setRoutes(drawn.segments, drawn.arrows)
  if (has('states')) await states.open()
  if (has('finds')) { finds ??= parseFinds(await get('sites.json')); if (now()) globe.setDots(finds, FIND, 7.5) }
  if (has('languages')) { languages ??= parseLanguages(await get('languages.json')); if (now()) { globe.setDots(languages.dots, familyInks(), 6.5) } }
  if (has('roman-roads') || has('silk-roads')) {
    const file = await get('routes.json'), back = (y: number) => LAST_YEAR - y
    if (now()) globe.setRoutes(join(mappedRoutes(file, [
      ...(has('silk-roads') ? [{ name: 'silk-sea', t: back(-130), to: back(1500) }, { name: 'silk-land', t: back(-130), to: back(1500) }] : []),
      ...(has('roman-roads') ? [{ name: 'roman-unsure', t: back(100), to: back(400) }, { name: 'roman-sure', t: back(100), to: back(400) }] : [])]), drawn.segments), drawn.arrows)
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

/** Stop moving, and stop playing. */
function halt(): void { glide = null; playing = false; resting(0); dirty = true }

/** Glide to a view and a date. The size of the globe stays as the person set it, unless they asked to zoom (`zoomed`). */
function travel(to: View, time: number, ms = 1600, via?: number, zoomed = false): void {
  if (!zoomed) to = { ...to, zoom: globe.view.zoom }
  if (calm.matches && !playing) { t = time; globe.view = to } else {
    const from = { ...globe.view }
    from.lon = to.lon - (((to.lon - from.lon + 540) % 360) - 180)
    glide = { from, to, t0: t, t1: time, via, k: 0, ms, zoomed, loose: false }
  }
  dirty = true
}

function flyTo(i: number, ms?: number, via?: number): void {
  const stop = section.stops[i], to = viewOf(stop.view, stop.on, stop.t)
  chosen = i; untouched = false
  rideWith(stop.view, stop.on, stop.t)
  if (unit() === 'Ma') landscapes.want(stop.t)
  globe.redraw(stop.claim)
  travel(to, stop.t, ms, via)
  drawEvent()
}
/** Go to an event because someone asked for it. */
function goTo(i: number): void { halt(); flyTo(i) }

/** Playing is a journey: move to the next event, wait long enough to read about it, and move on. */
function play(): void {
  if (playing) { halt(); return }
  glide = null; untouched = false; playing = true; leave = 0; dirty = true
  if (t > section.newest && nextStop(1) >= 0) return
  const [lat, lon, zoom] = section.wide ?? section.view
  t = section.oldest; globe.view = { lat, lon, zoom: Math.max(zoom, globe.view.zoom) }; anchor = null; chosen = -1
  const first = section.stops.findIndex((s) => s.t === t)
  if (first >= 0) flyTo(first); else drawEvent()
}
function onward(): void {
  resting(0)
  const i = nextStop(1), stop = section.stops[i], moves = section.layers.includes('states') || unit() === 'Ma' || unit() === 'ka'
  const pace = (to: number) => Math.abs(placeOf(section, to) - placeOf(section, t)) * (unit() === 'Ma' ? 34000 : moves ? 16000 : 8000) // moving continents need time to be seen
  if (stop) {
    const far = apart(globe.view, viewOf(stop.view, stop.on, stop.t))
    flyTo(i, Math.max(1700 + far * 16 + (stop.before === undefined ? 0 : 1500), Math.min(11000, pace(stop.t))), stop.before)
  } else if (t > section.newest) { chosen = -1; drawEvent(); travel({ ...globe.view }, section.newest, Math.max(1200, Math.min(9000, pace(section.newest)))) } else halt()
}
/** Shows on the card how long the journey waits here. 0 takes the line away. */
function resting(ms: number): void {
  const line = $('#rest')
  line.hidden = !ms; line.style.animation = 'none'
  if (ms) { void line.offsetWidth; line.style.animation = `rest ${ms}ms linear` }
}
/** The wait at an event, from the length of the text on the card. Small screens show only the title until someone asks for more. */
/** On the geology page the story is hidden for now, so Play only pauses briefly at each event. */
const storyShown = () => getComputedStyle($('#card')).display !== 'none'
const reading = () => { if (!storyShown()) return section.stops[chosen] ? 1600 : 0; const c = section.stops[chosen] && content.claims[section.stops[chosen].claim]; return c && brief.matches ? 5500 : c ? Math.max(4200, Math.min(11000, 1800 + (c.title.length + c.text.length + (c.views ?? []).reduce((n, v) => n + v.text.length, 0)) * 34)) : 0 }

function setTime(v: number): void {
  halt(); untouched = false
  t = Math.max(section.newest, Math.min(section.oldest, v))
  dirty = true
}

/** Angle between two points of view, in degrees. */
function apart(a: View, b: View): number {
  return (angle(toVec(a.lat, a.lon), toVec(b.lat, b.lon)) * 180) / Math.PI
}

/** The event at this moment, if one is close and in view. Keeps the chosen one when two share a date. */
function settle(): void {
  if (glide) return
  const near = 0.012, here = placeOf(section, t), off = (i: number) => Math.abs(placeOf(section, section.stops[i].t) - here)
  const { t: end, before } = section.stops[chosen] ?? { t: 0 } as Stop, comparing = before !== undefined && t <= before + span() * near && t >= end - span() * near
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
  document.documentElement.style.setProperty('--head', `${Math.round($('header').getBoundingClientRect().bottom + (phone.matches ? 6 : 16))}px`)
  const time = $('#time').getBoundingClientRect(), card = $('#card').getBoundingClientRect()
  if (phone.matches && !storyShown()) { globe.frame = { left: 8, right: 8, top: $('#when').getBoundingClientRect().bottom + 6, bottom: innerHeight - time.top + 6, grow: 0.94 }; return }
  // The whole globe, with its haze, always fits in the space beside the story and above the timeline. It never depends on how long the text is.
  globe.frame = phone.matches
    ? { left: 8, right: 8, top: $('header').getBoundingClientRect().bottom + 4, bottom: innerHeight - time.top + 4, grow: 0.92 }
    : { left: card.right + 16, right: 16, top: 20, bottom: innerHeight - time.top + 12, grow: 0.92 }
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
  globe.aim = glide?.to ?? null
  const wait = unit() !== 'Ma' ? globe.draw({ map: 'coast', t, ice: unit() === 'ka' && v <= 26 ? v : 0, year: has('states') ? year() : undefined })
    : model === 'scotese2018' ? (landscapes.want(glide && !playing ? glide.t1 : t, playing ? 5 : 1), globe.draw({ map: 'relief', t }))
    : globe.draw({ map: 'plain', t, rotations: rotations[model]! })
  redrawAt = performance.now() + wait
}

/** True when the map for this moment is here. A journey waits for it. */
const mapReady = () => (unit() === 'Ma' ? model !== 'scotese2018' || landscapes.sharp(t) : !has('states') || states.ready(year()))
const ease = (k: number) => k * k * (3 - 2 * k)
function move(dt: number): void {
  const g = glide!, lerp = (a: number, b: number, k: number) => a + (b - a) * k
  if (!playing || mapReady()) g.k = Math.min(1, g.k + (calm.matches ? 1 : dt / g.ms))
  const e = ease(g.k)
  if (g.via === undefined) t = timeAt(section, lerp(placeOf(section, g.t0), placeOf(section, g.t1), e))
  else t = g.k < 0.5 ? lerp(g.t0, g.via, ease(g.k * 2)) : lerp(g.via, g.t1, ease(Math.max(0, (g.k - 0.7) / 0.3)))
  if (!g.loose) globe.view = { lat: lerp(g.from.lat, g.to.lat, e), lon: ((lerp(g.from.lon, g.to.lon, e) + 540) % 360) - 180, zoom: g.zoomed ? lerp(g.from.zoom, g.to.zoom, e) : globe.view.zoom }
  if (g.k < 1) return
  t = g.t1; if (!g.loose) globe.view = { ...g.to, zoom: g.zoomed ? g.to.zoom : globe.view.zoom }
  glide = null
  if (section.stops[chosen]) globe.redraw(section.stops[chosen].claim)
  if (playing) { const ms = reading(); leave = performance.now() + ms; resting(ms) }
}

let last = 0, redrawAt = Infinity, slow = 0, moved = 0
function frame(now: number): void {
  const dt = Math.min(250, now - last)
  last = now
  if (glide) { slow = slow * 0.85 + dt * 0.15; moved = now } // the usual time between two pictures while moving
  const light = slow > 45 && now - moved < 400
  if (globe.light !== light) { globe.light = light; dirty = true }
  if (zoomGoal !== null) {
    const z = globe.view.zoom, next = calm.matches ? zoomGoal : z + (zoomGoal - z) * Math.min(1, dt / 110)
    globe.view.zoom = Math.abs(next - zoomGoal) < 0.002 ? zoomGoal : next
    if (globe.view.zoom === zoomGoal) zoomGoal = null
    dirty = true
  }
  if (glide) { move(dt); dirty = true } else if (playing && now >= leave) onward()
  if (now >= redrawAt) dirty = true
  if (dirty) { dirty = false; paint() }
  requestAnimationFrame(frame)
}

/** A map file. The first few were already asked for by index.html, so they arrive sooner. */
function fetchData(name: string): Promise<Response> {
  const early = (window as { early?: Record<string, Promise<Response>> }).early, started = early?.[name]
  if (!started) return fetch(data(name))
  delete early![name]
  return started.then((r) => (r.ok ? r : fetch(data(name))), () => fetch(data(name)))
}
const get = async (name: string) => { const r = await fetchData(name); if (!r.ok) throw new Error(`${name}: ${r.status}`); return r.json() }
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
  const track = $('#track'), at = (e: PointerEvent) => { const r = track.getBoundingClientRect(); return timeAt(section, Math.max(0, Math.min(1, (e.clientX - r.left) / r.width))) }
  let moved = false, from = 0
  track.addEventListener('pointerdown', (e) => { track.setPointerCapture(e.pointerId); moved = false; from = e.clientX })
  track.addEventListener('pointermove', (e) => { if (track.hasPointerCapture(e.pointerId) && (moved || Math.abs(e.clientX - from) > 3)) { moved = true; setTime(at(e)) } })
  track.addEventListener('pointerup', (e) => {
    if (moved) return
    const v = at(e), off = section.stops.map((s) => Math.abs(across(s.t) - across(v)) * 0.01 * track.clientWidth), hit = off.indexOf(Math.min(...off))
    if (off[hit] < 10) goTo(hit); else setTime(v)
  })
  track.addEventListener('keydown', (e) => {
    const small = unit() === 'yr' && span() > 1000 ? 10 : section.step, step: Record<string, number> = { ArrowLeft: small, ArrowRight: -small, ArrowUp: -small, ArrowDown: small, PageUp: -small * 10, PageDown: small * 10, Home: 1e6, End: -1e6 }
    if (step[e.key] === undefined) return
    e.preventDefault(); setTime(t + step[e.key])
  })
  $('#back').addEventListener('click', () => { const i = nextStop(-1); if (i >= 0) goTo(i) })
  $('#next').addEventListener('click', () => { const i = nextStop(1); if (i >= 0) goTo(i) })
  $('#play').addEventListener('click', play)
  globe.onTap = (place, claim) => {
    const i = claim ? section.stops.findIndex((s) => s.claim === claim) : -1
    if (i >= 0) { goTo(i); return }
    if (!place || !has('states')) return
    picked = states.pick(...place)?.name ?? ''; dirty = true
  }
  const zoomTo = (z: number) => { zoomGoal = Math.max(0.12, Math.min(1, z)); if (glide) glide.zoomed = false; dirty = true }
  $('#zoom-in').addEventListener('click', () => zoomTo((zoomGoal ?? globe.view.zoom) * 0.7))
  $('#zoom-out').addEventListener('click', () => zoomTo((zoomGoal ?? globe.view.zoom) / 0.7))
  $('#zoom-fit').addEventListener('click', () => zoomTo(1))
  globe.onDrag = () => { // someone who takes hold of the globe keeps it until the next event
    zoomGoal = null
    if (playing) { if (glide) glide.loose = true; else if (leave < performance.now() + 4000) { leave = performance.now() + 5000; resting(5000) } } else if (glide) { t = glide.t1; glide = null }
    dirty = true
  }
  addEventListener('hashchange', () => { const id = location.hash.slice(1); if (topicsFile.topics.some((x) => built(x).some((s) => s.id === id))) { $<HTMLDetailsElement>('#topics').open = false; void go(id) } })
  addEventListener('click', (e) => { const menu = $<HTMLDetailsElement>('#topics'); if (!menu.contains(e.target as Node)) menu.open = false })
  addEventListener('keydown', (e) => { if (e.key === 'Escape') $<HTMLDetailsElement>('#topics').open = false })
  new ResizeObserver(() => { globe.resize(); fit(); drawTrack(); dirty = true }).observe($('#globe'))
}

/** The loading screen: how much of the first download is done, and taking it away once the globe is drawn. */
const loading = { want: 9, done: 0, gone: false }
function loaded(): void { loading.done++; $('#loading').style.setProperty('--done', String(Math.min(0.95, 0.06 + (0.9 * loading.done) / loading.want))) }
function unveil(): void {
  if (loading.gone) return
  loading.gone = true
  const screen = $('#loading')
  screen.classList.add('gone'); setTimeout(() => screen.remove(), 600)
}
const counted = <T>(p: Promise<T>) => p.then((v) => { loaded(); return v })

/** The ice-age coastline map is only needed away from deep time, so it loads when such a section opens. */
let coast: Promise<void> | null = null
function needCoast(): void {
  coast ??= ages(data(globe.maxTexture >= 8192 && innerWidth >= 900 ? 'coast-age.png' : 'coast-age-small.png')).then((tex) => { globe.setCoast(tex); dirty = true })
}

async function start(): Promise<void> {
  let saved: string | null = null
  try { saved = localStorage.getItem('look') } catch { /* Saving is blocked. */ }
  wear(saved)
  const small = innerWidth < 900
  // Everyone starts with the lighter photo (0.5 MB). Large screens get the sharper one (1.5 MB) once the globe is showing.
  const base = counted(picture(fetchData('photo/base-small.webp'))), redraw = () => { dirty = true }
  landscapes = new Landscapes({ step: 5, last: 540, keep: small ? 7 : 12, onReady: redraw, load: (at) => picture(data(`land/${at}.webp`), true) })
  const tiles = counted(get('photo/tiles.json'))
  const [m, table, pieces, turns, outline] = (await Promise.all(['geology', 'landscape', 'carriers', 'rotations-scotese2018', 'outline'].map((n) => counted(get(`${n}.json`))))) as [Meta, Table, ...{ base64: string }[]]
  meta = m
  rotations.scotese2018 = new Rotations(parseRotations(unpack(turns)), table)
  states = new States(small || devicePixelRatio * innerWidth < 1500 ? 2048 : 4096, get, redraw)
  globe = new Globe($('#globe'), $('#labels'), {
    pieces: parseMesh(unpack(pieces)), outline: unpack(outline), relief: rotations.scotese2018, landscapes, base: await base, tiles: (await tiles) as TileList, tileFolder: data('photo/'), slots: small ? [4, 3] : [6, 4], states, routeInks: ROUTE_LOOKS, onReady: redraw,
    colors: { sea: SEA, grid: rgb('#c4dcf5'), drowned: rgb('#dba557'), faint: rgb('#ffffff'), strong: rgb('#ff4a35'), glow: rgb(css('glow')) },
  })
  globe.still = calm.matches; calm.addEventListener('change', () => { globe.still = calm.matches })
  globe.avoid = [$('header'), $('#card'), $('#when'), $('#time'), $('#zoom')]
  globe.resize()
  listen()
  await go(location.hash.slice(1))
  loaded()
  requestAnimationFrame(frame)
  // Wait for the first landscape too, so the first thing people see is the right map, but never more than 4 seconds.
  const since = performance.now()
  await new Promise<void>((done) => { const check = () => (mapReady() || performance.now() - since > 4000 ? done() : setTimeout(check, 100)); check() })
  loaded(); unveil()
  if (!small && globe.maxTexture >= 8192) {
    const sharp = await picture(data('photo/base.webp')).catch(() => null)
    if (sharp) { globe.setBase(sharp); dirty = true }
  }
}

start().catch((err: unknown) => {
  console.error(err)
  unveil()
  $('#intro').textContent = 'The globe could not start. It needs a browser with WebGL 2, and the map files must finish loading. Reload the page to try again.'
})
