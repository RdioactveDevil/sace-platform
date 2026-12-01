import { test } from 'node:test'
import assert from 'node:assert/strict'
import { launchMode } from './goLive.js'

test('a subject with subtopics generates questions', () => {
  assert.equal(launchMode(3, {}), 'generate')
})

test('an essay-only subject goes live without generating', () => {
  assert.equal(launchMode(0, { essay_marker: true }), 'live')
  assert.equal(launchMode(0, { writing: 'writing_y56' }), 'live')
})

test('a subject with nothing to offer cannot launch', () => {
  assert.equal(launchMode(0, {}), 'none')
  assert.equal(launchMode(0, undefined), 'none')
})
