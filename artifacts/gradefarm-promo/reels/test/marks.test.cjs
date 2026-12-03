// The captured screens for reel 05 (capture/capture.cjs): real notes, files present, boxes on screen.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const path = require('path')
const dir = v => path.join(__dirname, '..', 'capture', v)

const EXPECT = {
  sace: { course: 'SACE Mathematical Methods Stage 2', notes: ['9, 27, 3 are all powers of 3: use base 3', 'Find x: equate indices once bases match', 'Leave as integer or fraction, no decimals'] },
  vce: { course: 'VCE Mathematical Methods Units 1/2', notes: ['Equation has x and a; a is the unknown to find', 'Leave as a fraction, not a decimal'] },
}
const inside = (b, vp) => b && b.w > 0 && b.h > 0 && b.x >= 0 && b.y >= 0 && b.x + b.w <= vp.w + 0.5 && b.y + b.h <= vp.h + 0.5

for (const [v, e] of Object.entries(EXPECT)) {
  test(`${v}: marks.json matches Titan's saved advice and the stills exist`, () => {
    const m = JSON.parse(fs.readFileSync(path.join(dir(v), 'marks.json'), 'utf8'))
    assert.equal(m.course, e.course)
    assert.deepEqual(m.viewport, { w: 390, h: 844, dpr: 3 })
    assert.deepEqual(m.marks.map(k => k.note), e.notes)
    const files = [m.stills.home, m.stills.question, m.stills.bare, m.stills.annotating, m.stills.clean, ...m.stills.marks, m.stills.solution]
    assert.equal(m.stills.marks.length, e.notes.length)
    for (const f of files) assert.ok(fs.existsSync(path.join(dir(v), f)), `missing ${f}`)
    for (const k of m.marks) { assert.ok(inside(k.mark, m.viewport), `mark box ${JSON.stringify(k.mark)}`); assert.ok(inside(k.noteBox, m.viewport), `note box ${JSON.stringify(k.noteBox)}`) }
    assert.ok(inside(m.answer, m.viewport), 'answer box')
    assert.ok(inside(m.courseBox, m.viewport), 'course box')
    assert.ok(inside(m.questionBox, m.viewport), 'question box')
  })
}

test('iq: the Infinite Questions demo frames run from "Writing 10 more" to "10 new questions added"', () => {
  const ix = JSON.parse(fs.readFileSync(path.join(dir('iq'), 'index.json'), 'utf8'))
  assert.equal(ix.fps, 10)
  assert.ok(ix.frames >= 40, `only ${ix.frames} frames`)
  assert.ok(ix.events.writing > 0 && ix.events.writing < ix.events.added && ix.events.added < ix.frames, JSON.stringify(ix.events))
  for (let i = 0; i < ix.frames; i++) assert.ok(fs.existsSync(path.join(dir('iq'), `frame-${String(i).padStart(3, '0')}.jpg`)), `frame ${i}`)
})
