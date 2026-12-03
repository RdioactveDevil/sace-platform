const test = require('node:test')
const assert = require('node:assert/strict')
const { parseArgs } = require('../render.cjs')

test('scene with query, output and music', () => {
  assert.deepEqual(parseArgs(['05-solve-this.html?v=vce', 'out/x.mp4', '--music', 'b.wav']),
    { scene: '05-solve-this.html', query: 'v=vce', out: 'out/x.mp4', music: 'b.wav' })
})
test('no music gives null', () => {
  assert.equal(parseArgs(['01-comes-back.html', 'out/01.mp4']).music, null)
  assert.equal(parseArgs(['01-comes-back.html', 'out/01.mp4']).query, '')
})
