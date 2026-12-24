import '@fontsource-variable/geologica/wght.css'
import './style.css'
import geology from './content/geology.json'
import topicsFile from './content/topics.json'
import { Globe, type Label, type Rgb, type View } from './globe.ts'
import { Rotations, parseMesh, parseRotations, unpack, type Meta, type ModelId } from './plates.ts'

type Unit = 'Ma' | 'ka'
interface Claim { title: string; when: string; text: string; confidence: string; reason: string; evidence: { source: string; quote: string }[] }
interface Section { id: string; intro: string; unit: string; oldest: number; start: number; view: number[]; highlight: string[]; stops: { claim: string; t: number; view: number[] }[] }

const $ = <T extends HTMLElement>(sel: string): T => document.querySelector<T>(sel)!
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = ''): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag)
  if (text) el.textContent = text
  if (cls) el.className = cls
  return el
}
const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb
const mix = (a: Rgb, b: Rgb, k: number): Rgb => a.map((v, i) => v + (b[i] - v) * k) as Rgb

const SEA = rgb('#176f80'), PLAIN = rgb('#a9c4b4')
const COLORS: Record<string, Rgb> = {
  other: rgb('#a9c4b4'), 'north-america': rgb('#d5cf5c'), 'south-america': rgb('#6cc070'), eurasia: rgb('#b9a2dd'), india: rgb('#f4583f'),
  africa: rgb('#f0b03f'), australia: rgb('#f3a3bb'), antarctica: rgb('#eef6f6'),
}
const MODELS: Record<ModelId, string> = { muller2022: 'Müller 2022', merdith2021: 'Merdith 2021' }
const DELHI = [501, 28.6, 77.2] as const, EUROPE = 301

const topic = topicsFile.topics[0]
const sections = geology.sections as Section[], claims = geology.claims as Record<string, Claim>
const sources = geology.sources as Record<string, { cite: string; url: string; kind: string }>
const calm = matchMedia('(prefers-reduced-motion: reduce)')
const data = (name: string) => `${import.meta.env.BASE_URL}data/${name}`

let section = sections[0], t = section.start, model: ModelId = 'muller2022', playing = false, dirty = true
let glide: { from: View; to: View; t0: number; t1: number; began: number } | null = null
let globe: Globe, meta: Meta
const rotations = {} as Record<ModelId, Rotations>

const unit = (): Unit => section.unit as Unit
const shown = () => (unit() === 'ka' ? Math.round(t * 2) / 2 : t)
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
  $('#sections').replaceChildren(...topic.sections.map((s) => {
    const a = make('a', 'tab' in s ? s.tab : s.title)
    a.href = `#${s.id}`
    if (s.id === section.id) a.setAttribute('aria-current', 'page')
    return a
  }))
  const nav = $('#sections'), here = nav.querySelector<HTMLElement>('[aria-current]')
  if (here) nav.scrollLeft = here.offsetLeft - 16
}

function drawColumn(): void {
  const col = $('#column'), pct = (v: number) => (v / section.oldest) * 100
  col.replaceChildren()
  let top = 0
  for (const [name, start, color] of geology.periods[unit()] as [string, number, string][]) {
    if (top >= section.oldest) break
    const end = Math.min(start, section.oldest), band = make('div', '', 'band')
    band.style.cssText = `top:${pct(top)}%;height:${pct(end - top)}%;background:${color}`
    const [r, g, b] = rgb(color)
    if (0.3 * r + 0.59 * g + 0.11 * b < 0.42) band.classList.add('dark')
    if ((pct(end - top) / 100) * col.clientHeight > 17) band.append(make('b', name))
    col.append(band)
    top = end
  }
  for (const s of section.stops) { const dot = make('i', '', 'tick'); dot.style.top = `${pct(s.t)}%`; col.append(dot) }
  col.append(make('div', '', 'hand'))
  col.setAttribute('aria-valuemin', '0')
  col.setAttribute('aria-valuemax', String(section.oldest))
}

function drawStops(): void {
  $('#stops').replaceChildren(...section.stops.map((s) => {
    const c = claims[s.claim], li = make('li'), go = make('button', '', 'go')
    go.type = 'button'
    go.append(make('strong', c.title), make('span', c.when))
    go.onclick = () => flyTo(s.t, s.view)
    const more = make('details', '', c.confidence.replace(' ', '-')), head = make('summary')
    head.append(make('i'), c.confidence[0].toUpperCase() + c.confidence.slice(1), make('u', 'Evidence'))
    more.append(head, make('p', c.reason))
    for (const e of c.evidence) {
      const src = sources[e.source], q = make('blockquote', `“${e.quote}”`), a = make('a', `${src.cite} (${src.kind})`)
      a.href = src.url; a.target = '_blank'; a.rel = 'noopener'
      q.append(make('br'), a)
      more.append(q)
    }
    li.append(go, make('p', c.text), more)
    return li
  }))
}

