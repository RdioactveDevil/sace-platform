// GAMSAT auto-generation in the quiz (docs/superpowers/specs/2026-12-02-
// gamsat-autogen-design.md): the waiting screen's copy and polling, when a
// passage set ends (for comebacks), and when a comeback earns its bonus.

export const WAIT_COPY = 'Your next set is being written, about 1–2 minutes.'
export const OUT_TODAY_COPY = 'No new questions on this topic today. Try another topic or a mixed session.'
export const READY_COPY = 'Your questions are ready'
const POLL_MS = 10_000
const GIVE_UP_MS = 5 * 60_000

/** What the waiting screen says for a top-up status ('busy' / 'running' / 'capped' / 'failed' / 'ready'). */
export function waitMessage(status) {
  if (status === 'ready') return READY_COPY
  if (status === 'capped' || status === 'failed') return OUT_TODAY_COPY
  return WAIT_COPY
}

/** Milliseconds until the next status check, or null once 5 minutes have passed (stop and say so). */
export function nextPoll(startedAt, now) {
  return now - startedAt > GIVE_UP_MS ? null : POLL_MS
}

/** Whether moving from prevQ to nextQ leaves a passage set (null nextQ: the session is ending). */
export function unitEnded(prevQ, nextQ) {
  if (!prevQ) return false
  if (!nextQ) return true
  return (prevQ.passage_id ?? null) !== (nextQ.passage_id ?? null)
}

/** A comeback set earns its bonus when at least half of it is right. */
export function comebackEarned(results) {
  if (!results?.length) return false
  return results.filter(Boolean).length * 2 >= results.length
}

/** The ids to take out of the session when the server refuses a question: its whole set (or just it). */
export function refusedSet(questions, q) {
  if (!q?.passage_id) return [q.id]
  return (questions || []).filter(x => x.passage_id === q.passage_id).map(x => x.id)
}

/** Rows the session doesn't have yet. */
export function unseenRows(rows, bank) {
  const have = new Set((bank || []).map(q => q.id))
  return (rows || []).filter(q => !have.has(q.id))
}

/**
 * The waiting screen's next step. phase 'request': the top-up reply; 'poll':
 * a status check while another run writes; 'since': questions published since
 * the session started. It only stops after checking for sets someone else's
 * run already published.
 */
export function nextWaitStep(phase, result, opts = {}) {
  const got = (result?.questions || []).length > 0
  if (phase === 'request') {
    if (result?.status === 'done' && got) return { action: 'deliver' }
    // Busy (another run is writing) or lost (the connection dropped, but the run carries on on the server): wait for its sets.
    if (result?.status === 'busy' || result?.status === 'lost') return { action: 'poll' }
    return { action: 'checkSince', then: result?.status === 'capped' ? 'capped' : 'failed' }
  }
  if (phase === 'poll') {
    if (got) return { action: 'deliver' }
    if (result?.running && opts.canPoll) return { action: 'poll' }
    if (!result?.running && (opts.retriesLeft || 0) > 0) return { action: 'retry' }
    return { action: 'stop', status: 'failed' }
  }
  if (phase === 'since') return got ? { action: 'deliver' } : { action: 'stop', status: opts.then || 'failed' }
  return { action: 'stop', status: 'failed' }
}

async function api(method, path, body) {
  const res = await fetch(path, { method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`)
  return data
}

/**
 * Ask the server to write a couple of sets for a GAMSAT subtopic: { status, questions? }. Never throws.
 * A dropped connection ('lost') is not a failure: the run carries on on the server.
 */
export async function requestTopUp(subject, topicCode, reason) {
  let res
  try {
    res = await fetch('/api/gamsat/topup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subject, topicCode, reason }) })
  } catch { return { status: 'lost' } }
  const data = await res.json().catch(() => ({}))
  return res.ok ? data : { status: 'failed' }
}

/** Whether a run is going for the subtopic, and the questions that went live since `since`. */
export async function fetchTopUpStatus(subject, topicCode, since) {
  const q = new URLSearchParams({ subject, topicCode, since: String(since) })
  try { return await api('GET', `/api/gamsat/topup/status?${q}`) } catch { return { running: false, questions: [] } }
}

/** One whole set on the skill most missed in `missed` (question ids): { ids, subject?, skill? }. */
export async function requestComeback(missed) {
  try { return await api('POST', '/api/gamsat/comeback', { missed }) } catch { return { ids: [] } }
}
