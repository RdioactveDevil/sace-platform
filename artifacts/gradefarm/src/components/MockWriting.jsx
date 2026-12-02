import { useEffect, useMemo, useState } from 'react'
import { debounceSave } from '../lib/mockSitting'
import { ui, chip, btn } from '../lib/adminUi'

// The Writing sitting: Task A and Task B on one shared clock (held by the
// parent's countdown). Essays save as you type.

const words = (t) => (t.trim() ? t.trim().split(/\s+/).length : 0)

export default function MockWriting({ attempt, tasks, onSave, onSubmit }) {
  const [tab, setTab] = useState('A')
  const [text, setText] = useState({ A: attempt.essays?.A?.text || '', B: attempt.essays?.B?.text || '' })
  const save = useMemo(() => debounceSave((essays) => onSave(essays), 1500), [onSave])
  useEffect(() => () => { save.flush() }, [save])
  const edit = (task, value) => setText(prev => { const next = { ...prev, [task]: value }; save(next); return next })
  const task = tasks.find(t => t.task === tab)
  return (
    <div style={{ maxWidth: 980, margin: '0 auto', padding: 18 }}>
      <div role="tablist" style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
        {['A', 'B'].map(t => <button key={t} type="button" role="tab" aria-selected={tab === t} style={chip(tab === t)} onClick={() => setTab(t)}>Task {t} · {words(text[t])} words</button>)}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18 }}>
        <div style={{ flex: '1 1 340px', ...ui.card, padding: 16, whiteSpace: 'pre-wrap', lineHeight: 1.7, color: 'var(--t-text)', alignSelf: 'flex-start' }}>
          {task ? task.prompt : 'This task is not available.'}
        </div>
        <div style={{ flex: '2 1 420px' }}>
          <textarea aria-label={`Task ${tab} response`} value={text[tab]} onChange={e => edit(tab, e.target.value)} rows={22}
            style={{ ...ui.input, width: '100%', fontSize: 15, lineHeight: 1.6 }} placeholder="Write your response here." />
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 10 }}>
            <span style={ui.hint}>About 30 minutes per task. Your writing saves as you type.</span>
            <button type="button" style={btn('primary')} onClick={async () => { await save.flush(); onSubmit() }}>Submit writing</button>
          </div>
        </div>
      </div>
    </div>
  )
}