function drawAbout(): void {
  const ma = unit() === 'Ma', about = $('#about')
  const link = (text: string, href: string) => { const a = make('a', text); a.href = href; a.target = '_blank'; a.rel = 'noopener'; return a }
  const p = (...parts: (string | Node)[]) => { const el = make('p'); el.append(...parts); return el }
  about.replaceChildren(...(ma
    ? [p('The land shapes are today’s outlines, moved with the plates so you can recognise places. Real shorelines were different, and the paler edges are continental crust that is under water today.'),
       p('The two reconstructions come from related research and disagree most about where the continents sat on the globe. Positions between data points, every 5 million years, are filled in smoothly.'),
       p('Data: ', link('Müller and others 2022', 'https://zenodo.org/records/13636799'), ' and ', link('Merdith and others 2021', 'https://zenodo.org/records/13635864'), ', CC BY 4.0, simplified for this globe. Period dates and colours: ', link('Macrostrat', 'https://macrostrat.org'), ', CC BY 4.0.')]
    : [p('This map moves in 500-year steps, in cells a few kilometres wide. It does not show ice sheets, lakes or rivers. Dates marked as our own calculation find the last step at which two places were still joined by land.'),
       p('Data: ', link('De Groeve and others 2022', 'https://doi.org/10.21942/uva.17215094.v1'), ', CC BY 4.0, resampled for this globe. Period dates and colours: ', link('Macrostrat', 'https://macrostrat.org'), ', CC BY 4.0.')]),
    p('A personal project. Not reviewed by geologists.'))
}

function openSection(id: string): void {
  section = sections.find((s) => s.id === id) ?? sections[0]
  playing = false; glide = null; t = section.start
  globe.view = { lat: section.view[0], lon: section.view[1], zoom: section.view[2] }
  const tint = meta.groups.map((g) => (section.highlight.includes(g) ? COLORS[g] : PLAIN))
  globe.setLand(tint, tint.map((c) => mix(SEA, c, 0.36)))
  globe.setLabels((geology.labels[unit()] as Label[]).filter((l) => !l.group || section.highlight.includes(l.group) || section.id === 'india'))
  $('#intro').textContent = section.intro
  $('#models').hidden = unit() !== 'Ma'
  drawSections(); drawColumn(); drawStops(); drawAbout()
  $('#story').scrollTop = 0
  scrollTo(0, 0)
  dirty = true
}

function flyTo(time: number, view: number[]): void {
  playing = false
  const to = { lat: view[0], lon: view[1], zoom: view[2] }
  if (calm.matches) { t = time; globe.view = to; dirty = true; return }
  const from = { ...globe.view }
  from.lon = to.lon - (((to.lon - from.lon + 540) % 360) - 180)
  glide = { from, to, t0: t, t1: time, began: performance.now() }
}

function setTime(v: number): void { glide = null; playing = false; t = Math.max(0, Math.min(section.oldest, v)); dirty = true }

function readout(): void {
  const box = $('#readout')
  if (section.id !== 'india') { box.replaceChildren(); return }
  const lat = (m: ModelId) => { const v = Math.round(rotations[m].position(...DELHI, t)[0]); return v === 0 ? 'on the equator' : `${Math.abs(v)}° ${v < 0 ? 'south' : 'north'}` }
  const row = (value: string, label: string) => { const d = make('div'); d.append(make('dt', label), make('dd', value)); return d }
  const speed = Math.round(rotations[model].relativeSpeed(DELHI[0], EUROPE, DELHI[1], DELHI[2], t))
  box.replaceChildren(
    row(lat('muller2022'), 'Delhi’s latitude in Müller 2022'), row(lat('merdith2021'), 'Delhi’s latitude in Merdith 2021'),
    row(`${speed} cm a year`, 'India’s speed relative to Europe, our calculation'))
}

function paint(): void {
  const [big, small] = dateText(), v = shown(), col = $('#column')
  $('#when strong').textContent = big
  $('#when span').textContent = small ? `${small}\n${periodAt(v)}` : ''
  $('#play').textContent = playing ? 'Pause' : 'Play'
  col.querySelector<HTMLElement>('.hand')!.style.top = `${(t / section.oldest) * 100}%`
  const hand = (t / section.oldest) * col.clientHeight
  for (const name of col.querySelectorAll<HTMLElement>('.band b')) {
    const band = name.parentElement!, mid = band.offsetTop + band.offsetHeight / 2, side = hand > mid ? -1 : 1
    const near = Math.abs(hand - mid) < 14, shift = near ? hand - mid + side * 14 : 0
    name.style.marginTop = `${shift}px`
    name.hidden = near && Math.abs(shift) + 8 > band.offsetHeight / 2
  }
  col.setAttribute('aria-valuenow', String(v)); col.setAttribute('aria-valuetext', `${big} ${small}`.trim())
  const unsure = unit() === 'Ma' && t > 320, notice = $('#notice')
  notice.hidden = !unsure
  if (unsure) notice.textContent = 'Before 320 million years ago, positions are much less certain.'
  const near = section.oldest * 0.012
  const best = section.stops.reduce((a, s, i) => (Math.abs(s.t - t) < Math.abs(section.stops[a].t - t) ? i : a), 0)
  ;[...$('#stops').children].forEach((li, i) => li.classList.toggle('now', Math.abs(section.stops[i].t - t) <= near && (i === best || section.stops[i].t === section.stops[best].t)))
  readout()
  globe.draw(t, unit() === 'Ma' ? rotations[model] : null)
}

