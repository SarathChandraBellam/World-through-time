import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Rotations, parseMesh, parseRotations, toVec, unpack, type Meta, type ModelId, type Table } from '../src/plates.ts'

const file = (name: string) => unpack(JSON.parse(readFileSync(new URL(`../public/data/${name}.json`, import.meta.url), 'utf8')))
const meta: Meta = JSON.parse(readFileSync(new URL('../public/data/geology.json', import.meta.url), 'utf8'))
const relief: Table = JSON.parse(readFileSync(new URL('../public/data/landscape.json', import.meta.url), 'utf8'))
const load = (m: ModelId) => new Rotations(parseRotations(file(`rotations-${m}`)), m === 'scotese2018' ? relief : meta)
const places = [[501, 28.6, 77.2], [801, -35.3, 149.1], [201, -10, -55]] as const

// Positions from the GPlates web service (gws.gplates.org), fetched 24 and 25 December 2026: [lon, lat] of Delhi, Canberra and central Brazil.
const expected: Record<ModelId, Record<number, number[][]>> = {
  scotese2018: { // called PALEOMAP there
    50: [[69.7357, 3.3143], [152.9414, -56.591], [-44.413, -12.5733]], 100: [[53.6, -34.0337], [140.7188, -65.7607], [-29.0862, -17.5759]],
    200: [[42.6233, -21.0507], [74.8923, -59.9565], [-21.3517, -12.7403]], 300: [[60.2024, -61.2022], [168.9384, -62.5161], [-31.731, -34.3932]], 500: [[168.1974, -13.0271], [-158.1652, 17.4743], [-141.3824, -63.1347]],
  },
  muller2022: {
    50: [[65.1088, 7.8162], [147.2343, -58.8032], [-45.8889, -11.823]], 100: [[47.649, -32.142], [151.3573, -62.0324], [-35.6289, -16.1029]],
    150: [[43.9246, -41.8937], [128.4598, -71.2105], [-31.5274, -18.6061]], 200: [[42.49, -41.0081], [125.0307, -75.9651], [-30.4397, -17.5882]], 300: [[52.9445, -42.3379], [135.3851, -67.8064], [-27.2022, -26.052]],
  },
  merdith2021: {
    50: [[72.6669, 3.3052], [162.7536, -51.438], [-39.4067, -17.3112]], 100: [[60.1622, -30.5249], [165.5521, -66.6605], [-20.2172, -11.5555]],
    150: [[56.6842, -41.4305], [143.5044, -77.4838], [-13.5294, -12.4277]], 200: [[59.4394, -22.6519], [102.9074, -61.1748], [-11.2297, -17.9757]], 300: [[65.0416, -53.6846], [164.8471, -61.541], [-27.8593, -32.6461]],
  },
}

const apart = (a: number[], b: number[]) => { const p = toVec(a[0], a[1]), q = toVec(b[0], b[1]); return (Math.acos(Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2])) * 180) / Math.PI }

for (const m of ['scotese2018', 'muller2022', 'merdith2021'] as const) {
  test(`${m}: places land where the GPlates web service puts them`, () => {
    const r = load(m); let worst = 0
    for (const [t, points] of Object.entries(expected[m])) places.forEach(([plate, lat, lon], i) => {
      const off = apart(r.position(plate, lat, lon, Number(t)), [points[i][1], points[i][0]])
      worst = Math.max(worst, off)
      assert.ok(off < 0.5, `${m} plate ${plate} at ${t} Ma is ${off.toFixed(2)} degrees off`)
    })
    console.log(`${m}: largest difference ${worst.toFixed(3)} degrees`)
  })
  test(`${m}: nothing has moved at time zero`, () => { for (const [p, lat, lon] of places) assert.ok(apart(load(m).position(p, lat, lon, 0), [lat, lon]) < 0.05) })
}

test('India speeds up, then slows after meeting Asia', () => {
  const r = load('muller2022'), v = [120, 80, 65, 55, 50, 30, 10].map((t) => [t, +r.relativeSpeed(501, 301, 28.6, 77.2, t).toFixed(1)])
  console.log('cm a year relative to Europe:', JSON.stringify(v))
  const at = Object.fromEntries(v)
  assert.ok(at[65] > 10 && at[65] < 22, 'fast before the collision'); assert.ok(at[10] < at[65] / 2, 'less than half that speed afterwards')
})

test('there is a relief map for every time step, and the coast lines use known plates', () => {
  for (let t = 0; t <= relief.tMax; t += relief.step) assert.ok(existsSync(new URL(`../public/data/land/${t}.webp`, import.meta.url)), `no map for ${t} million years ago`)
  const lines = new Uint16Array(file('outline'))
  assert.equal(lines.length % 8, 0)
  for (let i = 6; i < lines.length; i += 8) assert.ok(lines[i] < relief.plateIds.length)
})

for (const [name, table] of [['plates', meta], ['carriers', relief]] as const) test(`the ${name} mesh is whole`, () => {
  const m = parseMesh(file(name))
  assert.ok(m.index.every((i) => i < m.plate.length)); assert.ok(m.plate.every((p) => p < table.plateIds.length)); assert.ok(m.group.every((g) => g < meta.groups.length))
  for (let i = 0; i < m.positions.length; i += 3) { const n = Math.hypot(m.positions[i], m.positions[i + 1], m.positions[i + 2]) / 32767; assert.ok(Math.abs(n - 1) < 0.001) }
})
