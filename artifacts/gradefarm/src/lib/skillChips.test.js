import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toggleSkill } from './skillChips.js'

test('toggling skills keeps at most three', () => {
  assert.deepEqual(toggleSkill(['a', 'b', 'c'], 'd'), ['a', 'b', 'c'])
  assert.deepEqual(toggleSkill(['a', 'b'], 'a'), ['b'])
  assert.deepEqual(toggleSkill([], 'a'), ['a'])
  assert.deepEqual(toggleSkill(undefined, 'a'), ['a'])
})
