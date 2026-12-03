import { useEffect, useMemo, useState } from 'react'
import * as api from '../lib/account.js'
import { sfx } from '../lib/sound.js'
import { ADVENT_PAWNS } from '../lib/traque.js'
import { ADVENT_REWARDS, ADVENT_DOORS } from '../lib/advent.js'

function RewardView({ r, big = false }) {
  const pawn = r.pawn && ADVENT_PAWNS.find(p => p.id === r.pawn)
  return (
    <span className={`av-reward ${big ? 'big' : ''}`}>
      {r.topic && <span className="av-r"><b className="av-ico">🎄</b><span>Thème Noël débloqué</span></span>}
      {r.decor && <span className="av-r"><b className="av-ico">❄️</b><span>Décor de Noël pour l'appli</span></span>}
      {r.pawn && <span className="av-r">{pawn ? <img className="av-pawn" src={`/traque/pions/${pawn.id}.webp`} alt="" /> : <b className="av-ico">🎅</b>}<span>{pawn ? `Pion exclusif : ${pawn.name}` : 'Pion de Noël exclusif'}</span></span>}
      {r.lingots && <span className="av-r"><i className="lt-coin" aria-hidden="true" /><span>+{r.lingots} lingots</span></span>}
    </span>
  )
}

export default function Advent({ onBack, onWallet, onUnlocks, decorOn, decorSoon, onDecor, onOpenTopic, state, setState }) {
  const [busy, setBusy] = useState(0)
  const [shown, setShown] = useState(null) // { day, reward }
  const [err, setErr] = useState('')
  useEffect(() => { api.adventState().then(s => { if (s) setState(s) }).catch(() => {}) }, [setState])
  const today = state?.today ?? 0
  const claimed = useMemo(() => new Set(state?.claimed || []), [state])

  const open = async (day) => {
    if (busy || claimed.has(day) || day > today) return
    setBusy(day); setErr('')
    try {
      const r = await api.adventOpen(day)
      sfx.coins?.()
      setState(r.state); onWallet?.(r.wallet); onUnlocks?.(r.unlocks)
      setTimeout(() => setShown({ day, reward: r.reward }), 650)
    } catch (e) {
      setErr(/ouvrable/.test(e?.message) ? 'Patience, cette case n\'est pas encore ouvrable !' : 'Impossible d\'ouvrir la case, réessaie.')
    } finally { setTimeout(() => setBusy(0), 650) }
  }

  return (
    <div className="screen advent">
      <div className="av-snow" aria-hidden="true">{Array.from({ length: 24 }, (_, k) => <i key={k} style={{ '--x': `${(k * 41) % 100}%`, '--d': `${7 + (k % 5)}s`, '--w': `${(k * 0.9) % 7}s`, '--s': `${4 + (k % 4) * 2}px` }} />)}</div>
      <header className="av-head">
        <button className="back" onClick={onBack} aria-label="Retour">‹</button>
        <h2 className="av-title"><img src="/avent/titre.webp" alt="Calendrier de l'Avent" draggable="false" /></h2>
      </header>
      <p className="av-sub">{today > 0 ? <>Une case par jour jusqu'au 24 décembre. Tu as raté un jour ? Les cases passées restent ouvrables.</> : today === 0 ? 'Le calendrier ouvre très bientôt, reviens ce soir !' : 'Le calendrier est terminé. À l\'année prochaine !'}</p>

      <div className="av-board">
        <img className="av-art" src="/avent/fond.webp" alt="" draggable="false" />
        {ADVENT_DOORS.map(([day, x, y, w, h]) => {
          const done = claimed.has(day); const ready = !done && day <= today
          const r = ADVENT_REWARDS[day]
          const piece = { backgroundSize: `${10000 / w}% ${10000 / h}%`, backgroundPosition: `${(x / (100 - w)) * 100}% ${(y / (100 - h)) * 100}%` }
          return (
            <button key={day} style={{ left: `${x}%`, top: `${y}%`, width: `${w}%`, height: `${h}%` }}
              className={`av-cell ${done ? 'done' : ready ? 'ready' : 'locked'} ${day === 24 ? 'big' : ''} ${busy === day ? 'opening' : ''} ${day === today && ready ? 'today' : ''}`}
              onClick={() => open(day)} disabled={!ready || !!busy} aria-label={done ? `Case ${day}, déjà ouverte` : ready ? `Ouvrir la case ${day}` : `Case ${day}, pas encore ouvrable`}>
              <span className="av-inside" aria-hidden={!done}>{done && <RewardView r={r} />}</span>
              <span className="av-door" style={piece}><b>{day}</b>{!ready && !done && <small>🔒</small>}</span>
            </button>
          )
        })}
      </div>
      {err && <p className="av-err">{err}</p>}

      {claimed.has(3) && (
        <label className="toggle av-decor">
          <input type="checkbox" checked={!!decorOn} disabled={decorSoon} onChange={e => onDecor(e.target.checked)} />
          <span>❄️ {decorSoon ? 'Le décor de Noël s\'installe ce soir à 17 h !' : 'Appliquer le décor de Noël à l\'appli'}</span>
        </label>
      )}

      {shown && (
        <div className="av-modal" onClick={() => setShown(null)}>
          <div className="av-card" onClick={e => e.stopPropagation()}>
            <div className="av-day">{shown.day} décembre</div>
            <RewardView r={shown.reward} big />
            {shown.reward.decor && <button className="btn btn-primary wide" onClick={() => { onDecor(true); setShown(null) }}>Appliquer le décor maintenant</button>}
            {shown.reward.topic && <button className="btn btn-primary wide" onClick={() => { setShown(null); onOpenTopic(shown.reward.topic) }}>Jouer au thème Noël</button>}
            <button className="btn btn-secondary wide" onClick={() => setShown(null)}>Super !</button>
          </div>
        </div>
      )}
    </div>
  )
}

// Neige qui tombe sur toute l'appli quand le décor de Noël est appliqué
export function SnowDecor() {
  return <div className="snow-decor" aria-hidden="true">{Array.from({ length: 30 }, (_, k) => <i key={k} style={{ '--x': `${(k * 53) % 100}%`, '--d': `${9 + (k % 6)}s`, '--w': `${(k * 1.3) % 10}s`, '--s': `${3 + (k % 4) * 2}px`, '--o': `${0.4 + (k % 3) * 0.2}` }} />)}</div>
}
