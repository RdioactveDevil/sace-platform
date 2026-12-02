// Who can review GAMSAT questions, and how the per-question review queue
// approves a GAMSAT draft: through the server (reviewers can't add live
// questions themselves), where a question in a unit only records a decision
// and the unit goes live once every question in it is decided.

import { skillListForSubject } from './gamsatSkills.js'

/** Admins and GAMSAT reviewers. */
export const canReview = (profile) => !!(profile && (profile.is_admin || profile.is_gamsat_reviewer))

/** A draft from a GAMSAT subject (the subjects that have a skill list). */
export const isGamsatDraft = (draft) => !!skillListForSubject(draft?.subject)

/**
 * Record a decision on a GAMSAT draft and, for a unit, try to publish it.
 * Returns the message to show; throws when the unit can't be published for
 * any reason other than questions still waiting.
 * @param {{ id: string, passage_id?: string | null }} draft
 * @param {'approve' | 'reject'} decision
 * @param {(path: string, body: object) => Promise<any>} post
 */
export async function decideInQueue(draft, decision, post) {
  const r = await post(`/api/admin/gamsat/drafts/${draft.id}/decision`, { decision })
  const done = decision === 'approve' ? 'Approved' : 'Rejected'
  if (!draft.passage_id) return decision === 'approve' && r?.published ? 'Question published to the live bank.' : `${done}.`
  try {
    const p = await post(`/api/admin/gamsat/units/${draft.passage_id}/publish`, {})
    return `${done}. The unit is now complete: ${p.published} question(s) published.`
  } catch (e) {
    const m = /^Still waiting on .*/.exec(e?.message || '')
    if (m) return `${done}. This unit goes live once every question in it is decided (${m[0].charAt(0).toLowerCase()}${m[0].slice(1)}).`
    throw e
  }
}
