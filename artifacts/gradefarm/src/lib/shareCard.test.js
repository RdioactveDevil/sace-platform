import { test } from 'node:test'
import assert from 'node:assert/strict'
import { storyCardText } from './shareCard.js'

test('a rank card names the first name and rank only', () => {
  const t = storyCardText({ rankName: 'Gold', firstName: 'Mia Rossi-Smith', code: 'GF7K3QXA' })
  assert.equal(t.headline, 'Mia just hit Gold')
  assert.equal(t.kicker, 'RANK UP')
  assert.equal(t.link, 'gradefarm.com.au/r/GF7K3QXA')
  assert.match(t.offer, /free week/)
  assert.ok(!JSON.stringify(t).includes('Rossi'))
})

test('without a name or code', () => {
  const t = storyCardText({ rankName: 'Silver I' })
  assert.equal(t.headline, 'Just hit Silver I')
  assert.equal(t.link, '')
  assert.equal(t.offer, 'Start free at gradefarm.com.au')
})

test('an invite card without a rank', () => {
  const t = storyCardText({ code: 'GFABCDEF' })
  assert.equal(t.kicker, 'FREE WEEK')
  assert.equal(t.headline, 'Study with me')
  assert.equal(t.rank, '')
})

test('a very long first name is cut short', () => {
  assert.equal(storyCardText({ rankName: 'Gold', firstName: 'A'.repeat(40) }).headline, `${'A'.repeat(18)} just hit Gold`)
})
