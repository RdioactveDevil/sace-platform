import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanRefCode, parseLanding, mergeAttribution, referralLink } from './attribution.js'

test('cleanRefCode keeps 4–16 letters and digits, upper-cased', () => {
  assert.equal(cleanRefCode('gf7k3qx'), 'GF7K3QX')
  assert.equal(cleanRefCode('  AB12 '), 'AB12')
  assert.equal(cleanRefCode('abc'), null)
  assert.equal(cleanRefCode('x'.repeat(17)), null)
  assert.equal(cleanRefCode('bad-code'), null)
  assert.equal(cleanRefCode("'; drop table"), null)
  assert.equal(cleanRefCode(null), null)
})

test('parseLanding reads UTMs, click ids and a ?ref= code', () => {
  const l = parseLanding('/year-6', '?utm_source=facebook&utm_campaign=y6-parents&fbclid=abc&ref=mia12&other=1')
  assert.deepEqual(l, { ref: 'MIA12', utm: { utm_source: 'facebook', utm_campaign: 'y6-parents', fbclid: 'abc' }, landing: '/year-6' })
})

test('parseLanding reads a /r/CODE link and prefers it to ?ref=', () => {
  assert.equal(parseLanding('/r/gf7k3qx', '?ref=OTHER1').ref, 'GF7K3QX')
  assert.equal(parseLanding('/r/', '').ref, null)
})

test('parseLanding trims and caps values, and ignores blanks', () => {
  const l = parseLanding('/', `?utm_source=%20tiktok%20&utm_medium=&utm_term=${'a'.repeat(300)}`)
  assert.equal(l.utm.utm_source, 'tiktok')
  assert.equal(l.utm.utm_medium, undefined)
  assert.equal(l.utm.utm_term.length, 200)
})

test('mergeAttribution saves nothing for a plain visit', () => {
  assert.equal(mergeAttribution(null, parseLanding('/', '')), null)
})

test('mergeAttribution: UTMs and landing are first touch, a ref fills in', () => {
  const t0 = 1_000_000
  const first = mergeAttribution(null, parseLanding('/pricing', '?utm_source=tiktok'), t0)
  assert.deepEqual(first, { ref: null, utm: { utm_source: 'tiktok' }, landing: '/pricing', firstSeen: t0 })
  const second = mergeAttribution(first, parseLanding('/r/ABCD1', '?utm_source=instagram'), t0 + 1000)
  assert.deepEqual(second, { ref: 'ABCD1', utm: { utm_source: 'tiktok' }, landing: '/pricing', firstSeen: t0 })
  const third = mergeAttribution(second, parseLanding('/r/ZZZZ9', ''), t0 + 2000)
  assert.equal(third.ref, 'ABCD1')
})

test('mergeAttribution: a plain later visit keeps what was saved', () => {
  const saved = { ref: 'ABCD1', utm: {}, landing: '/r/ABCD1', firstSeen: 5 }
  assert.deepEqual(mergeAttribution(saved, parseLanding('/', ''), 10), saved)
})

test('mergeAttribution drops saved data older than 30 days', () => {
  const saved = { ref: 'OLD11', utm: { utm_source: 'old' }, landing: '/', firstSeen: 0 }
  const later = 31 * 86400000
  assert.equal(mergeAttribution(saved, parseLanding('/', ''), later), null)
  assert.deepEqual(mergeAttribution(saved, parseLanding('/', '?utm_source=new'), later),
    { ref: null, utm: { utm_source: 'new' }, landing: '/', firstSeen: later })
})

test('referralLink', () => {
  assert.equal(referralLink('GF7K3QX'), 'https://www.gradefarm.com.au/r/GF7K3QX')
  assert.equal(referralLink('AB12', 'http://localhost:5173'), 'http://localhost:5173/r/AB12')
})
