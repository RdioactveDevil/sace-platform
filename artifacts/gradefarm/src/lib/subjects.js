// Subjects come from the `curricula` table (admin → Curricula), turned into
// picker tiles by curriculumToSubjectTile(). There are no built-in subjects.

/**
 * Writing levels a subject can switch on (features.writing = level id). The id
 * picks the year range the writing prompts and marking are pitched at, and is
 * what writing_attempts.subject stores.
 */
export const WRITING_LEVELS = [
  { id: 'writing_y56',  label: 'Year 5–6' },
  { id: 'writing_y78',  label: 'Year 7–8' },
  { id: 'writing_y910', label: 'Year 9–10' },
]

/** The Writing workspace's subject for a tile with Writing on, else null. */
export function writingSubjectFor(tile) {
  const level = WRITING_LEVELS.find(l => l.id === tile?.features?.writing)
  if (!level) return null
  return { id: level.id, name: tile.name, stage: level.label, type: 'writing' }
}

/**
 * Picker tile for a `curricula` row (from fetchLiveCurricula).
 * The tile id `curriculum_<uuid>` is how question loading finds the curriculum.
 */
export function curriculumToSubjectTile(c) {
  return {
    id: `curriculum_${c.id}`,
    name: c.name,
    stage: effectiveCohortStageForLiveCurriculum(c.name, c.level_label),
    color: '#6366f1',
    topics: c.topicNames || [],
    questionCount: 0,
    available: c.status === 'live',
    features: c.features || {},
  }
}

/**
 * Optional per-subject tools, switched on in Admin → Curricula → Features.
 * Off unless the subject's curriculum enables them.
 * @param {object} tile  subject tile
 * @param {'exam_mode'|'essay_marker'|'writing'|'written_answers'|'test_maker'} feature
 */
export function subjectHasFeature(tile, feature) {
  return !!tile?.features?.[feature]
}

/**
 * The subject's official data booklet or formula sheet (the SACE / VCAA PDF an
 * admin uploads in Admin → Curricula → Student features), as
 * { url, title }, or null when none is uploaded. Students only ever get the
 * official booklet, never a generic sheet.
 */
