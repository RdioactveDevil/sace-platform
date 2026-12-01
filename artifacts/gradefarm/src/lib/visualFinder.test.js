import { test } from 'node:test'
import assert from 'node:assert/strict'
import { licenceLabel, subtopicChoices, runFindTen } from './visualFinder.js'

test('licences have plain labels', () => {
  assert.equal(licenceLabel('public_domain'), 'Public domain')
  assert.equal(licenceLabel('cc0'), 'CC0')
  assert.equal(licenceLabel('no_known_restrictions'), 'No known restrictions')
  assert.equal(licenceLabel('cc_by_sa'), '')
})

test('visual subtopics come first in the target list', () => {
  const topics = [
    { id: 't1', name: 'Prose', subtopics: [{ id: 's1', name: 'Essays' }] },
    { id: 't2', name: 'Visual', subtopics: [{ id: 's2', name: 'Cartoons' }, { id: 's3', name: 'Posters' }] },
  ]
  assert.deepEqual(subtopicChoices(topics), [
    { id: 's2', label: 'Visual › Cartoons' },
    { id: 's3', label: 'Visual › Posters' },
    { id: 's1', label: 'Prose › Essays' },
  ])
  assert.deepEqual(subtopicChoices(undefined), [])
})

test('find ten uses passing images until ten units are added', async () => {
  const candidates = Array.from({ length: 13 }, (_, i) => ({ sourceUrl: `u${i}`, title: `T${i}`, verdict: { pass: true } }))
  const used = []
  const progress = []
  const result = await runFindTen({
    search: async () => ({ candidates, skipped: [{ sourceUrl: 'x', title: 'X', reason: 'caricature' }] }),
    use: async (c) => { used.push(c.sourceUrl); return c.sourceUrl === 'u1' ? { ok: false, reason: 'no question passed' } : { ok: true, questions: 2 } },
    onProgress: (p) => progress.push(p),
  })
  assert.equal(result.added, 10)
  assert.equal(result.questions, 20)
  assert.equal(used.length, 11)
  assert.deepEqual(result.skipped.map(s => s.reason), ['caricature', 'no question passed'])
  assert.deepEqual(progress.at(-1), { tried: 11, added: 10 })
})

test('find ten carries on when one use request fails', async () => {
  const candidates = [{ sourceUrl: 'a', title: 'A' }, { sourceUrl: 'b', title: 'B' }]
  const result = await runFindTen({
    search: async () => ({ candidates, skipped: [] }),
    use: async (c) => { if (c.sourceUrl === 'a') throw new Error('timeout'); return { ok: true, questions: 1 } },
  })
  assert.equal(result.added, 1)
  assert.deepEqual(result.skipped, [{ sourceUrl: 'a', title: 'A', reason: 'timeout' }])
})