let last = 0
function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000)
  last = now
  if (glide) {
    const k = Math.min(1, (now - glide.began) / 1500), e = k * k * (3 - 2 * k), lerp = (a: number, b: number) => a + (b - a) * e
    t = lerp(glide.t0, glide.t1)
    globe.view = { lat: lerp(glide.from.lat, glide.to.lat), lon: lerp(glide.from.lon, glide.to.lon), zoom: lerp(glide.from.zoom, glide.to.zoom) }
    if (k === 1) glide = null
    dirty = true
  } else if (playing) {
    t = Math.max(0, t - (section.oldest / 22) * dt)
    if (t === 0) playing = false
    dirty = true
  }
  if (dirty) { dirty = false; paint() }
  requestAnimationFrame(frame)
}

function listen(): void {
  const col = $('#column'), at = (e: PointerEvent) => { const r = col.getBoundingClientRect(); setTime(((e.clientY - r.top) / r.height) * section.oldest) }
  col.addEventListener('pointerdown', (e) => { col.setPointerCapture(e.pointerId); at(e) })
  col.addEventListener('pointermove', (e) => { if (col.hasPointerCapture(e.pointerId)) at(e) })
  col.addEventListener('keydown', (e) => {
    const small = unit() === 'ka' ? 0.5 : 1, step: Record<string, number> = { ArrowUp: -small, ArrowDown: small, ArrowLeft: small, ArrowRight: -small, PageUp: -small * 10, PageDown: small * 10, Home: -1e4, End: 1e4 }
    if (step[e.key] === undefined) return
    e.preventDefault(); setTime(t + step[e.key])
  })
  $('#play').addEventListener('click', () => { glide = null; if (!playing && t === 0) t = section.oldest; playing = !playing; dirty = true })
  $('#models').addEventListener('change', (e) => { model = (e.target as HTMLInputElement).value as ModelId; dirty = true })
  globe.onDrag = () => { if (glide) { t = glide.t1; glide = null } dirty = true }
  addEventListener('hashchange', () => { if (sections.some((s) => `#${s.id}` === location.hash)) openSection(location.hash.slice(1)) })
  addEventListener('click', (e) => { const menu = $<HTMLDetailsElement>('#topics'); if (!menu.contains(e.target as Node)) menu.open = false })
  addEventListener('keydown', (e) => { if (e.key === 'Escape') $<HTMLDetailsElement>('#topics').open = false })
  new ResizeObserver(() => { globe.resize(); drawColumn(); dirty = true }).observe($('#globe'))
}

async function start(): Promise<void> {
  const get = async (name: string) => { const r = await fetch(data(name)); if (!r.ok) throw new Error(`${name}: ${r.status}`); return r }
  const [m, mesh, a, b] = await Promise.all([get('geology.json').then((r) => r.json() as Promise<Meta>), ...['plates.json', 'rotations-muller2022.json', 'rotations-merdith2021.json'].map((n) => get(n).then((r) => r.json()).then(unpack))] as const)
  meta = m
  rotations.muller2022 = new Rotations(parseRotations(a), m); rotations.merdith2021 = new Rotations(parseRotations(b), m)
  globe = new Globe($('#globe'), $('#labels'), parseMesh(mesh), m, { sea: SEA, line: rgb('#8fc6cc'), landNow: rgb('#cfdcae'), landLost: rgb('#f5a13b') })
  $('#models').append(...(Object.keys(MODELS) as ModelId[]).map((id) => {
    const label = make('label', MODELS[id]), input = make('input')
    input.type = 'radio'; input.name = 'model'; input.value = id; input.id = `model-${id}`; input.checked = id === model
    label.append(input)
    return label
  }))
  globe.avoid = [$('#when'), $('#play')]
  listen()
  openSection(location.hash.slice(1))
  requestAnimationFrame(frame)
  await globe.loadCoast(data(globe.maxTexture >= 8192 && innerWidth >= 900 ? 'coast-age.png' : 'coast-age-small.png'))
  dirty = true
}

drawHeader()
start().catch((err: unknown) => {
  console.error(err)
  const box = $('#intro')
  box.textContent = 'The globe could not start. It needs a browser with WebGL 2, and the map files must finish loading. Reload the page to try again.'
})
