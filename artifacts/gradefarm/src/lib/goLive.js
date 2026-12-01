// How a subject is launched from Admin: generate questions for its subtopics,
// or — for a subject that is only a writing tool (e.g. GAMSAT Section 2, with
// Essay Marker and no topics) — go live directly.

/** 'generate' (has subtopics), 'live' (no subtopics, but Essay Marker or Writing is on), or 'none'. */
export function launchMode(subtopicCount, features) {
  if (subtopicCount > 0) return 'generate'
  return features?.essay_marker || features?.writing ? 'live' : 'none'
}
