// The mock sitting screens' logic: a clock that follows the server (never the
// device), the test's unit header, the question navigator, and debounced
// saving of answers and essays.

/** How far the server's clock is from this device's: add it to Date.now() to get server time. */
export function serverOffset(serverNow, deviceNow = Date.now()) {
  return serverNow - deviceNow
}

/** Milliseconds left until a server deadline, by the server's clock (never negative). */
export function timeLeft(deadline, offset, deviceNow = Date.now()) {
  return Math.max(0, deadline - (deviceNow + offset))
}

/** 3_723_000 → "01:02:03", like the test's countdown. */
export function formatHMS(ms) {
  const s = Math.max(0, Math.floor(ms / 1000))
  const pad = (n) => String(n).padStart(2, '0')
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`
}

export function unitHeader(size) {
  return size === 1 ? 'There is 1 question in this unit.' : `There are ${size} questions in this unit.`
}

/** One entry per question: its number, and whether it is answered or flagged. */
export function navigatorItems(questions, answers = {}) {
  return (questions || []).map((q, i) => {
    const a = answers[q.id] || {}
    return { id: q.id, number: i + 1, answered: a.choice != null, flagged: !!a.flagged }
  })
}

/** Call `fn` with the latest value once calls stop for `ms`; `.flush()` sends a pending call now. */
export function debounceSave(fn, ms = 1500) {
  let timer = null, pending
  const run = () => { timer = null; const v = pending; pending = undefined; return fn(v) }
  const save = (value) => { pending = value; clearTimeout(timer); timer = setTimeout(run, ms) }
  save.flush = async () => { if (timer) { clearTimeout(timer); await run() } }
  return save
}

/** Mocks are offered on GAMSAT subjects (the server checks access to both sections). */
export const isGamsatSubject = (subject) => String(subject?.stage || '').trim() === 'GAMSAT'
