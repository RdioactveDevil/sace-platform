// Editing a question's skills in the review panel (questions.skills, 1–3).

export const MAX_SKILLS = 3

/** Toggle `id`: remove it if present, otherwise add it unless that would make more than three. */
export function toggleSkill(current, id) {
  const list = Array.isArray(current) ? current : []
  if (list.includes(id)) return list.filter(s => s !== id)
  return list.length >= MAX_SKILLS ? list : [...list, id]
}