export function dataBookletFor(tile) {
  const b = tile?.features?.data_booklet
  if (!b || typeof b !== 'object' || typeof b.url !== 'string' || !/^https:\/\//.test(b.url)) return null
  return { url: b.url, title: (typeof b.title === 'string' && b.title.trim()) || 'Data booklet' }
}

/**
 * Maths subjects (by name): their written answers are set out as maths
 * working in the maths box rather than a plain text box.
 */
export function usesMathInput(name) {
  return /math|method|specialist|statist|calculus|algebra|numeracy/i.test(String(name || ''))
}

/**
 * Whether a subject's written answers use the maths answer box (working line
 * by line, each line maths or words) instead of a plain text box. Set per
 * subject in Admin (features.math_answers); until it's set, maths subjects
 * by name (usesMathInput).
 */
export function usesMathAnswers(tile, fallbackName = '') {
  const set = tile?.features?.math_answers
  return typeof set === 'boolean' ? set : usesMathInput(tile?.name || fallbackName)
}

/** Find the tile whose subject matches a stored subject string (e.g. an assignment's). */
export function findTileForSubjectString(tiles, subject) {
  const want = normalizeSubjectStorageKey(subject).toLowerCase()
  if (!want) return null
  return (
    tiles.find(t => normalizeSubjectStorageKey(t.name).toLowerCase() === want) ||
    tiles.find(t => bankSubjectAliases(t.name, t.stage).some(a => normalizeSubjectStorageKey(a).toLowerCase() === want)) ||
    null
  )
}

/** Admin curriculum wizard + detail: SACE stages and Australian year levels. */
export const COHORT_LEVEL_OPTIONS = [
  'Stage 1',
  'Stage 2',
  'Year 5',
  'Year 6',
  'Year 7',
  'Year 8',
  'Year 9',
  'Year 10',
  'Year 11',
  'Year 12',
  'GAMSAT',
]

/**
 * Derive "Stage 1", "Stage 2", or "Year N" from a legacy `curricula.name` when `level_label` is empty.
 * @param {string} fullName
 * @returns {string}
 */
export function inferCohortLabelFromCurriculumName(fullName) {
  if (!fullName || typeof fullName !== 'string') return ''
  const mStage = fullName.match(/\bStage\s*([12])\b/i)
  if (mStage) return `Stage ${mStage[1]}`
  const mYear = fullName.match(/\bYear\s*(\d{1,2})\b/i)
  if (mYear) return `Year ${mYear[1]}`
  return ''
}

/**
 * Stage / year shown on live curriculum tiles (Subject Picker, onboarding).
 * @param {string} fullName  `curricula.name` (canonical `questions.subject`)
 * @param {string} [levelLabel] `curricula.level_label`
 * @returns {string}
 */
export function effectiveCohortStageForLiveCurriculum(fullName, levelLabel) {
  const fromCol = (levelLabel || '').trim()
  if (fromCol) return fromCol
  return inferCohortLabelFromCurriculumName(fullName)
}

/**
 * Build canonical `curricula.name` / `questions.subject` from title + cohort (matches AC year ordering vs SACE).
 * @param {string} title short subject title, e.g. "Mathematical Methods"
 * @param {string} levelLabel one of COHORT_LEVEL_OPTIONS
 * @returns {string}
 */
export function buildCanonicalCurriculumName(title, levelLabel) {
  const lv = String(levelLabel || '').trim()
  // The level is added below, so drop one the admin typed into the title
  // ("Year 6 English" + Year 6 → "Year 6 English", not "Year 6 Year 6 English").
  const t = stripLevelFromTitle(String(title || '').trim().replace(/\s+/g, ' '), lv)
  if (!t) throw new Error('Subject title is required')
  if (!lv) throw new Error('Cohort level is required')
  // GAMSAT subjects are its sections: "GAMSAT Section 1", whether or not the
  // admin typed "GAMSAT" into the title.
  if (/^gamsat$/i.test(lv)) return `GAMSAT ${t.replace(/^gamsat\s*/i, '')}`.replace(/\s+/g, ' ').trim()
  if (/^year\s*\d+/i.test(lv)) {
    const yn = lv.match(/\d+/)
    return `Year ${yn ? yn[0] : ''} ${t}`.replace(/\s+/g, ' ').trim()
  }
  if (/^stage\s*[12]$/i.test(lv)) {
    const sn = lv.match(/[12]/i)
    return `${t} Stage ${sn ? sn[0] : ''}`.replace(/\s+/g, ' ').trim()
  }
  return `${t} ${lv}`
}

/**
 * Remove a leading/trailing cohort level matching `levelLabel` (and a leading
 * "SACE") from a subject title. Leaves the title alone if nothing would remain.
 */
export function stripLevelFromTitle(title, levelLabel) {
  const m = String(levelLabel || '').trim().match(/^(year|stage)\s*(\d+)$/i)
  if (!m) return title
  const level = `${m[1]}\\s*${m[2]}`
  const stripped = title
    .replace(new RegExp(`^(sace\\s+)?${level}\\b[\\s:–-]*`, 'i'), '')
    .replace(new RegExp(`[\\s:–(-]*\\b${level}\\)?$`, 'i'), '')
    .trim()
  return stripped || title
}

/**
 * A subject's label: its name exactly as written in Admin. Every name carries
 * its own course level ("SACE Chemistry Stage 2", "VCE Mathematical Methods
 * Units 1 and 2", "Year 6 English"), so the year level is never appended; lists
 * show it as a second line instead (Admin, the subject picker, the switcher).
 */
export function formatSubjectLabel({ name } = {}) {
  return String(name || '').trim()
}

/** Trim stray punctuation some legacy rows use on `questions.subject`. */
export function normalizeSubjectStorageKey(s) {
  return String(s || '').trim().replace(/[\s:;，、。]+$/u, '').trim()
}

/** Legacy rows: subject ends with ` :` / `: ` etc. (keep in sync with api-server expandSubjectRowStringsForDb). */
export function expandSubjectRowStringsForDb(canonical) {
  const trimmed = String(canonical || '').trim()
  if (!trimmed) return []
  const normalized = normalizeSubjectStorageKey(trimmed)
  const bases = [...new Set([trimmed, normalized].filter(Boolean))]
  const suffixes = [' :', ' : ', ': ', ':']
  const out = new Set()
  for (const b of bases) {
    out.add(b)
    for (const suf of suffixes) {
      out.add(b + suf)
      out.add(b + suf + ' ')
      out.add(b + suf + '  ')
    }
  }
  return [...out].filter(Boolean)
}

/**
 * All plausible `questions.subject` spellings for a live curriculum tile (mirrors API
 * `expandCurriculumRenameSources` / `subjectCountCandidates` — keep aligned).
 * Includes **SACE Stage N Title** when cohort is Stage N.
 */
export function bankSubjectAliases(displayName, levelLabel = '') {
  const out = new Set()
  const addFromString = (raw) => {
    const s = normalizeSubjectStorageKey(raw)
    if (!s) return
    out.add(s)
    const sace = s.match(/^SACE\s+Stage\s*([12])\s+(.+)$/i)
    if (sace) {
      const n = sace[1]
      const title = sace[2].trim()
      const st = `Stage ${n}`
      out.add(`${title} ${st}`)
      out.add(`${st} ${title}`)
    }
    const stageAtEnd = s.match(/^(.+?)\s+Stage\s*([12])\s*$/i)
    if (stageAtEnd) {
      const title = stageAtEnd[1].trim()
      const n = stageAtEnd[2]
      const st = `Stage ${n}`
      out.add(`${st} ${title}`)
      out.add(`SACE ${st} ${title}`)
      out.add(`SACE Stage ${n} ${title}`)
    }
    const stageAtStart = s.match(/^Stage\s*([12])\s+(.+)$/i)
    if (stageAtStart) {
      const n = stageAtStart[1]
      const title = stageAtStart[2].trim()
      const st = `Stage ${n}`
      out.add(`${title} ${st}`)
      out.add(`SACE ${st} ${title}`)
    }
    const yearFirst = s.match(/^Year\s*(\d{1,2})\s+(.+)$/i)
    if (yearFirst) {
      out.add(`${yearFirst[2].trim()} Year ${yearFirst[1]}`)
    }
    const yearLast = s.match(/^(.+?)\s+Year\s*(\d{1,2})\s*$/i)
    if (yearLast) {
      out.add(`Year ${yearLast[2]} ${yearLast[1].trim()}`)
    }
  }

  const name = normalizeSubjectStorageKey(displayName)
  if (!name) return []

  addFromString(name)

  const lv = String(levelLabel || '').trim()
  let base = name.replace(/\s+Stage\s*[12]\s*$/i, '').replace(/^Stage\s*[12]\s+/i, '').trim()
  if (!base) base = name

  const st = lv.match(/^stage\s*([12])$/i)
  if (st) {
    const n = st[1]
    const forms = [base, `${base} Stage ${n}`, `Stage ${n} ${base}`, `SACE Stage ${n} ${base}`]
    forms.forEach((f) => addFromString(f))
  }

  const yr = lv.match(/^year\s*(\d{1,2})$/i)
  if (yr) {
    ;[`Year ${yr[1]} ${base}`, `${base} Year ${yr[1]}`].forEach((f) => addFromString(f))
  }

  const withJunk = new Set()
  for (const x of out) {
    for (const v of expandSubjectRowStringsForDb(x)) withJunk.add(v)
  }
  return [...withJunk].filter(Boolean)
}

/**
 * `questions.subject` keys to load for a picker tile (built-in id → single canonical string).
 */
export function questionsBankSubjectKeys(subjectTile) {
  if (!subjectTile) return ['Chemistry']
  const id = subjectTile.id
  if (typeof id === 'string' && id.startsWith('curriculum_')) {
    return bankSubjectAliases(subjectTile.name || '', subjectTile.stage || '')
  }
  return [subjectTile.name || 'Chemistry']
}

/**
 * Whether a user_subscriptions row gives access to a subject tile. A row
 * without a stage covers every stage of that subject.
 */
export function subscriptionCoversSubject(sub, subject) {
  if (!sub || !subject) return false
  if (sub.subject_name === subject.name && (sub.stage === subject.stage || !sub.stage)) return true
  if (subject.curriculumName && sub.subject_name === subject.curriculumName) return true
  return false
}

/**
 * A student's access to a subject tile: 'full' (paid, granted, beta, or a
 * tutor/admin), 'free' (their free subject, limited questions per day) or
 * 'none'. `subscriptions` are the student's active user_subscriptions rows.
 */
export function subjectAccess(subscriptions, subject, fullAccess = false) {
  if (fullAccess) return 'full'
  const rows = (subscriptions || []).filter(sub => subscriptionCoversSubject(sub, subject))
  if (rows.some(r => r.source !== 'free')) return 'full'
  return rows.length ? 'free' : 'none'
}

/**
 * Whether the subject saved on this device stays selected once the user's
 * subscriptions load: dropped only when they have no access to it at all
 * (tutors and admins have every subject). With no subscriptions loaded there
 * is nothing to judge by, so it stays.
 */
export function keepSavedSubject(saved, subscriptions, fullAccess = false) {
  if (!saved || !(subscriptions || []).length) return true
  return subjectAccess(subscriptions, saved, fullAccess) !== 'none'
}

/** The school year a subject's stage is for: "Year 6" → 6, SACE "Stage 1" → 11, "Stage 2" → 12. */
export function yearFromStage(stage) {
  const year = /year\s*(\d{1,2})/i.exec(stage || '')
  if (year) return Number(year[1])
  const sace = /stage\s*([12])/i.exec(stage || '')
  return sace ? 10 + Number(sace[1]) : null
}
