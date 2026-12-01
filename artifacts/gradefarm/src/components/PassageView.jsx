import { THEMES } from '../lib/theme'
import { stimulusHeading, visibleParts, hasFigure } from '../lib/stimulusView'
import TableView from './TableView'
import GraphView from './GraphView'
import DiagramView from './DiagramView'

// A short first line with no closing punctuation (a "?" is fine) is a section heading
// ("Facing New Challenges\nIronically, the vault..."), which would otherwise
// run into the paragraph text.
function splitHeading(para) {
  const lines = para.split('\n')
  const first = lines[0].trim()
  const isHeading = first.length > 0 && first.length <= 70 && !/[.!,;:"'”’)…-]$/.test(first)
  if (!isHeading) return { heading: null, text: para }
  // Some passages wrap headings in Markdown bold.
  return { heading: first.replace(/^\*\*(.+)\*\*$/, '$1'), text: lines.slice(1).join('\n').trim() }
}

/** One text's paragraphs: prose with optional headings; poems, drama and lyrics keep their lines. */
function TextBlock({ body, kind, t }) {
  const keepLines = kind === 'poem' || kind === 'drama' || kind === 'lyrics' || kind === 'debate'
  const isPoem = kind === 'poem'
  const paragraphs = String(body || '').split(/\n\s*\n/).filter(p => p.trim())
  return paragraphs.map((para, i) => {
    const { heading, text } = keepLines ? { heading: null, text: para } : splitHeading(para)
    return (
      <div key={i}>
        {heading && (
          <div style={{ fontSize: 15, fontWeight: 800, color: t.text, margin: i ? '18px 0 6px' : '0 0 6px' }}>{heading}</div>
        )}
        {text && (
          <p style={{
            margin: '0 0 12px', fontSize: 15, lineHeight: 1.75, color: t.text,
            whiteSpace: keepLines ? 'pre-line' : 'normal',
            fontStyle: isPoem ? 'italic' : 'normal',
          }}>
            {text}
          </p>
        )}
      </div>
    )
  })
}

/**
 * The stimulus a unit's questions share: a reading passage or poem, several
 * labelled texts, an image with its credit, or a table, graph or diagram.
 * Shown above the question, or beside it (`fill`) when there is room; scrolls
 * on its own so long passages don't push the answer options off screen.
 * `position` is the question's place in its unit (set_position), which
 * decides whether follow-on information is shown yet.
 */
export default function PassageView({ passage, theme = 'dark', fill = false, position = null }) {
  const parts = visibleParts(passage, position)
  if (!passage || (!passage.body && !parts.length && !passage.image_url && !hasFigure(passage))) return null
  const t = THEMES[theme]
  return (
    <div style={{
      marginBottom: fill ? 0 : 20, borderRadius: fill ? 20 : 12, border: `1px solid ${t.border}`,
      background: fill ? t.bgCard : t.bg, padding: fill ? '24px 28px' : '16px 18px',
      maxHeight: fill ? 'calc(100vh - 200px)' : '55vh', overflowY: 'auto',
      boxShadow: fill ? t.shadowCard : undefined,
    }}>
      <div style={{ fontSize: 11, fontWeight: 800, color: t.textFaint, textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 6 }}>
        {stimulusHeading(passage.kind, parts.length)}
      </div>
      {passage.title && (
        <div style={{ fontSize: fill ? 18 : 16, fontWeight: 800, color: t.text, marginBottom: 10 }}>{passage.title}</div>
      )}
      <TextBlock body={passage.body} kind={passage.kind} t={t} />
      {parts.map((part, i) => (
        <div key={`${part.label}-${i}`} style={{ marginTop: 14 }}>
          <div style={{ fontSize: 14, fontWeight: 800, color: t.text, marginBottom: 6 }}>
            {part.label}{part.title ? ` · ${part.title}` : ''}
          </div>
          <TextBlock body={part.body} kind={part.kind || passage.kind} t={t} />
        </div>
      ))}
      {passage.image_url && (
        <figure style={{ margin: '4px 0 12px' }}>
          <img src={passage.image_url} alt={passage.alt_text || ''} style={{ display: 'block', maxWidth: '100%', margin: '0 auto', borderRadius: 6 }} />
          {passage.credit && (
            <figcaption style={{ marginTop: 6, fontSize: 12, color: t.textFaint, textAlign: 'center' }}>{passage.credit}</figcaption>
          )}
        </figure>
      )}
      {passage.table_data && <TableView table={passage.table_data} theme={theme} />}
      {passage.graph && <GraphView graph={passage.graph} theme={theme} />}
      {passage.diagram && <DiagramView diagram={passage.diagram} theme={theme} />}
    </div>
  )
}
