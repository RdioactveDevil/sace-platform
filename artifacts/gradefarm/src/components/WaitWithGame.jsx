import { useMemo, useState } from 'react'
import { Gamepad2 } from 'lucide-react'
import { THEMES } from '../lib/theme'
import { pickBreakGame } from '../lib/engagement'
import { BREAK_GAMES, readLastGame, saveBest, saveLastGame } from './minigames'
import InfinityLoader from './InfinityLoader'
import { waitMessage, READY_COPY } from '../lib/autogen'

// While new questions are being written: the status, an offer of one of the
// break games (no XP, and it doesn't count toward the 30-answer break), and,
// once the questions are ready, a way back to the quiz. A student who isn't
// playing goes straight back when they're ready (the parent handles that);
// one mid-game sees "Your questions are ready" and chooses when to return.
//
// status: 'running' | 'busy' | 'ready' | 'capped' | 'failed'
// message: overrides the waiting copy (VCE/SACE waits are shorter).
export default function WaitWithGame({ theme = 'dark', subject, status = 'running', message, playing, onPlayingChange, onContinue, onLeave }) {
  const t = THEMES[theme] || THEMES.dark
  const game = useMemo(() => pickBreakGame(BREAK_GAMES, readLastGame()), [])
  const [started, setStarted] = useState(false)
  const isPlaying = playing ?? started
  const done = status === 'capped' || status === 'failed'
  const ready = status === 'ready'
  const play = () => { saveLastGame(game.id); setStarted(true); onPlayingChange?.(true) }
  const Game = game.Component
  const btn = (primary) => ({ minHeight: 42, padding: '0 16px', borderRadius: 10, border: primary ? 'none' : `1px solid ${t.border}`, background: primary ? t.purple : 'transparent', color: primary ? '#fff' : t.text, fontWeight: 700, fontSize: 14, cursor: 'pointer' })

  return (
    <div style={{ minHeight: '100%', background: t.bg, color: t.text, display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '24px 16px', gap: 14 }}>
      <div role="status" aria-live="polite" style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 14.5, fontWeight: 600, textAlign: 'center' }}>
        {!done && !ready && <InfinityLoader size={28} label={null} />}
        <span>{ready ? READY_COPY : done ? waitMessage(status) : (message || waitMessage(status))}</span>
      </div>
      {ready && <button type="button" style={btn(true)} onClick={onContinue}>Back to the quiz</button>}
      {done && <button type="button" style={btn(false)} onClick={onLeave}>Back to topics</button>}
      {!done && !isPlaying && (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, marginTop: 8 }}>
          <Gamepad2 size={28} color={t.purple} aria-hidden="true" />
          <span style={{ fontSize: 13.5, color: t.textMuted }}>{game.name} · no XP, just a breather</span>
          {!ready && <button type="button" style={btn(true)} onClick={play}>Play a game while you wait</button>}
        </div>
      )}
      {!done && isPlaying && (
        <div style={{ width: '100%', maxWidth: 520 }}>
          <Game theme={theme} subject={subject} onResult={(score) => saveBest(game, score)} />
        </div>
      )}
    </div>
  )
}
