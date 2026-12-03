import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isMarketingPath, optedOut, conversionParams, CONVERSIONS, pixelConversion, pixelPageView } from './adPixels.js'

test('isMarketingPath: public pages only', () => {
  for (const p of ['/', '/home', '/home/', '/pricing', '/year-6', '/readiness-check', '/auth', '/r/GF7K3QX', '/features']) {
    assert.equal(isMarketingPath(p), true, p)
  }
  for (const p of ['/quiz', '/question-bank', '/readiness-check/report/abc', '/tutor', '/admin', '/invite/abc', '/diagnostic/x', '/r/a/b']) {
    assert.equal(isMarketingPath(p), false, p)
  }
})

test('optedOut honours Global Privacy Control and Do Not Track', () => {
  assert.equal(optedOut({ globalPrivacyControl: true }), true)
  assert.equal(optedOut({ doNotTrack: '1' }), true)
  assert.equal(optedOut({ doNotTrack: 'unspecified' }), false)
  assert.equal(optedOut({}), false)
  assert.equal(optedOut(null), true)
})

test('conversionParams sends only a value in AUD and a short content name', () => {
  assert.deepEqual(conversionParams({ value: 5, contentName: 'student', email: 'x@y.z', name: 'Mia', age: 12 }),
    { value: 5, currency: 'AUD', content_name: 'student' })
  assert.deepEqual(conversionParams({ value: NaN }), {})
  assert.deepEqual(conversionParams(), {})
})

test('every conversion maps to a standard event on both platforms', () => {
  for (const [name, ev] of Object.entries(CONVERSIONS)) {
    assert.ok(ev.meta && ev.tiktok, name)
  }
})

test('without pixel ids (or a browser) nothing is sent and nothing throws', () => {
  pixelPageView('/', false)
  pixelConversion('signup', { contentName: 'student' })
  pixelConversion('not-a-conversion')
})
