import { test } from 'node:test'
import assert from 'node:assert/strict'
import { themeReady, themeCounts, THEMES_PER_TASK } from './writingThemes.js'

test('a theme is ready to approve when every quote is verified or sourced', () => {
  const q = (verified, source_url) => ({ text: 't', attribution: 'a', verified, ...(source_url ? { source_url } : {}) })
  assert.equal(themeReady([q(true, 'u'), q(true, 'u'), q(false, 'https://x'), q(true, 'u')]), true)
  assert.equal(themeReady([q(true, 'u'), q(false), q(true, 'u'), q(true, 'u')]), false)
  assert.equal(themeReady([]), false)
})

test('approved themes are counted per task against 20', () => {
  assert.equal(THEMES_PER_TASK, 20)
  assert.deepEqual(themeCounts([{ task: 'A', status: 'approved' }, { task: 'A', status: 'draft' }, { task: 'B', status: 'approved' }, { task: 'B', status: 'approved' }]), { A: 1, B: 2 })
})
