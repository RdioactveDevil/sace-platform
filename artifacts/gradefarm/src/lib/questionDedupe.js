// Questions as loaded from the bank: options parsed, a concept tag filled in,
// and repeats removed.

/** Map loaded question rows and drop repeats of the same question (about the same stimulus). */
export function mapAndDedupeQuestions(data, subjectFallback) {
  const mapped = (data || []).map(q => ({
    ...q,
    options: typeof q.options === 'string' ? JSON.parse(q.options) : q.options,
    concept_tag:
      q.concept_tag ||
      `${q.subject || subjectFallback}|${q.topic}|${q.subtopic}`.toLowerCase(),
  }))
  const seen = new Set()
  return mapped.filter(q => {
    // The same wording about a different passage or stimulus is a different question.
    const key = `${q.passage_id || ''}::${(q.question || '').trim().toLowerCase()}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
