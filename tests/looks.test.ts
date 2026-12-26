import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = (name: string) => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8')
const looks = [...read('style.css').matchAll(/\[data-look='(\w+)'\] \{([^}]*)\}/g)].map(([, id, body]) => ({ id, set: Object.fromEntries([...body.matchAll(/--([\w-]+): ([^;]+);/g)].map((m) => [m[1], m[2]])) }))

const light = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => { const [low, high] = [light(a), light(b)].sort((x, y) => x - y); return (high + 0.05) / (low + 0.05) }

test('the menu offers exactly the colour sets that the styles define, paper first', () => {
  const menu = [...read('main.ts').match(/const LOOKS = \[(.*)\]\n/)![1].matchAll(/\['(\w+)'/g)].map((m) => m[1])
  assert.deepEqual(menu, looks.map((l) => l.id))
  assert.equal(menu[0], 'paper')
})

test('every colour set gives the same colours a value', () => {
  for (const l of looks) assert.deepEqual(Object.keys(l.set).sort(), Object.keys(looks[0].set).sort(), l.id)
})

test('names on the globe are easy to read against their own shadow', () => {
  const common = Object.fromEntries([...read('style.css').match(/:root \{ --gap[^}]*\}/)![0].matchAll(/--([\w-]+): (#\w{6});/g)].map((m) => [m[1], m[2]]))
  assert.ok(contrast(common.name, common.halo) >= 7 && contrast(common['sea-name'], common['sea-halo']) >= 7)
})

test('text is easy to read in every colour set', () => {
  for (const { id, set } of looks) {
    const pairs = [['ink', 'page'], ['ink', 'panel'], ['soft', 'page'], ['soft', 'panel'], ['warn', 'page'], ['warn', 'panel'], ['on-pick', 'pick']]
    for (const [text, back] of pairs) assert.ok(contrast(set[text], set[back]) >= 4.5, `${id}: ${text} on ${back} is ${contrast(set[text], set[back]).toFixed(1)}`)
    for (const back of ['page', 'panel']) assert.ok(contrast(set.edge, set[back]) >= 3, `${id}: button edge on ${back} is ${contrast(set.edge, set[back]).toFixed(2)}`)
  }
})
