import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import { heightOf, LAND_COLORS, SEA_COLORS } from '../src/landscapes.ts'
import { levelFor, tilesFor, type TileList } from '../src/photo.ts'

const at = (name: string) => new URL(`../public/data/${name}`, import.meta.url)
const list: TileList = JSON.parse(readFileSync(at('photo/tiles.json'), 'utf8'))
const has = new Set(Object.entries(list.levels).flatMap(([l, { tiles }]) => tiles.map(([x, y]) => `${l}/${x}-${y}`)))

test('every listed photo tile is there, and no other', () => {
  for (const k of has) assert.ok(existsSync(at(`photo/${k}.webp`)), k)
  for (const l of ['1', '2']) assert.equal(readdirSync(at(`photo/${l}`)).length, list.levels[l].tiles.length)
})

test('there is a height map for every 5 million years', () => { for (let t = 0; t <= 540; t += 5) assert.ok(existsSync(at(`land/${t}.webp`)), String(t)) })

test('sharper tiles are used only when the base map is too coarse', () => {
  assert.deepEqual([600, 1400, 2600, 9000].map((p) => levelFor(list, 8192, p)), [0, 0, 1, 2])
  assert.deepEqual([600, 1400, 2600, 9000].map((p) => levelFor(list, 4096, p)), [0, 1, 1, 2])
})

test('the tiles for a view cover it, nearest first, also across the 180 degree line', () => {
  const delhi = tilesFor(list, has, 2, { lat: 28.6, lon: 77.2, zoom: 0.2 }, { west: 60, north: 40, wide: 34, high: 24 })
  assert.deepEqual([delhi[0].x, delhi[0].y], [Math.floor((77.2 + 180) / 11.25), Math.floor((90 - 28.6) / 11.25)])
  assert.ok(delhi.length >= 12 && delhi.every((t) => has.has(`2/${t.x}-${t.y}`)))
  const pacific = tilesFor(list, has, 1, { lat: 65, lon: 180, zoom: 0.4 }, { west: 160, north: 75, wide: 40, high: 20 }).map((t) => t.x)
  assert.ok(pacific.includes(0) && pacific.includes(15))
  const world = tilesFor(list, has, 1, { lat: 89, lon: 0, zoom: 1 }, { west: -180, north: 90, wide: 360, high: 180 })
  assert.equal(new Set(world.map((t) => `${t.x}-${t.y}`)).size, list.levels[1].tiles.length)
})

test('the steps of the height maps go from deep sea to high peaks, with sea level at 128, and every step has a colour', () => {
  assert.equal(heightOf(128), 0); assert.ok(heightOf(129) < 1 && heightOf(238) === 7000 && heightOf(18) === -7000)
  for (const [colors, from, to] of [[SEA_COLORS, -7000, 0], [LAND_COLORS, 0, 7000]] as const) {
    assert.deepEqual([colors[0][0], colors.at(-1)![0]], [from, to])
    colors.reduce((before, [h, c]) => { assert.ok(h > before); assert.match(c, /^#[0-9a-f]{6}$/); return h }, -Infinity)
  }
})
