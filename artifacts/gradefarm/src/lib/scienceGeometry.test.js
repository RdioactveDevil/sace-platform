import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ternaryXY, radarXY, heatShade, nomogramPos } from './scienceGeometry.js'

const near = (a, b) => Math.abs(a - b) < 1e-6

test("ternary corners land on the triangle's corners", () => {
  const size = 300, h = size * Math.sqrt(3) / 2
  const top = ternaryXY({ a: 100, b: 0, c: 0 }, size)
  const left = ternaryXY({ a: 0, b: 100, c: 0 }, size)
  const right = ternaryXY({ a: 0, b: 0, c: 100 }, size)
  assert.ok(near(top.x, size / 2) && near(top.y, 0))
  assert.ok(near(left.x, 0) && near(left.y, h))
  assert.ok(near(right.x, size) && near(right.y, h))
  const mid = ternaryXY({ a: 100 / 3, b: 100 / 3, c: 100 / 3 }, size)
  assert.ok(near(mid.x, size / 2) && near(mid.y, (2 * h) / 3))
})

test('radar spoke 0 points up and values scale with the range', () => {
  const p = radarXY(50, 0, 4, [0, 100], 100, 200, 200)
  assert.ok(near(p.x, 200) && near(p.y, 150))
  const q = radarXY(100, 1, 4, [0, 100], 100, 200, 200)
  assert.ok(near(q.x, 300) && near(q.y, 200))
})

test('heat shades run light to dark', () => {
  assert.equal(heatShade(0, 0, 10), 'rgb(245,245,245)')
  assert.equal(heatShade(10, 0, 10), 'rgb(45,45,45)')
  assert.equal(heatShade(5, 0, 10), 'rgb(145,145,145)')
})

test('nomogram positions follow log scales', () => {
  assert.ok(near(nomogramPos(10, { min: 1, max: 100, scale: 'log' }, [0, 200]), 100))
  assert.ok(near(nomogramPos(50, { min: 0, max: 100, scale: 'linear' }, [0, 200]), 100))
})
