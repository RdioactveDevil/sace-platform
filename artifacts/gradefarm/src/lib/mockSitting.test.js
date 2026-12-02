import { test } from 'node:test'
import assert from 'node:assert/strict'
import { serverOffset, timeLeft, formatHMS, unitHeader, navigatorItems, debounceSave, isGamsatSubject } from './mockSitting.js'

test('the shown clock follows the server, not the device', () => {
  // The device is 5 minutes fast.
  const deviceNow = 1_000_000 + 300_000
  const offset = serverOffset(1_000_000, deviceNow)
  assert.equal(offset, -300_000)
  assert.equal(timeLeft(1_000_000 + 60_000, offset, deviceNow), 60_000)
  assert.equal(timeLeft(1_000_000, offset, deviceNow + 10_000), 0, 'never negative')
  assert.equal(formatHMS(3_723_000), '01:02:03')
})

test('the unit header reads like the real test', () => {
  assert.equal(unitHeader(3), 'There are 3 questions in this unit.')
  assert.equal(unitHeader(1), 'There is 1 question in this unit.')
})

test('the navigator shows answered and flagged', () => {
  const qs = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
  assert.deepEqual(navigatorItems(qs, { a: { choice: 2 }, b: { choice: null, flagged: true } }), [
    { id: 'a', number: 1, answered: true, flagged: false },
    { id: 'b', number: 2, answered: false, flagged: true },
    { id: 'c', number: 3, answered: false, flagged: false },
  ])
})

test('saves are debounced', async () => {
  const calls = []
  const save = debounceSave((x) => calls.push(x), 20)
  save(1); save(2); save(3)
  await new Promise(r => setTimeout(r, 50))
  assert.deepEqual(calls, [3])
  save(4)
  await save.flush()
  assert.deepEqual(calls, [3, 4])
})

test('mocks are offered on GAMSAT subjects', () => {
  assert.equal(isGamsatSubject({ stage: 'GAMSAT' }), true)
  assert.equal(isGamsatSubject({ stage: 'Year 12' }), false)
  assert.equal(isGamsatSubject(null), false)
})
