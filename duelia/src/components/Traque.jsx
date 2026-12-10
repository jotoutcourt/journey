// La Traque du Kraken : salon (invitations, robots, spécialités) puis plateau en direct.
// Le serveur tient tout le jeu ; l'appli l'interroge chaque seconde et anime ce qui change.
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import Avatar from './Avatar.jsx'
import TopicIcon from './TopicIcon.jsx'
import QuestionText from './QuestionText.jsx'
import ConfirmButton from './ConfirmButton.jsx'
import { ResinPawn } from './PawnCollection.jsx'
import * as api from '../lib/account.js'
import { SUPABASE_URL, PUBLIC_KEY } from '../lib/server.js'
import { sfx } from '../lib/sound.js'
import { useGroupVoice } from '../lib/groupVoice.js'
import { BOARDS } from '../lib/traqueBoard.js'
import { SEAT_COLORS, pickGeneral, FREE_PAWNS, ALL_PAWNS, PAWN_PRICE, ITEMS, ITEM_COST, CELL_ICON, CELL_LABEL, buildPool, topicMeta, randomTopics, PAWNS, pawnImg } from '../lib/traque.js'

const errText = (e) => (e?.message || '').replace(/^.*?: /, '') || 'Pas de connexion.'

/* ---------- Invitation reçue ---------- */
export function TraqueInviteBanner({ invite, onAccept, onDecline }) {
  const [busy, setBusy] = useState(false)
  return (
    <div className="sheet-backdrop">
      <div className="sheet invite-sheet" role="alertdialog" aria-labelledby="tq-inv-title">
        <Avatar seed={invite.from.avatar} photo={invite.from.photo} size={80} ring="var(--opp)" />
        <h2 id="tq-inv-title">🐙 {invite.from.name} t'invite à la Chasse au Kraken</h2>
        <p className="sheet-sub">Un jeu de plateau en direct, jusqu'à 4 joueurs : le premier à tuer le Kraken vole son trésor.</p>
        <button className="btn btn-primary wide" disabled={busy} onClick={async () => { setBusy(true); await onAccept(invite); setBusy(false) }}>{busy ? 'Connexion…' : 'Rejoindre'}</button>
        <button className="btn btn-ghost wide" onClick={() => onDecline(invite)}>Pas maintenant</button>
      </div>
    </div>
  )
}

/* ---------- Écran principal ---------- */
export function Traque({ gameId, topics, friends = [], onExit, onWallet }) {
  const [v, setV] = useState(null)
  const [err, setErr] = useState(null)
  const [toast, setToast] = useState(null)
  const verRef = useRef(-1)
  const officials = useMemo(() => topics.filter(t => t.official && t.questions.length >= 30 && !t.questions[0]?.img), [topics])

  useEffect(() => {
    let alive = true, inflight = false
    const poll = async () => {
      if (inflight || document.hidden) return
      inflight = true
      try {
        const nv = await api.getTraque(gameId)
        if (!alive) return
        if (!nv) { setErr('Cette partie n\'existe plus.'); return }
        if (nv.version !== verRef.current || nv.data?.left_ms != null) { verRef.current = nv.version; setV(nv) }
        setErr(null)
      } catch { if (alive) setErr('Connexion perdue… on réessaie.') } finally { inflight = false }
    }
    poll()
    const iv = setInterval(poll, 1000)
    return () => { alive = false; clearInterval(iv) }
  }, [gameId])

  const act = async (fn) => {
    try { const nv = await fn(); if (nv) { verRef.current = nv.version; setV(nv) } }
    catch (e) { setToast(errText(e)); setTimeout(() => setToast(null), 2600) }
  }

  // vocal : ouvert dès le salon et gardé pendant toute la partie (chacun raccroche quand il veut à la fin)
  const [hungUp, setHungUp] = useState(false)
  const meP = v?.players.find(p => p.seat === v.me)
  const peers = v ? v.players.filter(p => p.player_id && p.seat !== v.me && p.status === 'joined').map(p => p.player_id) : []
  const voice = useGroupVoice(gameId, meP?.player_id, peers, !!v && ['lobby', 'playing', 'paused', 'done'].includes(v.status) && !hungUp && !!meP && peers.length > 0)
  const vc = { voice, peers, hungUp, onHangUp: () => setHungUp(true) }

  // fin de partie : le portefeuille se met à jour
  useEffect(() => { if (v?.status === 'done') onWallet?.() }, [v?.status]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!v) return <div className="screen traque center"><div className="spinner" /><p className="muted">{err || 'Plongée vers le Kraken…'}</p></div>
  if (v.status === 'cancelled') return (
    <div className="screen traque center"><p>La partie a été annulée.</p><button className="btn btn-primary" onClick={onExit}>Retour</button></div>
  )
  const skin = applySkin(v.map)
  const body = v.status === 'paused'
    ? <PausedRoom v={v} gameId={gameId} act={act} onExit={onExit} vc={vc} />
    : v.status === 'lobby'
    ? <TraqueLobby v={v} gameId={gameId} officials={officials} topics={topics} friends={friends} act={act} onExit={onExit} onWallet={onWallet} vc={vc} />
    : <TraqueBoard v={v} gameId={gameId} act={act} onExit={onExit} vc={vc} />
  return <div className={`tq-skin-${skin}`}>{body}{toast && <div className="toast" role="status">{toast}</div>}</div>
}

/* ---------- Partie en pause : on attend que tout le monde revienne ---------- */
function PausedRoom({ v, gameId, act, onExit, vc }) {
  const { voice, peers } = vc
  const back = v.back || []
  const humans = v.players.filter(p => p.player_id && p.status === 'joined')
  const meBack = back.includes(v.me)
  const [now] = useState(() => Date.now())
  const days = v.paused_at ? Math.max(0, 7 - Math.floor((now - Date.parse(v.paused_at)) / 86400000)) : 7
  return (
    <div className="screen traque lobby">
      <header className="top">
        <button className="icon-btn" onClick={onExit} aria-label="Plus tard">←</button>
        <h1>Partie en pause</h1>
      </header>
      <p className="tq-pitch">Tour {v.round} · trésor de {v.treasure} lingots. La chasse reprend dès que tout le monde est revenu{days < 7 ? ` (encore ${days} jour${days > 1 ? 's' : ''})` : ''}.</p>
      <ul className="tq-seats">
        {humans.map(p => (
          <li key={p.seat} style={{ '--c': SEAT_COLORS[p.seat] }} className={voice.speaking[p.seat === v.me ? 'me' : p.player_id] ? 'speaking' : ''}>
            <img className="tq-seat-pawn" src={pawnImg(p.pawn, p.seat)} alt="" />
            <div className="tq-seat-txt"><b>{bare(p.name)}{p.seat === v.me ? ' (toi)' : ''}</b>
              <small>{back.includes(p.seat) ? '✅ Prêt à reprendre' : p.seat === v.me ? '⏸️ En pause' : '⏳ Pas encore revenu'} · case {p.pos} · {p.pearls} perles</small></div>
          </li>
        ))}
      </ul>
      {peers.length > 0 && <div className="tq-lobby-voice">
        <button className={`tq-round-btn mic ${voice.mic}`} onClick={voice.toggleMic} disabled={voice.mic === 'asking' || voice.mic === 'unsupported'} aria-label="Micro">
          {{ on: '🎙️', muted: '🔇', asking: '⏳', denied: '🚫', unsupported: '🚫' }[voice.mic] || '🎙️'}</button>
        <span><b>Vocal</b><small>Discutez en attendant les autres.</small></span>
        {voice.needTap && <button className="btn btn-small btn-ghost" onClick={voice.unlock}>🔊 Entendre</button>}
      </div>}
      <div className="tq-dock">
        {!meBack
          ? <button className="kh-play wide" onClick={() => act(() => api.traqueBack(gameId))}>▶️ Je suis prêt à reprendre</button>
          : v.host && back.length < humans.length
          ? <ConfirmButton className="kh-play wide" onConfirm={() => act(() => api.traqueResumeNow(gameId))} confirmLabel="Les absents seront joués par des robots, sûr ?">▶️ Reprendre sans les absents</ConfirmButton>
          : <p className="tq-wait">{back.length < humans.length ? '⏳ La chasse reprend dès que tout le monde est là.' : '▶️ C\'est reparti !'}</p>}
      </div>
    </div>
  )
}

/* ---------- Salon ---------- */
function TraqueLobby({ v, gameId, officials, topics, friends, act, onExit, onWallet, vc }) {
  const { voice, peers } = vc
  // figurines achetées par le joueur (les 4 premières sont offertes)
  const [owned, setOwned] = useState(null)
  const [buying, setBuying] = useState(false)
  const [buyErr, setBuyErr] = useState('')
  const [won, setWon] = useState(null)
  useEffect(() => { api.myPawns().then(r => setOwned(Array.isArray(r) ? r : [])).catch(() => setOwned([])) }, [])
  const hasPawn = (id) => FREE_PAWNS.includes(id) || (owned || []).includes(id)
  const lockedLeft = PAWNS.filter(pw => !hasPawn(pw.id)).length
  async function buy() {
    setBuyErr(''); setBuying(true)
    try {
      const r = await api.buyRandomPawn()
      setOwned(Array.isArray(r?.pawns) ? r.pawns : []); setBuying(false); onWallet?.()
      setWon(PAWNS.find(pw => pw.id === r.pawn) || null)
      await act(() => api.setTraquePawn(gameId, r.pawn).then(() => api.getTraque(gameId)))
    } catch (e) { setBuying(false); setBuyErr(/lingots/.test(e?.message || '') ? 'Pas assez de lingots 😕' : 'Achat impossible, réessaie.') }
  }
  const [picking, setPicking] = useState(false)
  const [inviting, setInviting] = useState(false)
  const [botLevel, setBotLevel] = useState(null)
  const [starting, setStarting] = useState(false)
  const me = v.players.find(p => p.seat === v.me)
  const seats = [0, 1, 2, 3, 4, 5, 6, 7].map(s => v.players.find(p => p.seat === s && p.status !== 'declined'))
  const active = v.players.filter(p => ['joined', 'bot'].includes(p.status))
  const ready = active.length >= 2 && active.every(p => p.topics?.length === 3)

  async function start() {
    setStarting(true)
    // spécialités connues de l'hôte : les siennes et celles des robots (celles des autres joueurs sont secrètes, ils envoient eux-mêmes leurs questions)
    const specs = [...new Set(active.flatMap(p => p.topics.map(t => t.id)).filter(Boolean))]
    const general = pickGeneral(topics, specs)
    const ids = [...new Set([...specs, ...general])]
    const meta = Object.fromEntries(ids.map(id => topics.find(t => t.id === id)).filter(Boolean).map(t => [t.id, topicMeta(t)]))
    await act(() => api.startTraque(gameId, meta, general, buildPool(topics, ids)))
    setStarting(false)
  }

  const myPawn = me?.pawn || PAWNS[v.me % PAWNS.length].id
  const [pawnSheet, setPawnSheet] = useState(false)
  const [seatMenu, setSeatMenu] = useState(false)
  // choix du plateau : réservé aux admins tant que le plateau 2 est en test
  const [admin, setAdmin] = useState(false)
  useEffect(() => { if (v.host) api.amAdmin().then(a => setAdmin(a === true)).catch(() => {}) }, [v.host])
  return (
    <div className="screen traque lobby tq-lobby2">
      <header className="top">
        <QuitButton className="icon-btn" label="←" onQuit={() => { api.leaveTraque(gameId).catch(() => {}); onExit() }} />
        <h1>La Chasse au Kraken</h1>
        <TvButton gameId={gameId} className="icon-btn tq-tv-btn" />
      </header>
      <p className="tq-pitch">De 2 à 8 joueurs : remplissez le trésor pendant les trêves… et soyez le premier à tuer le Kraken pour tout rafler.</p>

      {/* 8 places en carrés */}
      <ul className="tq-seats8">
        {seats.map((p, s) => (
          <li key={s} style={{ '--c': SEAT_COLORS[s] }} className={`${p ? '' : 'empty'} ${p?.player_id && (p.seat === v.me ? voice.speaking.me : voice.speaking[p.player_id]) ? 'speaking' : ''}`}>
            {p ? <>
              {p.bot ? <img className="ts-pawn" src={pawnImg(p.pawn, p.seat)} alt="" /> : <span className="ts-av"><Avatar seed={p.avatar} photo={p.photo} size={40} /><img className="ts-mini" src={pawnImg(p.pawn, p.seat)} alt="" /></span>}
              <b>{p.seat === v.me ? 'Toi' : bare(p.name).split(' ')[0]}</b>
              <small>{p.status === 'invited' ? '⏳ invité' : p.topics?.length === 3 ? (p.bot ? `🤖 ${p.bot}` : '✅ prêt') : '✏️ choisit'}</small>
              {(v.reacts || []).filter(r => r.seat === p.seat).map(r => <span key={r.id} className="tq-react in-seat">{r.e}</span>)}
              {v.host && s !== 0 && <button className="ts-x" aria-label="Retirer" onClick={() => act(() => api.removeTraqueSeat(gameId, s).then(() => api.getTraque(gameId)))}>×</button>}
            </> : v.host
              ? <button className="ts-add" onClick={() => setSeatMenu(true)} aria-label="Ajouter un joueur">+</button>
              : <small className="muted">libre</small>}
          </li>
        ))}
      </ul>

      {/* vocal dès le salon : on discute en attendant le lancement */}
      <div className="tq-lobby-voice compact">
        {peers.length > 0 ? <>
          <button className={`tq-round-btn mic ${voice.mic}`} onClick={voice.toggleMic} disabled={voice.mic === 'asking' || voice.mic === 'unsupported'} aria-label="Micro">
            {{ on: '🎙️', muted: '🔇', asking: '⏳', denied: '🚫', unsupported: '🚫' }[voice.mic] || '🎙️'}</button>
          <span><b>{voice.mic === 'on' ? 'Micro allumé' : voice.mic === 'muted' ? 'Micro coupé' : voice.mic === 'denied' ? 'Micro refusé' : 'Vocal du salon'}</b>
            <small>{voice.mic === 'denied' ? 'Autorise le micro dans les réglages.' : 'Discutez en attendant le lancement.'}</small></span>
          {voice.needTap && <button className="btn btn-small btn-ghost" onClick={voice.unlock}>🔊</button>}
        </> : <span><b>🎙️ Vocal du salon</b><small>Il s'active dès qu'un ami a rejoint.</small></span>}
      </div>

      {v.host && admin && (
        <div className="tq-maps">
          <b>Plateau <small>(test admin)</small></b>
          <div>
            {[['recif', '🐙 Le Récif du Kraken'], ['epave', '🐉 L\'Épave du Léviathan']].map(([id, name]) => (
              <button key={id} className={(v.map || 'recif') === id ? 'on' : ''} onClick={() => act(() => api.setTraqueMap(gameId, id))}>{name}</button>
            ))}
          </div>
        </div>
      )}

      <ReactBar gameId={gameId} inline />
      <h3 className="tq-ready-title">Pour être paré, choisis ton pion et tes spécialités</h3>
      <div className="tq-two">
        <button className="tq-sq" onClick={() => setPawnSheet(true)}>
          <span className="tq-sq-art"><ResinPawn id={myPawn} /></span>
          <b>Mon pion</b><small>{ALL_PAWNS.find(x => x.id === myPawn)?.name}</small>
        </button>
        <button className={`tq-sq ${me?.topics?.length === 3 ? '' : 'todo'}`} onClick={() => setPicking(true)}>
          <span className="tq-sq-art topics">{me?.topics?.length === 3 ? me.topics.map(t => <TopicIcon key={t.id} topic={t} size={42} />) : <em>3</em>}</span>
          <b>Mes spécialités</b><small>{me?.topics?.length === 3 ? me.topics.map(t => t.name).join(' · ') : 'À choisir'}</small>
        </button>
      </div>

      <div className="tq-dock">
        {v.host
          ? <button className="kh-play wide" disabled={!ready || starting} onClick={start}>{starting ? 'Préparation du plateau…' : ready ? '🐙 Lancer la chasse' : active.length < 2 ? 'Ajoute un ami ou un robot' : 'En attente des spécialités…'}</button>
          : <p className="tq-wait">⏳ L'hôte lance la partie dès que tout le monde est prêt.</p>}
      </div>

      {seatMenu && (
        <div className="sheet-backdrop tq-top" onClick={() => setSeatMenu(false)}>
          <div className="sheet" onClick={e => e.stopPropagation()}>
            <h2>Ajouter un joueur</h2>
            <button className="btn btn-gold wide" onClick={() => { setSeatMenu(false); setInviting(true) }}>👥 Inviter un ami</button>
            <button className="btn btn-secondary wide" style={{ marginTop: 8 }} onClick={() => { setSeatMenu(false); setBotLevel('pick') }}>🤖 Ajouter un robot</button>
            <button className="btn btn-ghost wide" onClick={() => setSeatMenu(false)}>Annuler</button>
          </div>
        </div>
      )}
      {pawnSheet && (
        <div className="sheet-backdrop tq-top" onClick={() => setPawnSheet(false)}>
          <div className="sheet tq-pawn-sheet" onClick={e => e.stopPropagation()}>
            <header className="tps-head">
              <h2>Mon pion</h2>
              <small>{ALL_PAWNS.filter(pw => hasPawn(pw.id)).length}/{PAWNS.length + ALL_PAWNS.filter(pw => pw.advent && hasPawn(pw.id)).length} figurines</small>
              <button className="tps-close" onClick={() => setPawnSheet(false)} aria-label="Fermer">✕</button>
            </header>
            <div className="tq-pawn-grid tps-mine">
              {ALL_PAWNS.filter(pw => hasPawn(pw.id)).map(pw => {
                const taken = v.players.find(p => p.pawn === pw.id && p.seat !== v.me && ['joined', 'bot', 'invited'].includes(p.status))
                return (
                  <button key={pw.id} className={`${myPawn === pw.id ? 'on' : ''} ${taken ? 'taken' : ''}`} disabled={!!taken}
                    title={taken ? `Prise par ${taken.name}` : pw.name}
                    onClick={() => act(() => api.setTraquePawn(gameId, pw.id).then(() => api.getTraque(gameId)))}>
                    <img src={pw.img} alt={pw.name} />
                    <small>{taken ? `Pris par ${bare(taken.name)}` : pw.name}</small>
                  </button>
                )
              })}
            </div>
            {owned && lockedLeft > 0 && <div className="tq-pawn-buy on">
              <span className="tq-mystery">🎁</span>
              <span><b>Figurine mystère</b><small>{buyErr || `Une figurine au hasard parmi les ${lockedLeft} que tu n'as pas encore.`}</small></span>
              <button className="btn btn-small btn-gold" disabled={buying} onClick={buy}><i className="lt-coin" aria-hidden="true" /> {PAWN_PRICE}</button>
            </div>}
            {lockedLeft > 0 && <>
              <p className="tps-sub">À découvrir · {lockedLeft}</p>
              <div className="tps-locked" aria-label={`${lockedLeft} figurines à découvrir`}>
                {PAWNS.filter(pw => !hasPawn(pw.id)).map(pw => <img key={pw.id} src={pw.img} alt="" draggable="false" />)}
              </div>
            </>}
          </div>
        </div>
      )}
      {won && <Gumball pawn={won} onClose={() => setWon(null)} />}
      {picking && <TopicPicker officials={officials} initial={me?.topics || []} onCancel={() => setPicking(false)}
        onDone={(list) => { setPicking(false); act(() => api.setTraqueTopics(gameId, list, buildPool(topics, list.map(t => t.id))).then(() => api.getTraque(gameId))) }} />}
      {inviting && (
        <div className="sheet-backdrop" onClick={() => setInviting(false)}>
          <div className="sheet" onClick={e => e.stopPropagation()}>
            <h2>Inviter un ami</h2>
            {friends.length === 0 && <p className="muted">Ajoute d'abord des amis dans l'onglet Amis.</p>}
            <ul className="tq-friends">
              {friends.filter(f => !v.players.some(p => p.player_id === f.player_id && ['invited', 'joined'].includes(p.status))).map(f => (
                <li key={f.player_id}><button onClick={() => { setInviting(false); act(() => api.inviteTraque(gameId, f.player_id).then(() => api.getTraque(gameId))) }}>
                  <Avatar seed={f.avatar} photo={f.photo} size={34} /><span>{f.name}</span>{f.online && <i className="tq-online" />}
                </button></li>
              ))}
            </ul>
            <button className="btn btn-ghost wide" onClick={() => setInviting(false)}>Fermer</button>
          </div>
        </div>
      )}
      {botLevel && (
        <div className="sheet-backdrop" onClick={() => setBotLevel(null)}>
          <div className="sheet" onClick={e => e.stopPropagation()}>
            <h2>🤖 Niveau du robot</h2>
            {[['facile', 'Facile', 'Se trompe souvent (45 % de bonnes réponses)'], ['moyen', 'Moyen', 'Un joueur correct (65 %)'], ['expert', 'Expert', 'Redoutable (85 %)']].map(([k, n, d]) => (
              <button key={k} className="tq-level" onClick={() => { setBotLevel(null); act(() => api.addTraqueBot(gameId, k, randomTopics(officials)).then(() => api.getTraque(gameId))) }}>
                <b>{n}</b><small>{d}</small>
              </button>
            ))}
            <button className="btn btn-ghost wide" onClick={() => setBotLevel(null)}>Annuler</button>
          </div>
        </div>
      )}
    </div>
  )
}

function TopicPicker({ officials, initial, onDone, onCancel }) {
  const [sel, setSel] = useState(initial.map(t => t.id))
  const [q, setQ] = useState('')
  const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  const list = officials.filter(t => !q || norm(t.name).includes(norm(q)))
  const toggle = (id) => setSel(s => s.includes(id) ? s.filter(x => x !== id) : s.length >= 3 ? s : [...s, id])
  return (
    <div className="sheet-backdrop" onClick={onCancel}>
      <div className="sheet tq-picker" onClick={e => e.stopPropagation()}>
        <h2>Choisis 3 spécialités ({sel.length}/3)</h2>
        <input className="search" placeholder="Rechercher un thème…" value={q} onChange={e => setQ(e.target.value)} />
        <div className="tq-pick-grid">
          {list.map(t => (
            <button key={t.id} className={`tq-pick ${sel.includes(t.id) ? 'on' : ''}`} onClick={() => toggle(t.id)}>
              <TopicIcon topic={t} size={34} /><span>{t.name}</span>
            </button>
          ))}
        </div>
        <button className="btn btn-primary wide" disabled={sel.length !== 3} onClick={() => onDone(sel.map(id => topicMeta(officials.find(t => t.id === id))))}>Valider</button>
      </div>
    </div>
  )
}

/* ---------- Plateau ---------- */
function useTicker(ms, deps) {
  const [left, setLeft] = useState(ms)
  useEffect(() => {
    if (ms == null) return
    const end = Date.now() + ms
    const iv = setInterval(() => setLeft(Math.max(0, end - Date.now())), 200)
    return () => clearInterval(iv)
  }, deps) // eslint-disable-line react-hooks/exhaustive-deps
  return ms == null ? null : left
}

function TraqueBoard({ v, gameId, act, onExit, vc, tv = null }) {
  const [bag, setBag] = useState(false)
  const [target, setTarget] = useState(null) // objet en attente d'une cible
  const me = v.players.find(p => p.seat === v.me)
  const turnP = v.players.find(p => p.seat === v.turn)
  const myTurn = v.turn === v.me
  const d = v.data || {}
  const left = useTicker(d.left_ms, [v.version, v.phase, d.idx, d.reveal])
  // annonce en grand quand quelqu'un utilise un objet (vol, ancre, échange, double dé)
  const [flash, setFlash] = useState(null)
  const seenFlash = useRef(null)
  const fl = d.flash
  useEffect(() => {
    if (!fl?.id || seenFlash.current === fl.id) return
    seenFlash.current = fl.id
    setTimeout(() => setFlash(fl), 0)
    setTimeout(() => setFlash(x => (x?.id === fl.id ? null : x)), 4000)
  }, [fl])
  // voix : une connexion vers chaque autre joueur humain encore là
  // la voix reste ouverte après la victoire, pour débriefer : chacun raccroche quand il veut
  const { voice, peers, hungUp, onHangUp } = vc

  // animation des pions : on avance case par case
  const [shown, setShown] = useState(() => Object.fromEntries(v.players.map(p => [p.seat, p.pos])))
  // après un lancer normal : on montre d'abord le dé, il disparaît, puis le pion avance
  // (pareil après le dé du duel : le dé roule, le résultat s'affiche, puis le perdant recule)
  const duelDice = v.phase === 'event' && !!v.data?.fx?.duel
  const rolled = (v.phase === 'show' && (v.data?.dice || []).length > 0) || duelDice
  const diceMs = duelDice ? 2400 : 1300
  const [diceOn, setDiceOn] = useState(false)
  useEffect(() => {
    if (!rolled) return
    setTimeout(() => setDiceOn(true), 0)
    const id = setTimeout(() => setDiceOn(false), diceMs)
    return () => clearTimeout(id)
  }, [v.version, rolled]) // eslint-disable-line react-hooks/exhaustive-deps
  // longueur du trajet (pour le zoom et la vitesse) : lancer normal ou dé du duel
  const dist = v.phase === 'show' && v.data?.to != null ? Math.abs(v.data.to - v.data.from) : duelDice ? (v.data.fx.dice?.[0] || 0) : 0
  const stepMs = dist ? Math.min(360, 3200 / dist) : 260
  useEffect(() => {
    const goal = Object.fromEntries(v.players.map(p => [p.seat, p.pos]))
    // volée de canon : la cible recule après chaque dé (même rythme que l'affichage des dés)
    const vol = v.phase === 'event' ? v.data?.fx?.volley : null
    if (vol?.length) {
      const seat = v.data.fx.seat
      const timers = []
      let t = 0, pos = goal[seat] + vol.reduce((a, b) => a + b, 0)
      const start = pos
      timers.push(setTimeout(() => setShown(cur => ({ ...cur, [seat]: start })), 0))
      vol.forEach(n => {
        t += VOLLEY.roll
        for (let k = 0; k < n; k++) { t += VOLLEY.step; const p = pos - k - 1; timers.push(setTimeout(() => setShown(cur => ({ ...cur, [seat]: Math.max(0, p) })), t)) }
        pos -= n; t += VOLLEY.gap
      })
      timers.push(setTimeout(() => setShown(Object.fromEntries(v.players.map(p => [p.seat, p.pos]))), t + 100))
      return () => timers.forEach(clearTimeout)
    }
    let iv = null
    const go = () => { iv = setInterval(() => {
      setShown(cur => {
        let moved = false
        const next = { ...cur }
        for (const s in goal) {
          const c = next[s] ?? goal[s]
          if (c !== goal[s]) { next[s] = c + Math.sign(goal[s] - c); moved = true }
        }
        if (!moved) clearInterval(iv)
        return moved ? next : cur
      })
    }, stepMs) }
    const wait = setTimeout(go, rolled ? diceMs + 100 : 0)
    return () => { clearTimeout(wait); clearInterval(iv) }
  }, [v.version]) // eslint-disable-line react-hooks/exhaustive-deps

  // un « tok » à chaque case franchie par un pion
  const prevShown = useRef(shown)
  useEffect(() => {
    const before = prevShown.current
    prevShown.current = shown
    if (before !== shown && Object.keys(shown).some(k => before[k] !== undefined && before[k] !== shown[k])) { try { sfx.step?.() } catch { /* son facultatif */ } }
  }, [shown])

  // un petit « pop » quand quelqu'un réagit
  const seenReact = useRef(0)
  const lastReact = (v.reacts || []).slice(-1)[0]
  useEffect(() => {
    if (!lastReact || lastReact.id <= seenReact.current) return
    seenReact.current = lastReact.id
    if (lastReact.seat !== v.me) { try { sfx.click?.() } catch { /* son facultatif */ } }
  }, [lastReact?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // petits sons
  const lastPhase = useRef(null)
  useEffect(() => {
    if (lastPhase.current === v.phase + d.idx + d.reveal) return
    lastPhase.current = v.phase + d.idx + d.reveal
    try {
      if (v.phase === 'show') sfx.dice?.()
      if (v.phase === 'quiz' && d.reveal && !tv) (hitOf(d.ans?.[v.me]?.[d.idx], d.c) ? sfx.good : sfx.bad)?.()
      if (v.phase === 'done') sfx.levelUp?.()
    } catch { /* sons facultatifs */ }
  }, [v.phase, d.idx, d.reveal]) // eslint-disable-line react-hooks/exhaustive-deps

  const topicOf = (id) => v.topics?.[id] || { id, name: id }
  const owners = (id) => v.players.filter(p => p.topics?.some(t => t.id === id)).map(p => p.seat)
  // mode manette : une télé affiche le plateau, le téléphone ne garde que ce qui nous concerne
  const [boardView, setBoardView] = useState(false)
  const pad = !tv && !!v.tv && !boardView && v.phase !== 'done'
  const mineSeat = d.seat === v.me
  const inSeats = (d.seats || []).includes(v.me)
  const useItem = (k) => { if (ITEMS[k].target) { setTarget(k); setBag(false) } else { setBag(false); act(() => api.traqueUse(gameId, k)) } }
  const pauseAsk = v.pause && v.status === 'playing' && (
    (v.pause.yes || []).includes(v.me)
      ? <div className="tq-pause-ask mine">⏸️ Pause proposée · en attente des autres joueurs…</div>
      : <div className="tq-pause-ask">
          <b>⏸️ {bare(v.players.find(p => p.seat === v.pause.by)?.name)} propose de reprendre la partie plus tard</b>
          <small>Tout est sauvegardé, la partie vous attendra 7 jours.</small>
          <span><button className="btn btn-small btn-gold" onClick={() => act(() => api.traquePauseVote(gameId, true))}>D'accord</button>
            <button className="btn btn-small btn-ghost" onClick={() => act(() => api.traquePauseVote(gameId, false))}>On continue</button></span>
        </div>)

  return (
    <div className={`screen traque game ${tv ? 'tv' : ''} ${pad ? 'pad' : ''}`}>
      {/* pas de zoom : la caméra suit simplement le pion qui se déplace, case par case */}
      {!pad && <PathBoard v={v} shown={shown} topicOf={topicOf} owners={owners} zoom={false} anchor={null} />}
      {pad && <Pad v={v} me={me} d={d} left={left} myTurn={myTurn} inSeats={inSeats} gameId={gameId} act={act} vc={vc} onExit={onExit}
        onUse={useItem} onBoard={() => setBoardView(true)} pauseAsk={pauseAsk} />}

      {tv && <TvSide v={v} code={tv} left={left} />}
      {tv && <TvFx v={v} />}
      {!tv && !pad && <>
      {/* HUD du haut : une colonne propre, sans chevauchement */}
      <i className="tq-veil" aria-hidden="true" />
      <div className="tq-hud">
      <div className="tq-hud-top">
        <div className="tq-me-card" style={{ '--c': SEAT_COLORS[v.me] }}>
          <span className="tq-ring"><Avatar seed={me?.avatar} photo={me?.photo} size={38} />{(v.reacts || []).filter(r => r.seat === v.me).map(r => <span key={r.id} className="tq-react hud">{r.e}</span>)}</span>
          <div><b>{me?.name}</b><small><Pearl /> {me?.pearls ?? 0} · case {me?.pos ?? 0}{me?.items?.length ? ` · 🎒 ${me.items.length}` : ''}{me?.bubble ? ' · 🫧' : ''}{me?.ghost ? ' · 👻 fantôme' : ''}</small></div>
        </div>
        <div className="tq-hud-right">
          <div className="tq-treasure" title="Trésor du Kraken"><span><img src={sk('/traque/ico/case-chest.webp')} alt="" /> <b>{v.treasure}</b></span></div>
          {peers.length > 0 && <button className={`tq-round-btn mic ${voice.mic}`} onClick={voice.toggleMic} disabled={voice.mic === 'asking' || voice.mic === 'unsupported'} aria-label="Micro">
            {{ on: '🎙️', muted: '🔇', asking: '⏳', denied: '🚫', unsupported: '🚫' }[voice.mic] || '🎙️'}</button>}
          {v.status === 'playing' && !v.pause && <button className="tq-round-btn" aria-label="Reprendre plus tard" title="Reprendre plus tard"
            disabled={v.phase !== 'roll'} onClick={() => act(() => api.traquePauseAsk(gameId))}>⏸️</button>}
          {v.tv ? <button className="tq-round-btn" onClick={() => setBoardView(false)} aria-label="Mode manette" title="Mode manette">📱</button> : <TvButton gameId={gameId} className="tq-round-btn" />}
          <QuitButton className="tq-round-btn" label="✕" inGame onQuit={() => { api.leaveTraque(gameId).catch(() => {}); onExit() }} />
        </div>
      </div>
      <div className="tq-banner">
        {v.phase === 'haunt' && myTurn ? <><b>👻 À toi de hanter !</b><small>Choisis un joueur : il reculera du résultat du dé{left != null ? ` · ${Math.ceil(left / 1000)} s` : ''}</small></>
          : v.phase === 'haunt' ? <><b>👻 {bare(turnP?.name)} hante le plateau…</b><small>Qui va reculer ?</small></>
          : v.phase === 'aim' ? <><b>💣 Le canon est chargé !</b><small>Qui va prendre le boulet ?</small></>
          : v.phase === 'cannon' ? <><b>💣 Trois canons…</b><small>1, 2 ou 3 boulets ?</small></>
          : v.phase === 'vote' ? <><b>👻 L'équipage fantôme vote</b><small>Avancer ou reculer de 2 cases ?</small></>
          : v.phase === 'roll' && myTurn ? <><b>À toi de jouer !</b><small>Lance le dé pour avancer{left != null ? ` · ${Math.ceil(left / 1000)} s` : ''}</small></>
          : v.phase === 'done' ? <b>Partie terminée</b>
          : <><b style={{ color: SEAT_COLORS[v.turn] }}>{v.phase === 'order' ? 'Qui commence ?' : myTurn ? 'Ton tour' : `Au tour de ${turnP?.name?.replace(/ \((facile|moyen|expert)\)$/, '') || '…'}`}</b><small>{bare((v.log || []).slice(-1)[0]?.t)}</small></>}
      </div>
      <ul className="tq-others">
        {v.players.filter(p => p.status !== 'declined' && p.seat !== v.me).map(p => (
          <li key={p.seat} style={{ '--c': SEAT_COLORS[p.seat] }} className={`${p.seat === v.turn ? 'turn' : ''} ${p.status === 'left' ? 'gone' : ''} ${voice.speaking[p.player_id] ? 'speaking' : ''}`}>
            {p.bot ? <img src={pawnImg(p.pawn, p.seat)} alt="" /> : <Avatar seed={p.avatar} photo={p.photo} size={26} />}
            {(v.reacts || []).filter(r => r.seat === p.seat).map(r => <span key={r.id} className="tq-react hud">{r.e}</span>)}
            <span><b>{p.name.replace(/ \((facile|moyen|expert)\)$/, '')}</b><small><Pearl /> {p.pearls} · {p.pos}{p.skip ? ' ⚓' : ''}{voice.peerMic[p.player_id] ? ' 🎙️' : ''}</small></span>
          </li>
        ))}
      </ul>
      </div>
      {voice.needTap && <button className="link-btn tq-tap" onClick={voice.unlock}>🔊 Touche ici pour entendre les autres</button>}
      {pauseAsk}

      {/* HUD du bas */}
      <div className="tq-hud-bottom">
        <div className="tq-round-card"><img src="/mascotte/pirate.webp" alt="" /><span><b>Tour {v.round}</b><small>{v.players.length} joueurs</small></span></div>
        <ReactBar gameId={gameId} />
        <div className="tq-hud-actions">
          {v.phase === 'roll' && myTurn && <>
            <button className="tq-round-btn bag" onClick={() => setBag(true)} disabled={!me?.items?.length} aria-label="Mon sac"><img src={sk('/traque/ico/case-shop.webp')} alt="" /><i>{me?.items?.length || 0}</i></button>
            <button className="tq-dice-btn" onClick={() => act(() => api.traqueRoll(gameId))}><Die /><b>Lancer le dé</b></button>
          </>}
        </div>
      </div>
      </>}

      {flash && <div className="tq-flash" key={flash.id} onClick={() => setFlash(null)}>
        <Obj k={flash.k} />
        <p>{bare(flash.t).replace(/^\S+ /, '')}{flash.to === v.me && <b>{{ vol: 'On t\'a volé ! 😱', ancre: 'Tu passes ton prochain tour…', echange: 'Ta place a changé !', bouclier: 'Raté, il était protégé ! 😤' }[flash.k]}</b>}</p>
      </div>}

      {/* Moments forts au centre de l'écran */}
      {!pad && v.phase === 'show' && diceOn && (d.dice || []).length > 0 && <div className="tq-center"><div className="tq-dice">{d.dice.map((n, i) => <DieFace key={i} n={n} />)}</div></div>}
      {!pad && v.phase === 'event' && (d.reveal ? <Reveal ids={d.reveal} topicOf={topicOf} /> : d.fx?.order ? null : d.fx?.duel ? (diceOn ? <DuelDice key={d.text} v={v} d={d} /> : null) : d.fx?.volley ? <CannonVolley key={d.text} v={v} d={d} /> : <EventView key={d.text} d={d} />)}
      {(v.phase === 'order' || (v.phase === 'event' && d.fx?.order)) && <OrderRoll key="order" v={v} d={v.phase === 'order' ? d : { ...d, rolls: d.fx.rolls }} done={v.phase !== 'order'} left={left} onRoll={() => act(() => api.traqueOrderRoll(gameId))} />}
      {v.phase === 'haunt' && d.seat === v.me && <Haunt v={v} onPick={(s) => act(() => api.traqueHaunt(gameId, s))} />}
      {v.phase === 'pick' && (!pad || mineSeat) && <Cursed v={v} d={d} left={left} onPick={(i) => act(() => api.traqueCursed(gameId, i))} />}
      {v.phase === 'aim' && (!pad || mineSeat) && <Aim v={v} d={d} left={left} onPick={(s) => act(() => api.traqueAim(gameId, s))} />}
      {v.phase === 'cannon' && (!pad || mineSeat) && <CannonPick v={v} d={d} left={left} onPick={(i) => act(() => api.traqueFire(gameId, i))} />}
      {v.phase === 'vote' && (!pad || !mineSeat) && <CrewVote v={v} d={d} left={left} onVote={(up) => act(() => api.traqueVote(gameId, up))} />}
      {v.phase === 'duelroll' && (!pad || [d.winner, d.loser].includes(v.me)) && <DuelResult key={`${d.winner}-${d.loser}`} v={v} d={d} onRoll={() => act(() => api.traqueRoll(gameId))} />}

      {v.phase === 'intro' && (!pad || inSeats) && <Intro v={v} d={d} left={left} topicOf={topicOf} onReady={() => act(() => api.traqueReady(gameId))} />}
      {v.phase === 'shop' && (!pad || mineSeat) && <Shop v={v} d={d} me={me} left={left} onBuy={(k) => act(() => api.traqueBuy(gameId, k))} onLeave={() => act(() => api.traqueShopLeave(gameId))} />}
      {v.phase === 'quiz' && (!pad || inSeats) && <div className="tq-quiz-wrap"><Quiz v={v} d={d} left={left} me={me} topicOf={topicOf} onAnswer={(i) => act(() => api.traqueAnswer(gameId, d.idx, i))}
        onWrite={(txt) => act(() => api.traqueWrite(gameId, d.idx, txt))}
        onJoker={() => act(() => api.traqueUse(gameId, 'joker'))} /></div>}
      {v.phase === 'done' && <div className="tq-quiz-wrap"><Finale v={v} onExit={onExit} voice={peers.length > 0 && !hungUp ? voice : null} onHangUp={onHangUp} /></div>}

      {bag && <Bag me={me} v={v} onClose={() => setBag(false)}
        onUse={useItem} />}
      {target && (
        <div className="sheet-backdrop" onClick={() => setTarget(null)}>
          <div className="sheet" onClick={e => e.stopPropagation()}>
            <h2><Obj k={target} /> {ITEMS[target].name} : sur qui ?</h2>
            {v.players.filter(p => p.seat !== v.me && ['joined', 'bot', 'left'].includes(p.status)).map(p => (
              <button key={p.seat} className="tq-level" style={{ '--c': SEAT_COLORS[p.seat] }} onClick={() => { const k = target; setTarget(null); act(() => api.traqueUse(gameId, k, p.seat)) }}>
                <b>{p.name}</b><small>case {p.pos} · <Pearl /> {p.pearls}</small>
              </button>
            ))}
            <button className="btn btn-ghost wide" onClick={() => setTarget(null)}>Annuler</button>
          </div>
        </div>
      )}
    </div>
  )
}

// Mode manette (une télé affiche le plateau) : le téléphone garde seulement ce qui nous concerne
function Pad({ v, me, d, left, myTurn, inSeats, gameId, act, vc, onExit, onUse, onBoard, pauseAsk }) {
  const { voice, peers } = vc
  const alive = v.players.filter(p => ['joined', 'bot', 'left'].includes(p.status))
  const rank = [...alive].sort((a, b) => b.pos - a.pos).findIndex(p => p.seat === v.me) + 1
  const name = (s) => (s === v.me ? 'Toi' : bare(v.players.find(p => p.seat === s)?.name))
  const items = me?.items || []
  const canUse = v.phase === 'roll' && myTurn && !me?.ghost
  // petite notif quand un événement nous concerne (l'animation complète est à la télé)
  const [news, setNews] = useState(null)
  const seen = useRef(null)
  const txt = v.phase === 'event' && d.text && !d.fx?.order ? d.text : null
  useEffect(() => {
    if (!txt || seen.current === txt) return
    seen.current = txt
    const me_ = d.fx?.seat === v.me || txt.includes(bare(me?.name) || '\u0000')
    if (!me_) return
    setTimeout(() => setNews(txt), 0)
    const id = setTimeout(() => setNews(n => (n === txt ? null : n)), 4000)
    return () => clearTimeout(id)
  }, [txt]) // eslint-disable-line react-hooks/exhaustive-deps
  let status
  if (v.phase === 'roll' && myTurn) status = (
    <div className="pad-go">
      <button className="tq-dice-btn pad-dice" onClick={() => act(() => api.traqueRoll(gameId))}><Die /><b>Lancer le dé</b></button>
      {left != null && <small>{Math.ceil(left / 1000)} s</small>}
    </div>)
  else if (v.phase === 'quiz' && !inSeats) status = <div className="pad-wait"><b>🧠 {(d.seats || []).map(name).join(' et ')} {(d.seats || []).length > 1 ? 'répondent' : 'répond'}…</b><small>📺 La question est sur la télé</small></div>
  else if (v.phase === 'shop' && d.seat !== v.me) status = <div className="pad-wait"><b>🏪 {name(d.seat)} fait ses courses…</b><small>📺 Regarde la télé</small></div>
  else status = (
    <div className="pad-wait">
      <b style={{ color: SEAT_COLORS[v.turn] }}>{v.phase === 'order' ? 'Qui commence ?' : myTurn ? 'C\'est ton tour' : `Au tour de ${name(v.turn) || '…'}`}</b>
      <small>{bare((v.log || []).slice(-1)[0]?.t) || '📺 Regarde la télé'}</small>
    </div>)
  return (
    <div className="tq-pad">
      <div className="pad-top">
        <span className="pad-tv">📺 Le plateau est sur la télé</span>
        {peers.length > 0 && <button className={`tq-round-btn mic ${voice.mic}`} onClick={voice.toggleMic} disabled={voice.mic === 'asking' || voice.mic === 'unsupported'} aria-label="Micro">
          {{ on: '🎙️', muted: '🔇', asking: '⏳', denied: '🚫', unsupported: '🚫' }[voice.mic] || '🎙️'}</button>}
        {v.status === 'playing' && !v.pause && <button className="tq-round-btn" aria-label="Reprendre plus tard" disabled={v.phase !== 'roll'} onClick={() => act(() => api.traquePauseAsk(gameId))}>⏸️</button>}
        <QuitButton className="tq-round-btn" label="✕" inGame onQuit={() => { api.leaveTraque(gameId).catch(() => {}); onExit() }} />
      </div>
      <div className="pad-me" style={{ '--c': SEAT_COLORS[v.me] }}>
        <img src={pawnImg(me?.pawn, v.me)} alt="" />
        <div>
          <b>{bare(me?.name)}</b>
          <small><Pearl /> {me?.pearls ?? 0} perles · case {me?.pos ?? 0}</small>
          <small>{rank ? `${rank === 1 ? '🥇 1er' : `${rank}e`} sur ${alive.length}` : ''}{me?.skip ? ' · ⚓ passe son tour' : ''}{me?.bubble ? ' · 🫧' : ''}{me?.ghost ? ' · 👻 fantôme' : ''}</small>
        </div>
        <span className="pad-treasure"><img src={sk('/traque/ico/case-chest.webp')} alt="" /><b>{v.treasure}</b></span>
      </div>
      {pauseAsk}
      <div className="pad-status" style={{ '--c': SEAT_COLORS[v.turn] }}>{status}</div>
      {news && <div className="pad-news" key={news}>{bare(news)}</div>}
      <div className="pad-bag">
        <h3>🎒 Mon sac <small>{items.length}/3</small></h3>
        {items.length === 0 && <p className="muted">Vide : arrête-toi à une boutique 🏪</p>}
        {items.map((k, i) => (
          <div key={k + i} className="pad-item">
            <Obj k={k} />
            <span><b>{ITEMS[k]?.name}</b><small>{ITEMS[k]?.desc}</small></span>
            {k === 'joker' ? <small className="muted">en question</small> : ITEMS[k]?.passive ? <small className="muted">auto</small>
              : <button className="btn btn-small btn-gold" disabled={!canUse} onClick={() => onUse(k)}>Utiliser</button>}
          </div>
        ))}
        {items.some(k => k !== 'joker' && !ITEMS[k]?.passive) && !canUse && <small className="muted pad-hint">Utilisable à ton tour, avant de lancer le dé</small>}
      </div>
      <ReactBar gameId={gameId} inline />
      {voice.needTap && <button className="link-btn" onClick={voice.unlock}>🔊 Touche ici pour entendre les autres</button>}
      <button className="link-btn pad-board" onClick={onBoard}>🗺️ Voir le plateau sur mon téléphone</button>
    </div>
  )
}

// Plateau illustré : les cases sont posées sur les emplacements peints de l'image
function PathBoard({ v, shown, topicOf, owners, zoom, anchor }) {
  const ref = useRef(null)
  const touchedAt = useRef(0)
  const B = BOARDS[v.map] || BOARDS.recif
  const last = B.pts.length - 1
  const at = (i) => B.pts[Math.min(last, Math.max(0, i))]
  // taille relative d'une case (plateau peint en perspective) ; les pions suivent plus doucement
  const sc = (i) => B.scale?.[Math.min(last, Math.max(0, i))] ?? 1
  const epave = v.map === 'epave'
  // la caméra suit le pion qui bouge : celui qui lance, le perdant d'un duel, ou la cible d'un événement (canon, vote, courant…)
  const fx = v.phase === 'event' ? v.data?.fx : null
  const followSeat = v.phase === 'duelroll' ? v.data?.loser : fx?.duel ? fx.seat : fx?.move && fx.seat != null ? fx.seat : v.data?.seat ?? v.turn
  // pendant le zoom, la caméra reste fixée au milieu du trajet (mouvement fluide, sans à-coups)
  const followPos = anchor != null ? Math.round(anchor) : shown[followSeat] ?? v.players.find(p => p.seat === followSeat)?.pos ?? 0
  // épave : zoom progressif selon l'endroit suivi, pour que les cases (peintes en perspective) gardent la même taille à l'écran
  // (ancré en haut à gauche, sans animation : il change d'un poil à chaque case, la caméra défile comme sur le récif)
  const depth = epave ? Math.min(1.5, Math.max(0.8, 1 / sc(followPos))) : 1
  // la caméra suit le pion qui bouge, sauf si on vient de faire défiler soi-même
  useEffect(() => {
    const el = ref.current
    if (!el || Date.now() - touchedAt.current < 4000) return
    const track = el.firstChild
    const [x, y] = at(followPos)
    el.scrollTo({ left: Math.max(0, x * track.offsetWidth * depth - el.clientWidth / 2), top: Math.max(0, y * track.offsetHeight * depth - el.clientHeight * 0.55), behavior: touchedAt.current ? 'smooth' : 'auto' })
    if (!touchedAt.current) touchedAt.current = 1
  }, [followPos, followSeat]) // eslint-disable-line react-hooks/exhaustive-deps
  const mark = () => { touchedAt.current = Date.now() }
  // lancer normal : la caméra zoome sur le pion pendant qu'il avance, puis revient à la normale
  const [zx, zy] = anchor != null ? at(Math.round(anchor)) : at(followPos)
  return (
    <div className="tq-path" ref={ref} onTouchStart={mark} onWheel={mark} onPointerDown={mark}>
      <div className={`tq-track ${zoom ? 'zoom' : ''}`} style={{ aspectRatio: B.ratio, backgroundImage: `url(${B.img})`, ...(epave ? { transform: `scale(${depth})`, transformOrigin: '0 0' } : { transformOrigin: `${zx * 100}% ${zy * 100}%` }) }}>
        {/* décor : tentacules qui sortent de l'eau (récif), poisson-lanterne et sirène (épave), requin qui dort à côté de sa case */}
        {epave ? <>
          <img className="tq-deco ep-fish" src="/traque/epave/deco-poisson.webp" alt="" style={{ left: '-4%', top: '55%' }} />
          <img className="tq-deco ep-siren" src="/traque/epave/deco-sirene.webp" alt="" style={{ left: '74%', top: '30%' }} />
        </> : <>
          <img className="tq-deco tent l" src="/traque/deco-tentacule.webp" alt="" style={{ left: '1%', top: '60%' }} />
          <img className="tq-deco tent r" src="/traque/deco-tentacule.webp" alt="" style={{ left: '84%', top: '45%' }} />
        </>}
        {(() => {
          const k = (v.board || []).findIndex(c => c.t === 'shark')
          if (k < 0) return null
          const [x, y] = at(k)
          return <img className="tq-deco shark" src="/traque/requin-dort.webp" alt="" style={{ left: x < 0.5 ? '2%' : '80%', top: `${y * 100 - 2}%` }} />
        })()}
        {v.board.slice(0, B.pts.length).map((c, i) => {
          if (c.t === 'lair') return null
          const [x, y] = at(i)
          const t = c.topic ? topicOf(c.topic) : null
          const own = c.t === 'spec' ? owners(c.topic) : []
          return (
            <Fragment key={i}>
              {/* teinte fondue dans la pierre peinte (garde les reflets et l'ombre de l'illustration) */}
              {c.t !== 'general' && <i className={`tq-tint t-${c.t}`} style={{ left: `${x * 100}%`, top: `${y * 100}%`, '--s': sc(i), '--oc': own.length ? SEAT_COLORS[own[0]] : undefined }} />}
              <div className={`tq-slot t-${c.t}`} style={{ left: `${x * 100}%`, top: `${y * 100}%`, '--s': sc(i), '--oc': own.length ? SEAT_COLORS[own[0]] : undefined }}
                title={c.t === 'spec' || c.t === 'general' ? `${CELL_LABEL[c.t]} · ${t?.name}` : CELL_LABEL[c.t]}>
                {CASE_IMG.has(c.t) ? <img className="tq-cimg" src={epave && c.t === 'chest' ? '/traque/coffre-perles.webp' : sk(`/traque/ico/case-${c.t}.webp`)} alt="" draggable="false" /> : <span className="tq-ico">{CELL_ICON[c.t] ?? '?'}</span>}
                {c.t === 'leak' && <span className="tq-flood" aria-label={`Niveau d'eau ${v.flood?.[i] || 0} sur 3`}>{[0, 1, 2].map(k => <i key={k} className={k < (v.flood?.[i] || 0) ? 'on' : ''} />)}</span>}
                {c.t === 'spec' && t?.icon && <span className="tq-tile-topic">{t.icon}</span>}
              </div>
            </Fragment>
          )
        })}
        {v.players.filter(p => p.status !== 'declined').map((p, _, all) => {
          const pos = shown[p.seat] ?? p.pos
          const [x, y] = at(pos)
          // seul sur sa case : pile au centre
          const mates = all.filter(q => (shown[q.seat] ?? q.pos) === pos)
          const k = mates.findIndex(q => q.seat === p.seat)
          // plusieurs pions sur la même case : simplement côte à côte (un socle d'écart), centrés sur la case
          const off = [(k - (mates.length - 1) / 2) * Math.min(6.4, 30 / mates.length), 0]
          const rs = (v.reacts || []).filter(r => r.seat === p.seat)
          return <Fragment key={p.seat}>{rs.map(r => <span key={r.id} className="tq-react" style={{ left: `${x * 100 + off[0]}%`, top: `${y * 100 + off[1]}%` }}>{r.e}</span>)}<img src={pawnImg(p.pawn, p.seat)} alt="" className={`tq-figure ${p.seat === v.turn ? 'active' : ''} ${p.ghost ? 'ghost' : ''}`}
            style={{ '--c': SEAT_COLORS[p.seat], '--s': sc(pos), left: `${x * 100 + off[0] * sc(pos)}%`, top: `${y * 100 + off[1]}%` }} /></Fragment>
        })}
      </div>
    </div>
  )
}

// Cadre illustré (coraux, bulles) : titre dans la plaque du haut, contenu au centre, bouton dans la plaque du bas
// Dé en relief (faces à points)
const TITLE_IMG = { duel: '/traque/titre-duel.webp', truce: '/traque/titre-treve.webp', final: '/traque/titre-final2.webp' }
const titleImg = (k) => (SKINS.cur === 'epave' && k === 'final' ? null : TITLE_IMG[k] && sk(TITLE_IMG[k]))
const bare = (s) => (s || '').replace(/ \((facile|moyen|expert)\)/g, '')
// Habillage du plateau en cours (images propres à l'épave quand elles existent)
const SKINS = { cur: 'recif' }
const applySkin = (map) => { SKINS.cur = map === 'epave' ? 'epave' : 'recif'; return SKINS.cur }
const EPAVE_IMG = new Set(['ico/case-cannon', 'ico/case-chest', 'ico/case-crew', 'ico/case-current', 'ico/case-general', 'ico/case-hatch', 'ico/case-hold', 'ico/case-leak',
  'ico/case-shop', 'ico/case-shortcut', 'ico/case-spec', 'ico/case-tentacle', 'ico/case-truce', 'ico/obj-ancre', 'ico/obj-double', 'ico/obj-echange', 'ico/obj-joker', 'ico/obj-vol',
  'ico/case-grapple', 'ico/case-rum', 'ico/case-anchor', 'ico/case-mutiny', 'ico/case-siren', 'ico/case-lantern',
  'titre-victoire', 'titre-coffre-maudit', 'titre-themes', 'titre-duel', 'titre-treve', 'cadre-duel', 'cadre-boutique', 'cadre-question'])
const sk = (path) => {
  if (SKINS.cur !== 'epave') return path
  const k = path.replace(/^\/traque\//, '').replace(/\.webp$/, '')
  if (k === 'ico/case-cargo') return '/traque/epave/ico/case-chest.webp'
  return EPAVE_IMG.has(k) ? `/traque/epave/${k}.webp` : path
}
const Pearl = () => <img className="tq-pearl" src="/traque/perle.webp" alt="perles" />

// Résultat du dé : la face vierge illustrée + les points
const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] }
function DieFace({ n }) {
  return <span className="tq-dieface" aria-label={`Dé : ${n}`}>{Array.from({ length: 9 }, (_, i) => <i key={i} className={PIPS[n]?.includes(i) ? 'on' : ''} />)}</span>
}

function Die() {
  return <img className="tq-die-img" src="/traque/de.webp" alt="" draggable="false" />
}
const CASE_IMG = new Set(['general', 'spec', 'truce', 'chest', 'current', 'tentacle', 'shortcut', 'shop', 'crab', 'bubble', 'cursed', 'puffer', 'whirl', 'shark', 'cannon', 'hatch', 'hold', 'crew', 'leak', 'cargo', 'grapple', 'rum', 'anchor', 'mutiny', 'siren', 'lantern'])
const OBJ_IMG = ['double', 'ancre', 'joker', 'vol', 'echange', 'bouclier']
const Obj = ({ k }) => OBJ_IMG.includes(k) ? <img className="tq-obj" src={sk(`/traque/ico/obj-${k}.webp`)} alt="" draggable="false" /> : <span className="tq-obj tq-obj-emo">{ITEMS[k]?.icon || '❔'}</span>

function Frame({ img = '/traque/cadre-duel.webp', title, children, cta, onClose, className = '', badge, hero }) {
  return (
    <div className={`tq-frame ${className}`}>
      <div className="tq-frame-in">{children}</div>
      <img className="tq-frame-img" src={sk(img)} alt="" draggable="false" />
      {badge && <img className="tq-frame-badge" src={sk(badge)} alt="" draggable="false" />}
      {hero && <div className="tq-frame-hero">{hero}</div>}
      {title && <div className="tq-frame-title">{title}</div>}
      {cta && <div className="tq-frame-cta">{cta}</div>}
      <button className="tq-frame-x" onClick={onClose} aria-label="Fermer" />
    </div>
  )
}

function Intro(props) {
  if (props.d.kind === 'duel') return <DuelIntro {...props} />
  return <IntroFrame {...props} />
}

// Annonce de duel : éclair, tonnerre, les deux figurines en grand face à face
function DuelIntro({ v, d, left, topicOf, onReady }) {
  const t = topicOf(d.topic)
  const [a, b] = (d.seats || []).map(s => v.players.find(p => p.seat === s))
  const ready = d.ready || []
  const mine = d.seats?.includes(v.me)
  useEffect(() => { const id = setTimeout(() => { try { sfx.thunder?.() } catch { /* son facultatif */ } }, 250); return () => clearTimeout(id) }, [])
  const side = (p, cls) => p && (
    <div className={`dz-side ${cls}`} style={{ '--c': SEAT_COLORS[p.seat] }}>
      <ResinPawn id={p.pawn || PAWNS[p.seat % PAWNS.length].id} />
      <b>{p.seat === v.me ? 'Toi' : bare(p.name)}{ready.includes(p.seat) || p.bot ? ' ✓' : ''}</b>
    </div>
  )
  return (
    <div className="tq-center dz">
      <i className="dz-flash" />
      <svg className="dz-bolt" viewBox="0 0 60 140" aria-hidden="true"><path d="M38 0 8 78h20L14 140 52 52H32L46 0z" /></svg>
      <img className="dz-title" src={sk('/traque/titre-duel.webp')} alt="Duel !" />
      <div className="dz-topic"><TopicIcon topic={t} size={30} /> {t.name}</div>
      <div className="dz-arena">{side(a, 'l')}<span className="dz-vs">VS</span>{side(b, 'r')}</div>
      <p className="dz-rule">{d.count} questions · le perdant recule</p>
      {mine && !ready.includes(v.me)
        ? <button className="kh-play dz-go" onClick={onReady}>Je suis prêt ! ⚡{left != null ? ` ${Math.ceil(left / 1000)} s` : ''}</button>
        : <p className="dz-wait">{mine ? 'En attente de l\'adversaire…' : 'Tu regardes le duel'}{left != null ? ` · ${Math.ceil(left / 1000)} s` : ''}</p>}
    </div>
  )
}

function IntroFrame({ v, d, left, topicOf, onReady }) {
  const t = topicOf(d.topic)
  const who = (d.seats || []).map(s => v.players.find(p => p.seat === s)).filter(Boolean)
  const mine = d.seats?.includes(v.me)
  const ready = d.ready || []
  const reason = d.ctx?.reason
  const info = d.kind === 'duel' ? ['⚔️', 'Duel !', `${d.count} questions · le perdant recule`]
    : d.kind === 'truce' ? ['🤝', 'Trêve !', `${d.count} questions ensemble · on remplit le trésor`]
    : d.kind === 'boarding' ? ['🏴‍☠️', 'Abordage !', `${d.count} questions pour tout le monde · chaque erreur laisse 1 lingot aux pirates`]
    : d.kind === 'final' && d.ctx?.boss === 'leviathan' ? ['🐉', 'Le Léviathan !', 'Crève ses 3 yeux : une bonne réponse en crève un, une erreur en rouvre un']
    : d.kind === 'final' ? ['🐙', 'Combat final !', '4 bonnes réponses sur 5 pour tuer le Kraken']
    : reason === 'own' ? ['⭐', 'Ta spécialité !', 'Réussis : +3 cases et +3 perles']
    : reason === 'shortcut' ? ['🚪', 'Raccourci !', 'Réussis : tu sautes 5 cases']
    : reason === 'shark' ? ['🦈', 'Le requin !', '2 questions de survie : une seule bonne réponse suffit pour lui échapper']
    : ['❓', 'Question !', 'Juste : +2 perles · faux : -1 case']
  const [nope, setNope] = useState(false)
  return (
    <div className="tq-center dim">
      <div className="tq-intro-stack">
      {titleImg(d.kind) && <img className="tq-title-img" src={titleImg(d.kind)} alt={info[1]} />}
      <Frame className={`k-${d.kind} ${d.kind === 'solo' ? 'solo' : ''}`} title={d.kind === 'solo' ? null : titleImg(d.kind) ? t.name : info[1]}
        hero={d.kind === 'solo' && who[0] ? <ResinPawn id={who[0].pawn || PAWNS[who[0].seat % PAWNS.length].id} className="tq-hero" /> : null}
        badge={d.kind !== 'solo' ? null : reason === 'shark' ? '/traque/requin-attaque.webp' : sk(`/traque/ico/case-${reason === 'own' ? 'spec' : reason === 'shortcut' ? 'shortcut' : 'general'}.webp`)}
        onClose={() => { setNope(true); setTimeout(() => setNope(false), 2200) }}
        cta={mine && !ready.includes(v.me)
          ? <button onClick={onReady}>Je suis prêt ! ⚡{left != null ? ` ${Math.ceil(left / 1000)} s` : ''}</button>
          : <span>{mine ? 'En attente des autres…' : 'Tu regardes'}{left != null ? ` · ${Math.ceil(left / 1000)} s` : ''}</span>}>
        {!titleImg(d.kind) && <div className={`tq-intro-topic ${d.kind === 'solo' ? 'big' : ''}`}><TopicIcon topic={t} size={d.kind === 'solo' ? 40 : 22} /> {t.name}</div>}
        {d.kind !== 'solo' && <div className={`tq-intro-who n${who.length}`}>
          {who.map((p, i) => <span key={p.seat} style={{ '--c': SEAT_COLORS[p.seat] }} className={ready.includes(p.seat) || p.bot ? 'ok' : ''}>
            {i > 0 && d.kind === 'duel' && <em>VS</em>}
            <img src={pawnImg(p.pawn, p.seat)} alt="" /><small>{p.seat === v.me ? 'Toi' : p.name.replace(/ \((facile|moyen|expert)\)$/, '').split(' ')[0]}{ready.includes(p.seat) || p.bot ? ' ✓' : ''}</small>
          </span>)}
        </div>}
        <p className="tq-intro-txt">{info[2]}</p>
        {nope && <p className="tq-nope">On ne fuit pas le Kraken 😈</p>}
      </Frame>
      </div>
    </div>
  )
}

// réponse écrite : 10 + n = bonne réponse écrite, 20 = mauvaise réponse écrite
const chOf = (a) => (Array.isArray(a) ? a[0] : null)
const hitOf = (a, c) => { const x = chOf(a); return x != null && x >= 0 && x < 20 && x % 10 === c }
const wroteOf = (a) => chOf(a) >= 10
// coups portés : une bonne réponse écrite compte double
const hitPts = (a, c) => (hitOf(a, c) ? (wroteOf(a) ? 2 : 1) : 0)

function Quiz({ v, d, left, me, topicOf, onAnswer, onWrite, onJoker }) {
  // combat final : on compte les coups portés au Kraken (4 bonnes réponses pour le tuer)
  const [hitMap, setHitMap] = useState({})
  const hero = d.seats?.[0]
  const hitNow = d.kind === 'final' && d.reveal ? hitPts(d.ans?.[hero]?.[d.idx], d.c) : 0
  const hits = Object.entries(hitMap).filter(([k]) => Number(k) !== d.idx).reduce((n, [, x]) => n + (Number(x) || 0), 0) + hitNow
  // trêve : lingots gagnés sur cette question (1 par bonne réponse, +2 si tout le monde a juste)
  const goldNow = d.kind === 'truce' && d.reveal ? (() => { const ok = (d.seats || []).filter(s => hitOf(d.ans?.[s]?.[d.idx], d.c)).length; return ok + (ok === (d.seats || []).length && ok > 0 ? 2 : 0) })() : 0
  useEffect(() => {
    if (!d.reveal) return
    try {
      if (d.kind === 'truce' && goldNow > 0) sfx.coins?.(Math.min(10, goldNow + 2))
      if (d.kind === 'final' && hitNow) sfx.hit?.()
    } catch { /* son facultatif */ }
    if (d.kind === 'final') setTimeout(() => setHitMap(m => ({ ...m, [d.idx]: hitNow })), 0)
  }, [d.reveal, d.idx]) // eslint-disable-line react-hooks/exhaustive-deps
  const mine = d.ans?.[v.me]?.[d.idx]
  const inIt = d.seats?.includes(v.me)
  const picked = chOf(mine)
  const wrote = picked != null && picked >= 10
  const shown = wrote ? null : picked
  // « J'écris la réponse » ou « Voir 4 réponses » : 3 s pour choisir, sinon les 4 réponses s'affichent
  const qk = `${d.topic}-${d.idx}-${d.q}`
  const [mode, setMode] = useState({ k: null, m: 'ask' })
  const m = mode.k === qk ? mode.m : 'ask'
  const [typed, setTyped] = useState({ k: null, t: '' })
  const txt = typed.k === qk ? typed.t : ''
  const writeRef = useRef(null)
  const canWrite = !!d.write && inIt && !d.reveal && picked == null
  useEffect(() => {
    if (!canWrite || m !== 'ask') return
    const id = setTimeout(() => setMode({ k: qk, m: 'opts' }), 3000)
    return () => clearTimeout(id)
  }, [canWrite, m, qk])
  const hideOpts = canWrite && m !== 'opts'
  const [sentText, setSentText] = useState({})
  const sendWrite = (e) => {
    e?.preventDefault()
    const t = txt.trim()
    if (!t) return
    setSentText(x => ({ ...x, [qk]: t }))
    onWrite(t)
  }
  const total = d.hard ? 9000 : 12000
  const boss = d.kind === 'final' && d.ctx?.boss === 'leviathan'
  // Léviathan : 3 yeux ; bonne réponse = un œil crevé (deux si écrite), erreur = un œil qui se rouvre
  const eyes = boss ? [...Object.entries(hitMap).filter(([k]) => Number(k) !== d.idx).sort((a, b) => a[0] - b[0]).map(([, x]) => Number(x) || 0), ...(d.reveal ? [hitNow] : [])]
    .reduce((e, ok) => (e === 0 ? 0 : ok ? Math.max(0, e - ok) : Math.min(3, e + 1)), 3) : 3
  const lostNow = d.kind === 'boarding' && d.reveal ? (d.seats || []).filter(s => !hitOf(d.ans?.[s]?.[d.idx], d.c)).length : 0
  const label = { solo: d.ctx?.reason === 'own' ? '⭐ Ta spécialité' : d.ctx?.reason === 'shortcut' ? '🚪 Raccourci' : d.ctx?.reason === 'shark' ? '🦈 Survie' : '❓ Question', duel: '⚔️ Duel', truce: '🤝 Trêve : remplissez le trésor !', boarding: '🏴‍☠️ Abordage : défendez le trésor !', final: boss ? '🐉 Le Léviathan' : '🐙 Combat final' }[d.kind]
  const nameOf = (s) => (s === v.me ? 'Toi' : bare(v.players.find(p => p.seat === s)?.name))
  const who = d.seats?.map(nameOf).join(' vs ')
  const t = topicOf(d.topic)
  // à la révélation : qui a écrit quoi
  const writers = d.reveal ? (d.seats || []).filter(s => wroteOf(d.ans?.[s]?.[d.idx])) : []
  return (
    <div className={`tq-quiz k-${d.kind}`}>
      {d.kind === 'final' && (boss ? <LeviathanEyes n={eyes} /> : <KrakenHP hp={Math.max(0, 4 - hits)} />)}
      {lostNow > 0 && <div className="tq-stolen">🏴‍☠️ −{lostNow} lingots</div>}
      {d.kind === 'truce' && d.reveal && goldNow > 0 && <GoldRain key={d.idx} n={goldNow} />}
      <div className="tq-quiz-head">
        <span>{label}{d.count > 1 ? ` · ${d.idx + 1}/${d.count}` : ''}</span>
        <small><TopicIcon topic={t} size={16} /> {t.name}</small>
        {(d.kind === 'duel' || !inIt) && <small className="tq-quiz-who">{who}</small>}
      </div>
      {!d.reveal && left != null && <div className="tq-timer"><i style={{ width: `${Math.min(100, (left / total) * 100)}%` }} /></div>}
      <p className="tq-q"><QuestionText text={d.q} reveal={!!d.reveal} /></p>
      {writers.map(s => {
        const ok = hitOf(d.ans?.[s]?.[d.idx], d.c)
        const said = d.typed?.[`${s}:${d.idx}`] || (s === v.me ? sentText[qk] : null)
        return <p key={s} className={`cash-msg tq-wmsg ${ok ? '' : 'ko'}`}>✍️ {s === v.me ? 'Tu as' : `${nameOf(s)} a`} écrit{said ? ` « ${said} »` : ' la réponse'} {ok ? (d.kind === 'final' ? '✅ coup double !' : '✅ gains doublés !') : '❌'}</p>
      })}
      {canWrite && m === 'ask' && (
        <div className="cash-ask tq-cash">
          <i className="cash-timer" />
          <button className="cash-btn cash" onClick={() => { flushSync(() => setMode({ k: qk, m: 'write' })); writeRef.current?.focus() /* même geste : le clavier s'ouvre sur iPhone */ }}><b>✍️ J'écris la réponse</b><small>{d.kind === 'final' ? 'Coup double' : 'Gains doublés'}</small></button>
          <button className="cash-btn carre" onClick={() => setMode({ k: qk, m: 'opts' })}><b>👀 Voir 4 réponses</b><small>Gains normaux</small></button>
        </div>
      )}
      {canWrite && m === 'write' && (
        <form className="cash-form tq-cash" onSubmit={sendWrite}>
          <input ref={writeRef} value={txt} onChange={e => setTyped({ k: qk, t: e.target.value })} placeholder="Ta réponse…" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} maxLength={40} enterKeyHint="send" />
          <button type="submit" disabled={!txt.trim()}>OK</button>
        </form>
      )}
      {wrote && !d.reveal && <p className="cash-msg tq-wmsg">✍️ Réponse envoyée{sentText[qk] ? ` : « ${sentText[qk]} »` : ''}</p>}
      {!hideOpts && (
        <div className="tq-opts">
          {(d.o || []).map((o, i) => {
            const removed = d.removed?.includes(i)
            const cls = d.reveal ? (i === d.c ? 'good' : i === shown ? 'bad' : '') : i === shown ? 'picked' : ''
            const pickers = d.reveal ? d.seats.filter(s => { const x = chOf(d.ans?.[s]?.[d.idx]); return x != null && x >= 0 && x < 20 && x % 10 === i }) : []
            return (
              <button key={i} className={`tq-opt ${cls}`} disabled={!inIt || d.reveal || picked != null || removed} style={removed ? { opacity: 0.25 } : undefined} onClick={() => onAnswer(i)}>
                {o}
                {pickers.length > 0 && <span className="tq-pickers">{pickers.map(s => <i key={s} style={{ background: SEAT_COLORS[s] }} />)}</span>}
              </button>
            )
          })}
        </div>
      )}
      <div className="tq-quiz-foot">
        {inIt && !d.reveal && picked == null && !hideOpts && !['truce', 'boarding'].includes(d.kind) && me?.items?.includes('joker') && !d.removed && <button className="btn btn-small btn-secondary" onClick={onJoker}><Obj k="joker" /> Joker 50/50</button>}
        {!d.reveal && <span className="tq-answered">{d.seats.map(s => <i key={s} title={v.players.find(p => p.seat === s)?.name} className={d.ans?.[s]?.[d.idx] ? 'ok' : ''} style={{ '--c': SEAT_COLORS[s] }} />)}</span>}
        {!inIt && !d.reveal && <small className="muted">Tu regardes…</small>}
      </div>
    </div>
  )
}

function Bag({ me, v, onClose, onUse }) {
  const mine = [...new Set(me?.items || [])]
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet tq-bag" onClick={e => e.stopPropagation()}>
        <h2><img className="tq-obj" src={sk('/traque/ico/case-shop.webp')} alt="" /> Mon sac · <Pearl /> {me?.pearls} perles</h2>
        <p className="sheet-sub">Les objets s'achètent dans les boutiques 🏪 du plateau. Utilise-les avant de lancer le dé (le joker, pendant une question).</p>
        <ul>
          {mine.length === 0 && <li><span className="tq-it-ico">🫙</span><div><b>Sac vide</b><small>Arrête-toi à une boutique pour acheter des objets.</small></div><span /></li>}
          {mine.map(k => {
            const it = ITEMS[k]
            const have = (me?.items || []).filter(x => x === k).length
            return (
              <li key={k}>
                <span className="tq-it-ico"><Obj k={k} /></span>
                <div><b>{it.name}{have > 1 ? ` ×${have}` : ''}</b><small>{it.desc}</small></div>
                <div className="tq-it-btns">
                  {k !== 'joker' && !ITEMS[k]?.passive && !me?.ghost && v.phase === 'roll' && v.turn === v.me ? <button className="btn btn-small btn-gold" onClick={() => onUse(k)}>Utiliser</button> : <small className="muted">{k === 'joker' ? 'en question' : ITEMS[k]?.passive ? 'automatique' : ''}</small>}
                </div>
              </li>
            )
          })}
        </ul>
        <button className="btn btn-ghost wide" onClick={onClose}>Fermer</button>
      </div>
    </div>
  )
}

function Shop({ v, d, me, left, onBuy, onLeave }) {
  const cell = v.board[d.cell] || {}
  // achat réussi : un nouvel objet est apparu dans le sac → bulle de confirmation et bruit de caisse
  const [got, setGot] = useState(null)
  const prevItems = useRef(me?.items || [])
  const items = me?.items
  useEffect(() => {
    const before = prevItems.current, now = items || []
    prevItems.current = now
    if (d.seat !== v.me || now.length <= before.length) return
    const k = now.find((x, i) => now.filter(y => y === x).length > before.filter(y => y === x).length && now.indexOf(x) === i) || now[now.length - 1]
    try { sfx.cash?.() } catch { /* son facultatif */ }
    setTimeout(() => setGot(k), 0)
    const id = setTimeout(() => setGot(null), 2200)
    return () => clearTimeout(id)
  }, [items]) // eslint-disable-line react-hooks/exhaustive-deps
  const mine = d.seat === v.me
  const who = v.players.find(p => p.seat === d.seat)
  const price = (k) => { const base = ITEM_COST[k] + (cell.k || 0); return d.discount ? Math.ceil(base / 2) : base }
  return (
    <div className="tq-center dim">
      <Frame img="/traque/cadre-boutique.webp" className="shop" title="Boutique" onClose={mine ? onLeave : () => {}}
        cta={mine ? <button onClick={onLeave}>{d.rest > 0 ? `Continuer · ${d.rest} case${d.rest > 1 ? 's' : ''}` : 'Fermer'}</button> : <span>{who?.name} fait ses courses…</span>}>
        <p className="tq-shop-info">{mine ? <><Pearl /> <b>{me?.pearls}</b> perles · sac {me?.items?.length || 0}/3</> : `${who?.name} choisit`}{left != null ? ` · ${Math.ceil(left / 1000)} s` : ''}</p>
        {d.discount && mine && <p className="tq-shop-promo">🎯 Pile dessus : 1er achat à moitié prix !</p>}
        {got && <div className="tq-shop-got" key={got + (me?.items?.length || 0)}><Obj k={got} /><b>{ITEMS[got]?.name} ajouté à ton sac !</b></div>}
        <div className="tq-shop-grid">
          {(cell.items || []).map(k => (
            <div key={k} className="tq-shop-card">
              <b>{ITEMS[k].name}</b>
              <span className="tq-shop-ico"><Obj k={k} /></span>
              <small>{ITEMS[k].desc}</small>
              <button disabled={!mine || (me?.pearls || 0) < price(k) || (me?.items?.length || 0) >= 3} onClick={() => onBuy(k)}><Pearl /> {price(k)}</button>
            </div>
          ))}
        </div>
      </Frame>
    </div>
  )
}

// Événement : animation illustrée (si on en a une) au-dessus de la plaque de texte
const CHEST_OPEN = { pearls: '/traque/coffre-perles.webp', item: '/traque/coffre-objet.webp', tentacle: '/traque/coffre-tentacule.webp' }
function eventAnim(d) {
  const fx = d.fx || {}
  if (fx.crab) return ['/traque/anim/crabe.webp', 'anim']
  if (fx.whirl) return ['/traque/anim/tourbillon.webp', 'anim']
  if (fx.puffer) return ['/traque/anim/poisson.webp', 'anim']
  if (fx.cursed != null && fx.box) return [CHEST_OPEN[fx.box[fx.cursed]], 'still']
  if (fx.shark === 'eaten') return ['/traque/requin-attaque.webp', 'still shark']
  if (fx.shark === 'escape' || fx.harpon) return ['/traque/requin-boude.webp', 'still shark']
  if ((d.text || '').startsWith('🌊')) return ['/traque/anim/courant.webp', 'wave']
  // épave : l'icône de la case s'affiche en grand
  if (fx.cannon) return ['/traque/epave/ico/case-cannon.webp', 'still ep boom']
  if (fx.hatch) return ['/traque/epave/ico/case-hatch.webp', `still ep ${fx.move > 0 ? 'up' : 'down'}`]
  if (fx.hold != null) return ['/traque/epave/ico/case-hold.webp', `still ep ${fx.hold ? 'open' : 'shake'}`]
  if (fx.crew) return ['/traque/epave/ico/case-crew.webp', 'still ep ghost']
  if (fx.leak != null) return ['/traque/epave/ico/case-leak.webp', 'still ep shake']
  if (fx.stolen != null) return ['/traque/epave/ico/case-chest.webp', 'still ep shake']
  if (fx.cargo) return ['/traque/epave/ico/case-chest.webp', 'still ep open']
  if (fx.rum) return ['/traque/epave/ico/case-rum.webp', 'still ep shake']
  if (fx.anchor) return ['/traque/epave/ico/case-anchor.webp', 'still ep down']
  if (fx.mutiny) return ['/traque/epave/ico/case-mutiny.webp', 'still ep spin']
  if (fx.siren != null) return ['/traque/epave/ico/case-siren.webp', 'still ep ghost']
  if (fx.lantern === false) return ['/traque/epave/ico/case-lantern.webp', 'still ep ghost']
  if (fx.grapple === false) return ['/traque/epave/ico/case-grapple.webp', 'still ep shake']
  return null
}
function EventView({ d }) {
  const [t0] = useState(() => Date.now())
  const a = eventAnim(d)
  const regen = (d.text || '').includes('Kraken recrache')
  // raté sur sa propre spécialité : le Kraken se moque
  const mock = (d.text || '').startsWith('😬')
  useEffect(() => {
    try {
      if (d.fx?.gold > 0) sfx.coins?.(10); if (regen) setTimeout(() => sfx.heal?.(), 300); if (mock) setTimeout(() => sfx.laugh?.(), 250)
      if (d.fx?.cannon) { sfx.thunder?.(); setTimeout(() => sfx.punch?.(), 350) }
      if (d.fx?.hold) sfx.coins?.(10)
      if (d.fx?.stolen > 0) sfx.laugh?.()
    } catch { /* son facultatif */ }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="tq-center">
      {a?.[1] === 'wave' && <img className="tq-ev-wave" src={`${a[0]}?t=${t0}`} alt="" />}
      {d.fx?.gold > 0 && <GoldRain n={d.fx.gold} big />}
      <div className="tq-ev-stack">
        {regen && <KrakenHP hp={4} regen />}
        {mock && <div className="tq-mock"><img src="/mascotte/victoire.webp" alt="" /><span>Haha, nulos !</span></div>}
        {a && a[1] !== 'wave' && <img className={`tq-ev-anim ${a[1]}`} src={a[1] === 'anim' ? `${a[0]}?t=${t0}` : a[0]} alt="" />}
        <p className="tq-event">{d.text}</p>
      </div>
    </div>
  )
}

// Figurine mystère : distributeur de boules, la capsule tombe, s'ouvre… et révèle la figurine
const CAPS = ['#ff6fb5', '#7fd4ff', '#ffe066', '#b18cff', '#7dffb0', '#ff9f5a']
function Gumball({ pawn, onClose }) {
  const [balls] = useState(() => Array.from({ length: 16 }, (_, i) => ({ x: 8 + (i % 4) * 22 + Math.random() * 6, y: 10 + Math.floor(i / 4) * 21 + Math.random() * 5, c: CAPS[i % CAPS.length], k: i })))
  useEffect(() => {
    const ts = [setTimeout(() => sfx.dice?.(), 100), setTimeout(() => sfx.flip?.(), 1500), setTimeout(() => sfx.levelUp?.(), 2300)]
    return () => ts.forEach(clearTimeout)
  }, [])
  return (
    <div className="gb" onClick={onClose}>
      <div className="gb-machine" aria-hidden="true">
        <div className="gb-dome">{balls.map(b => <i key={b.k} style={{ left: `${b.x}%`, top: `${b.y}%`, '--bc': b.c }} />)}</div>
        <div className="gb-base"><span className="gb-knob" /><span className="gb-chute" /></div>
      </div>
      <div className="gb-cap"><i className="top" /><i className="bot" /></div>
      <div className="gb-prize" onClick={e => e.stopPropagation()}>
        <div className="gb-fig"><ResinPawn id={pawn.id} /></div>
        <b>🎉 Bravo, tu as obtenu le pion : {pawn.name} !</b>
        <small>Il est équipé pour cette partie.</small>
        <button className="btn btn-gold" onClick={onClose}>Génial !</button>
      </div>
    </div>
  )
}

// Début de partie : les pions alignés, un dé au-dessus de chaque tête. Chacun appuie sur GO (= « je suis prêt »),
// son dé roule puis s'arrête sur le résultat ; le plus gros score commence.
function OrderRoll({ v, d, left, onRoll, done = false }) {
  const rolls = d.rolls || {}
  const ps = v.players.filter(p => ['joined', 'bot', 'left'].includes(p.status))
  const [ranked, setRanked] = useState(false)
  useEffect(() => { if (!done) return; const id = setTimeout(() => setRanked(true), 1200); return () => clearTimeout(id) }, [done])
  const order = done && ranked ? (d.fx?.order || []) : []
  const [mine, setMine] = useState(false)
  const rolled = rolls[v.me] != null || mine
  const waiting = ps.filter(p => rolls[p.seat] == null).length
  return (
    <div className="tq-center dim tq-order-wrap">
      <div className="tq-order">
        <h2>{order.length ? '🎲 Ordre de jeu' : '🎲 Qui commence ?'}</h2>
        <p>{order.length ? 'Le plus gros dé ouvre la chasse !' : done ? 'Tout le monde est prêt !'
          : `Appuie sur GO pour lancer ton dé : le plus gros score joue en premier.${left != null ? ` · ${Math.ceil(left / 1000)} s` : ''}`}</p>
        <div className="to-row" style={{ '--n': ps.length }}>
          {ps.map(p => {
            const rank = order.indexOf(p.seat)
            return (
              <div key={p.seat} className={`to-p ${rank === 0 ? 'first' : ''}`} style={{ '--c': SEAT_COLORS[p.seat] }}>
                <RollingDie n={rolls[p.seat]} spin={p.seat === v.me && mine && rolls[p.seat] == null} />
                <img className="to-pawn" src={pawnImg(p.pawn, p.seat)} alt="" draggable="false" />
                <b>{p.seat === v.me ? 'Toi' : bare(p.name)}</b>
                <small>{rank >= 0 ? (rank === 0 ? '👑 1er' : `${rank + 1}e`) : rolls[p.seat] != null ? 'Prêt ✓' : 'Attend…'}</small>
              </div>
            )
          })}
        </div>
        {!done && v.me != null && (rolled
          ? <p className="to-wait">{waiting > 0 ? `En attente de ${waiting} joueur${waiting > 1 ? 's' : ''}…` : 'Tout le monde est prêt !'}</p>
          : <button className="to-go" onClick={() => { setMine(true); try { sfx.dice?.() } catch { /* son facultatif */ } onRoll() }}>GO !</button>)}
      </div>
    </div>
  )
}

// Dé au-dessus d'un pion : « ? » qui flotte, puis roule ~1 s quand le résultat arrive, puis se pose
function RollingDie({ n, spin }) {
  const [face, setFace] = useState(n ?? null)
  const [rolling, setRolling] = useState(false)
  const first = useRef(true)
  useEffect(() => {
    if (n == null) { first.current = false; return }
    if (first.current) { first.current = false; setFace(n); return } // déjà lancé quand on arrive : pas d'animation
    setRolling(true)
    if (!spin) try { sfx.dice?.() } catch { /* son facultatif */ }
    let k = 0
    const id = setInterval(() => {
      k += 1
      if (k >= 9) { clearInterval(id); setFace(n); setRolling(false) } else setFace(1 + Math.floor(Math.random() * 6))
    }, 100)
    return () => clearInterval(id)
  }, [n]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!spin) return
    const id = setInterval(() => setFace(1 + Math.floor(Math.random() * 6)), 100)
    return () => clearInterval(id)
  }, [spin])
  const busy = rolling || spin
  return (
    <span className={`to-die ${busy ? 'rolling' : face ? 'landed' : 'idle'}`}>
      {face ? <DieFace n={face} /> : <span className="tq-dieface to-q">?</span>}
      {!busy && n != null && <em className="to-num">{n}</em>}
    </span>
  )
}

// Pièces d'or qui tombent, avec le nombre de lingots gagnés
function GoldRain({ n, big = false }) {
  const [coins] = useState(() => Array.from({ length: big ? 26 : 14 }, (_, i) => ({ x: Math.random() * 100, d: Math.random() * (big ? 1.2 : 0.7), s: 0.7 + Math.random() * 0.6, r: Math.random() * 360, k: i })))
  return (
    <div className={`tq-gold ${big ? 'big' : ''}`} aria-hidden="true">
      {coins.map(c => <i key={c.k} style={{ left: `${c.x}%`, animationDelay: `${c.d}s`, '--s': c.s, '--r': `${c.r}deg` }} />)}
      <b>+{n} lingot{n > 1 ? 's' : ''}</b>
    </div>
  )
}

// Barre de vie du Kraken (combat final) : elle baisse à chaque bonne réponse, se remplit s'il recrache le joueur
// Les 3 yeux du Léviathan (crevés au fil des bonnes réponses)
function LeviathanEyes({ n }) {
  return (
    <div className="tq-khp tq-eyes">
      <span>🐉 Léviathan</span>
      <div className="tq-eyes-row">{[0, 1, 2].map(k => <i key={k} className={k < n ? 'open' : 'shut'} />)}</div>
      <small>{n <= 0 ? 'Aveuglé !' : `${n} œil${n > 1 ? 's' : ''} ouvert${n > 1 ? 's' : ''}`.replace('œils', 'yeux')}</small>
    </div>
  )
}

function KrakenHP({ hp, regen = false }) {
  const [shown, setShown] = useState(regen ? 1 : hp)
  useEffect(() => { const id = setTimeout(() => setShown(hp), regen ? 250 : 0); return () => clearTimeout(id) }, [hp, regen])
  return (
    <div className={`tq-khp ${regen ? 'regen' : ''}`}>
      <span>🐙 Kraken</span>
      <div className="tq-khp-bar"><i style={{ width: `${(Math.max(0, shown) / 4) * 100}%` }} />{[1, 2, 3].map(k => <em key={k} style={{ left: `${k * 25}%` }} />)}</div>
      <small>{regen ? 'Il se régénère !' : shown <= 0 ? 'K.O. !' : `${shown} PV`}</small>
    </div>
  )
}

// Résultat du duel : le gagnant frappe, le perdant est éjecté de l'écran
function DuelResult({ v, d, onRoll }) {
  const w = v.players.find(p => p.seat === d.winner), l = v.players.find(p => p.seat === d.loser)
  const [stage, setStage] = useState(0)
  const [rolling, setRolling] = useState(false)
  useEffect(() => {
    const a = setTimeout(() => { try { sfx.punch?.() } catch { /* son facultatif */ } }, 650)
    const b = setTimeout(() => setStage(1), 1700)
    return () => { clearTimeout(a); clearTimeout(b) }
  }, [])
  if (!w || !l) return null
  const mine = d.winner === v.me
  return (
    <div className="tq-center dr">
      <div className="dr-l" aria-hidden="true"><ResinPawn id={l.pawn || PAWNS[l.seat % PAWNS.length].id} /></div>
      <div className="dr-w" aria-hidden="true"><ResinPawn id={w.pawn || PAWNS[w.seat % PAWNS.length].id} /></div>
      <i className="dr-boom" />
      <p className="dr-score">⚔️ {mine ? 'Tu gagnes' : `${bare(w.name)} gagne`} {(d.score || []).join('–')}{d.tie ? ' au temps' : ''} !</p>
      {stage === 1 && <div className="dr-roll">
        <div className="dr-die"><DieFace n={5} /></div>
        {mine
          ? <button className="kh-play dr-btn" disabled={rolling} onClick={() => { setRolling(true); onRoll() }}>🎲 Lancer le dé</button>
          : <p className="dr-wait">{bare(w.name)} lance le dé…<br /><small>{d.loser === v.me ? 'tu vas' : `${bare(l.name)} va`} reculer d'autant</small></p>}
      </div>}
    </div>
  )
}

// Dé du duel : tout le monde voit le dé rouler à côté du gagnant, puis le résultat
function DuelDice({ v, d }) {
  const n = d.fx?.dice?.[0] || 1
  const w = v.players.find(p => p.seat === d.fx?.by), l = v.players.find(p => p.seat === d.fx?.seat)
  const [face, setFace] = useState(1)
  const [done, setDone] = useState(false)
  useEffect(() => {
    try { sfx.dice?.() } catch { /* son facultatif */ }
    const iv = setInterval(() => setFace(1 + Math.floor(Math.random() * 6)), 90)
    const t = setTimeout(() => { clearInterval(iv); setFace(n); setDone(true) }, 1100)
    return () => { clearInterval(iv); clearTimeout(t) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="tq-center dr">
      {w && <div className="dr-w still" aria-hidden="true"><ResinPawn id={w.pawn || PAWNS[w.seat % PAWNS.length].id} /></div>}
      <div className="dr-roll"><div className={`dr-die ${done ? 'done' : 'spin'}`}><DieFace key={face} n={face} /></div></div>
      {done && <p className="tq-event dr-res">🎲 {n} ! {l?.seat === v.me ? 'Tu recules' : `${bare(l?.name)} recule`} de {n} case{n > 1 ? 's' : ''}</p>}
    </div>
  )
}

// Réactions rapides : un émoji qui s'envole au-dessus de son pion (vu par tous)
const REACTS = ['😂', '😱', '🔥', '👏', '😡', '🫡', '💀', '🐙']
function ReactBar({ gameId, inline = false }) {
  const [open, setOpen] = useState(inline)
  const send = (e) => { api.traqueReact(gameId, e).catch(() => {}); if (!inline) setOpen(false) }
  if (inline) return <div className="tq-reacts inline">{REACTS.map(e => <button key={e} onClick={() => send(e)}>{e}</button>)}</div>
  return (
    <div className="tq-react-wrap">
      {open && <div className="tq-reacts">{REACTS.map(e => <button key={e} onClick={() => send(e)}>{e}</button>)}</div>}
      <button className="tq-round-btn" onClick={() => setOpen(o => !o)} aria-label="Réagir">😂</button>
    </div>
  )
}

// Récap de fin de partie : les titres de chacun
const AWARDS = [
  ['ok', '🧠', 'Le cerveau', n => `${n} bonne${n > 1 ? 's' : ''} réponse${n > 1 ? 's' : ''}`],
  ['duel_won', '⚔️', 'Le gladiateur', n => `${n} duel${n > 1 ? 's' : ''} gagné${n > 1 ? 's' : ''}`],
  ['stolen', '🦝', 'Le pickpocket', n => `${n} perle${n > 1 ? 's' : ''} volée${n > 1 ? 's' : ''}`],
  ['chest', '💰', 'Le chasseur de coffres', n => `${n} perle${n > 1 ? 's' : ''} trouvée${n > 1 ? 's' : ''}`],
  ['shark_ok', '🦈', 'Le dompteur de requin', n => `${n} fois échappé`],
  ['back', '🍀', 'Le poissard', n => `${n} case${n > 1 ? 's' : ''} perdue${n > 1 ? 's' : ''}`],
  ['ko', '🙈', 'La tête en l\'air', n => `${n} mauvaise${n > 1 ? 's' : ''} réponse${n > 1 ? 's' : ''}`],
  ['eaten', '🍽️', 'Le casse-croûte du requin', () => 'dévoré tout cru'],
  ['shield', '🛡️', 'L\'intouchable', n => `${n} échange${n > 1 ? 's' : ''} bloqué${n > 1 ? 's' : ''}`],
]
function Recap({ v }) {
  const ps = v.players.filter(p => p.status !== 'declined')
  const list = AWARDS.map(([k, ico, title, txt]) => {
    const best = [...ps].sort((a, b) => (b.stats?.[k] || 0) - (a.stats?.[k] || 0))[0]
    const n = best?.stats?.[k] || 0
    return n > 0 ? { k, ico, title, txt: txt(n), p: best } : null
  }).filter(Boolean)
  if (!list.length) return null
  const share = () => {
    const text = `🐙 La Chasse au Kraken\n${list.map(a => `${a.ico} ${a.title} : ${bare(a.p.name)} (${a.txt})`).join('\n')}`
    if (navigator.share) navigator.share({ text }).catch(() => {})
    else navigator.clipboard?.writeText(text)
  }
  return (
    <section className="tq-recap">
      <h3>Le récap de la chasse</h3>
      <ul>
        {list.map((a, i) => (
          <li key={a.k} style={{ '--c': SEAT_COLORS[a.p.seat], '--i': i }}>
            <span className="rc-ico">{a.ico}</span>
            {a.p.bot ? <img src={pawnImg(a.p.pawn, a.p.seat)} alt="" /> : <Avatar seed={a.p.avatar} photo={a.p.photo} size={34} />}
            <span className="rc-txt"><b>{a.title}</b><small>{a.p.seat === v.me ? 'Toi' : bare(a.p.name)} · {a.txt}</small></span>
          </li>
        ))}
      </ul>
      <button className="btn btn-small btn-ghost" onClick={share}>📤 Partager le récap</button>
    </section>
  )
}

// Quitter la partie : vraie fenêtre de confirmation
function QuitButton({ className, label, onQuit, inGame = false }) {
  const [open, setOpen] = useState(false)
  return <>
    <button className={className} onClick={() => setOpen(true)} aria-label="Quitter">{label}</button>
    {open && <div className="sheet-backdrop tq-top" onClick={() => setOpen(false)}>
      <div className="sheet tq-quit" onClick={e => e.stopPropagation()}>
        <h2>Quitter la chasse ?</h2>
        <p className="sheet-sub">{inGame ? 'Tu abandonnes la partie : un robot prendra ta place. Pour la finir plus tard, utilise plutôt ⏸️ « Reprendre plus tard ».' : 'Tu quittes le salon.'}</p>
        <button className="btn btn-gold wide" onClick={() => { setOpen(false); onQuit() }}>Oui, quitter</button>
        <button className="btn btn-ghost wide" onClick={() => setOpen(false)}>Rester</button>
      </div>
    </div>}
  </>
}

// Lancement : révélation des 8 thèmes du plateau, une carte après l'autre
const REVEAL_START = 3.2 // s : décompte 3, 2, 1, 0 avant que les cartes se retournent
const REVEAL_GAP = 0.75 // s entre deux cartes
function Reveal({ ids, topicOf }) {
  const [n, setN] = useState(3)
  useEffect(() => {
    const ts = [3, 2, 1, 0].map((k, i) => setTimeout(() => { setN(k); try { sfx.count?.(k) } catch { /* son facultatif */ } }, i * 800))
    ts.push(setTimeout(() => setN(null), 3 * 800 + 700))
    // un son à chaque carte retournée, calé sur l'animation
    ids.forEach((_, i) => ts.push(setTimeout(() => { try { sfx.flip?.() } catch { /* son facultatif */ } }, (REVEAL_START + i * REVEAL_GAP + 0.25) * 1000)))
    return () => ts.forEach(clearTimeout)
  }, [ids.length]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="tq-center dim">
      {n != null && <div className="tq-countdown" key={n}>{n}</div>}
      <div className="tq-reveal">
        <img className="tq-reveal-title" src={sk('/traque/titre-themes.webp')} alt="Les thèmes de la chasse" />
        <div className="tq-reveal-grid">
          {ids.map((id, i) => {
            const t = topicOf(id)
            return <div key={id} className="tq-reveal-card" style={{ '--i': i, '--tc': t.color || '#7b5cff' }}>
              <div className="face"><span>{t.icon}</span><b>{t.name}</b></div>
              <div className="back" />
            </div>
          })}
        </div>
        <p>+ les spécialités de chacun</p>
      </div>
    </div>
  )
}

// Tour du fantôme : il choisit qui hanter (le dé décide de combien de cases la cible recule)
function Haunt({ v, onPick }) {
  const targets = v.players.filter(p => p.seat !== v.me && !p.ghost && ['joined', 'bot', 'left'].includes(p.status))
  return (
    <div className="tq-center dim">
      <div className="tq-cursed tq-haunt">
        <h2>👻 Qui vas-tu hanter ?</h2>
        <p>Il reculera du résultat de ton dé, de 1 à 6 cases.</p>
        <div className="tq-haunt-row">
          {targets.map(p => <button key={p.seat} onClick={() => onPick(p.seat)} style={{ '--c': SEAT_COLORS[p.seat] }}>
            <img src={pawnImg(p.pawn, p.seat)} alt="" /><b>{bare(p.name)}</b><small>case {p.pos}</small>
          </button>)}
        </div>
      </div>
    </div>
  )
}

// Canon : le tireur choisit sa cible (elle recule de 3 cases)
function Aim({ v, d, left, onPick }) {
  const mine = d.seat === v.me
  const who = v.players.find(p => p.seat === d.seat)
  const targets = v.players.filter(p => p.seat !== d.seat && !p.ghost && ['joined', 'bot', 'left'].includes(p.status))
  return (
    <div className="tq-center dim">
      <div className="tq-cursed tq-haunt">
        <img className="tq-cursed-title ico" src="/traque/epave/ico/case-cannon.webp" alt="" />
        <h2>{mine ? '💣 Sur qui tires-tu ?' : `💣 ${bare(who?.name)} vise…`}</h2>
        <p>La cible recule de 3 cases.{left != null ? ` · ${Math.ceil(left / 1000)} s` : ''}</p>
        <div className="tq-haunt-row">
          {targets.map(p => <button key={p.seat} disabled={!mine} onClick={() => onPick(p.seat)} style={{ '--c': SEAT_COLORS[p.seat] }}>
            <img src={pawnImg(p.pawn, p.seat)} alt="" /><b>{p.seat === v.me ? 'Toi' : bare(p.name)}</b><small>case {p.pos}</small>
          </button>)}
        </div>
      </div>
    </div>
  )
}

// Canon : 3 canons fermés (1, 2 ou 3 boulets), on en choisit un sans savoir lequel
function CannonPick({ v, d, left, onPick }) {
  const mine = d.seat === v.me
  const who = v.players.find(p => p.seat === d.seat)
  const tg = v.players.find(p => p.seat === d.target)
  return (
    <div className="tq-center dim">
      <div className="tq-cursed tq-cannons">
        <h2>💣 {mine ? 'Choisis ton canon !' : `${bare(who?.name)} choisit un canon…`}</h2>
        <p>Cible : <b>{tg?.seat === v.me ? 'toi 😱' : bare(tg?.name)}</b> · l'un tire 1 boulet, l'autre 2, le dernier 3. Un dé par boulet !{left != null ? ` · ${Math.ceil(left / 1000)} s` : ''}</p>
        <div className="tq-cursed-row">
          {[0, 1, 2].map(i => <button key={i} disabled={!mine} onClick={() => onPick(i)} style={{ '--i': i }}><img src="/traque/epave/ico/case-cannon.webp" alt={`Canon ${i + 1}`} /><b>?</b></button>)}
        </div>
      </div>
    </div>
  )
}

// Volée de canon : un dé par boulet ; après chaque dé, la cible recule du résultat
const VOLLEY = { roll: 1100, step: 170, gap: 450 }
function CannonVolley({ v, d }) {
  const fx = d.fx || {}
  const vol = fx.volley || []
  const tg = v.players.find(p => p.seat === fx.seat)
  const [i, setI] = useState(0) // dé en cours
  const [face, setFace] = useState(1)
  const [done, setDone] = useState(false)
  const [total, setTotal] = useState(0)
  useEffect(() => {
    const timers = []
    let t = 0
    try { sfx.thunder?.() } catch { /* son facultatif */ }
    vol.forEach((n, k) => {
      timers.push(setTimeout(() => { setI(k); setDone(false); try { sfx.dice?.() } catch { /* son facultatif */ } }, t))
      t += VOLLEY.roll
      timers.push(setTimeout(() => { setFace(n); setDone(true); setTotal(x => x + n); try { sfx.punch?.() } catch { /* son facultatif */ } }, t))
      t += n * VOLLEY.step + VOLLEY.gap
    })
    const iv = setInterval(() => setFace(f => (f % 6) + 1), 90)
    return () => { timers.forEach(clearTimeout); clearInterval(iv) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const all = i === vol.length - 1 && done
  return (
    <div className="tq-center dr volley">
      <div className="tq-volley">
        <img className="tq-ev-anim ep boom" src="/traque/epave/ico/case-cannon.webp" alt="" />
        <div className="tq-volley-balls">{vol.map((n, k) => <i key={k} className={k < i || (k === i && done) ? 'shot' : k === i ? 'now' : ''} />)}</div>
        <div className="dr-roll"><div className={`dr-die ${done ? 'done' : 'spin'}`}><DieFace key={`${i}-${done ? vol[i] : face}`} n={done ? vol[i] : face} /></div></div>
        <p className="tq-event dr-res">{fx.balls} boulet{fx.balls > 1 ? 's' : ''} · {all ? `${tg?.seat === v.me ? 'Tu recules' : `${bare(tg?.name)} recule`} de ${total} case${total > 1 ? 's' : ''} !` : `boulet ${i + 1} : ${done ? `−${vol[i]}` : '…'}`}</p>
      </div>
    </div>
  )
}

// Équipage fantôme : les autres votent pour faire avancer ou reculer le joueur de 2 cases
function CrewVote({ v, d, left, onVote }) {
  const who = v.players.find(p => p.seat === d.seat)
  const mine = d.seat === v.me
  const voted = d.votes && Object.prototype.hasOwnProperty.call(d.votes, String(v.me))
  const n = Object.keys(d.votes || {}).length
  const voters = v.players.filter(p => p.seat !== d.seat && ['joined', 'bot', 'left'].includes(p.status)).length
  return (
    <div className="tq-center dim">
      <div className="tq-cursed tq-haunt">
        <img className="tq-cursed-title ico" src="/traque/epave/ico/case-crew.webp" alt="" />
        <h2>👻 L'équipage fantôme</h2>
        <p>{mine ? 'Les autres votent ton sort…' : `${bare(who?.name)} avance ou recule de 2 cases ?`}{left != null ? ` · ${Math.ceil(left / 1000)} s` : ''}</p>
        {!mine && !voted
          ? <div className="tq-vote-row">
            <button className="btn btn-primary" onClick={() => onVote(true)}>⬆️ Avancer</button>
            <button className="btn btn-secondary" onClick={() => onVote(false)}>⬇️ Reculer</button>
          </div>
          : <p className="muted">{voted ? 'Vote enregistré 🤫' : ''} {n}/{voters} vote{voters > 1 ? 's' : ''}</p>}
      </div>
    </div>
  )
}

// Coffre maudit : 3 coffres fermés, un seul choix
function Cursed({ v, d, left, onPick }) {
  const mine = d.seat === v.me
  const who = v.players.find(p => p.seat === d.seat)
  return (
    <div className="tq-center dim">
      <div className="tq-cursed">
        <img className="tq-cursed-title" src={sk('/traque/titre-coffre-maudit.webp')} alt="Coffre maudit" />
        <p>{mine ? 'Choisis un coffre : perles, objet… ou tentacule !' : `${bare(who?.name)} choisit un coffre…`}{left != null ? ` · ${Math.ceil(left / 1000)} s` : ''}</p>
        <div className="tq-cursed-row">
          {[0, 1, 2].map(i => <button key={i} disabled={!mine} onClick={() => onPick(i)} style={{ '--i': i }}><img src="/traque/coffre-ferme.webp" alt={`Coffre ${i + 1}`} /></button>)}
        </div>
      </div>
    </div>
  )
}

function Finale({ v, onExit, voice, onHangUp }) {
  const w = v.players.find(p => p.seat === v.winner)
  const mine = v.players.find(p => p.seat === v.me)
  return (
    <div className="tq-finale">
      {v.winner == null
        ? <><h2>🦈 Le Kraken a gagné…</h2><p>Tout le monde a été dévoré. Le trésor de <b>{v.treasure} lingots</b> reste au fond de l'océan.</p></>
        : <><img className="tq-victory" src={sk('/traque/titre-victoire.webp')} alt="Victoire !" /><h2>🏆 {v.map === 'epave' ? (v.winner === v.me ? 'Tu as vaincu le Léviathan !' : `${w?.name} a vaincu le Léviathan !`) : v.winner === v.me ? 'Tu as tué le Kraken !' : `${w?.name} a tué le Kraken !`}</h2><p>Trésor volé : <b>{v.treasure} lingots</b></p></>}
      <Podium v={v} />
      <ul>
        {[...v.players].filter(p => p.status !== 'declined').sort((a, b) => (b.seat === v.winner) - (a.seat === v.winner) || b.pos - a.pos).map(p => (
          <li key={p.seat} style={{ '--c': SEAT_COLORS[p.seat] }}><b>{p.name}</b><span>{p.bot ? '—' : `+${p.reward} lingots`}</span></li>
        ))}
      </ul>
      {mine && !mine.bot && <p className="muted small">Les perles restantes sont converties : 10 perles = 1 lingot.</p>}
      <Recap v={v} />
      {voice && <div className="tq-finale-voice">
        <button className={`tq-round-btn mic ${voice.mic}`} onClick={voice.toggleMic} disabled={voice.mic === 'asking' || voice.mic === 'unsupported'} aria-label="Micro">
          {{ on: '🎙️', muted: '🔇', asking: '⏳', denied: '🚫', unsupported: '🚫' }[voice.mic] || '🎙️'}</button>
        <span>Le vocal reste ouvert pour débriefer</span>
        <button className="btn btn-small btn-ghost" onClick={onHangUp}>📞 Raccrocher</button>
      </div>}
      <button className="kh-play wide" onClick={onExit}>Retour à l'accueil</button>
    </div>
  )
}

/* ---------- Mode télé ---------- */
// Sur le téléphone : relier une télé (qui affiche un code sur duelia.vercel.app/tv) à la partie
export function TvButton({ gameId, className }) {
  const [open, setOpen] = useState(false)
  const [code, setCode] = useState('')
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const link = async () => {
    setBusy(true); setMsg(null)
    try { await api.traqueTvLink(code, gameId); setMsg({ ok: true, t: 'Télé reliée ! Le plateau s\'affiche sur l\'écran 📺' }); setTimeout(() => { setOpen(false); setMsg(null); setCode('') }, 1800) }
    catch (e) { setMsg({ ok: false, t: errText(e) }) } finally { setBusy(false) }
  }
  return <>
    <button className={className} onClick={() => setOpen(true)} aria-label="Afficher sur la télé" title="Afficher sur la télé">📺</button>
    {open && (
      <div className="sheet-backdrop" onClick={() => setOpen(false)}>
        <div className="sheet tv-sheet" onClick={e => e.stopPropagation()}>
          <h2>📺 Jouer sur la télé</h2>
          <ol>
            <li>Sur la télé (ou un ordi branché dessus), ouvre <b>duelia.vercel.app/tv</b></li>
            <li>Tape ci-dessous le code affiché sur l'écran</li>
          </ol>
          <p className="muted small">Le plateau s'affiche en grand sur la télé ; chacun continue de jouer et de répondre sur son téléphone.</p>
          <input className="tv-code-in" value={code} maxLength={4} autoCapitalize="characters" autoComplete="off" placeholder="CODE"
            onChange={e => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} onKeyDown={e => { if (e.key === 'Enter' && code.length === 4) link() }} />
          {msg && <p className={msg.ok ? 'tv-ok' : 'tv-err'}>{msg.t}</p>}
          <button className="btn btn-primary wide" disabled={code.length !== 4 || busy} onClick={link}>{busy ? '…' : 'Relier la télé'}</button>
          <button className="btn btn-ghost wide" onClick={() => setOpen(false)}>Fermer</button>
        </div>
      </div>
    )}
  </>
}

// Colonne de droite sur la télé : tour en cours, trésor, joueurs
function TvSide({ v, code, left }) {
  const turnP = v.players.find(p => p.seat === v.turn)
  const name = (p) => bare(p?.name) || '…'
  const sec = left != null ? ` · ${Math.ceil(left / 1000)} s` : ''
  const [title, sub] = v.phase === 'done' ? ['🏆 Partie terminée', '']
    : v.phase === 'order' ? ['🎲 Qui commence ?', 'Lancez votre dé sur votre téléphone']
    : v.phase === 'haunt' ? [`👻 ${name(turnP)} hante le plateau…`, 'Qui va reculer ?']
    : v.phase === 'aim' ? ['💣 Le canon est chargé !', 'Qui va prendre le boulet ?']
    : v.phase === 'cannon' ? ['💣 Trois canons…', '1, 2 ou 3 boulets ?']
    : v.phase === 'vote' ? ['👻 L\'équipage fantôme vote', 'Avancer ou reculer de 2 cases ?']
    : v.phase === 'roll' ? [`🎲 Au tour de ${name(turnP)}`, `Lance le dé sur ton téléphone${sec}`]
    : v.phase === 'quiz' && v.data?.reveal ? ['✅ Réponse !', 'Qui avait juste ?']
    : v.phase === 'quiz' ? ['❓ Question !', 'Répondez sur vos téléphones']
    : v.phase === 'shop' ? [`🛒 ${name(turnP)} fait ses courses`, '']
    : [`Au tour de ${name(turnP)}`, bare((v.log || []).slice(-1)[0]?.t)]
  const players = v.players.filter(p => p.status !== 'declined').sort((a, b) => b.pos - a.pos || a.seat - b.seat)
  const end = Math.max(1, (v.board?.length || 84) - 1)
  return (
    <aside className="tv-side">
      <div className="tv-brand"><img src="/mascotte/pirate.webp" alt="" /><span><b>La Chasse au Kraken</b><small>Tour {v.round}</small></span></div>
      <div className="tv-turn" style={{ '--c': SEAT_COLORS[v.turn] }}><b>{title}</b>{sub && <small>{sub}</small>}</div>
      <div className="tv-treasure"><img src={sk('/traque/ico/case-chest.webp')} alt="" /><span><small>Trésor du Kraken</small><b>{v.treasure} lingots</b></span></div>
      <ul className="tv-players">
        {players.map((p, i) => (
          <li key={p.seat} style={{ '--c': SEAT_COLORS[p.seat], '--k': `${Math.min(100, (p.pos / end) * 100)}%` }} className={`${p.seat === v.turn ? 'turn' : ''} ${p.status === 'left' ? 'gone' : ''}`}>
            <em className="tv-rank">{['🥇', '🥈', '🥉'][i] || i + 1}</em>
            <img src={pawnImg(p.pawn, p.seat)} alt="" />
            <i className="tv-prog" aria-hidden="true" />
            {(v.reacts || []).filter(r => r.seat === p.seat).map(r => <span key={r.id} className="tq-react hud">{r.e}</span>)}
            <span><b>{name(p)}</b><small><Pearl /> {p.pearls} · case {p.pos}{p.items?.length ? ` · 🎒 ${p.items.length}` : ''}{p.skip ? ' · ⚓' : ''}{p.bubble ? ' · 🫧' : ''}{p.ghost ? ' · 👻' : ''}</small></span>
          </li>
        ))}
      </ul>
      <ol className="tv-log">{(v.log || []).slice(-4).reverse().map((l, i) => <li key={i}>{bare(l.t)}</li>)}</ol>
      <div className="tv-code">📺 Code télé : <b>{code}</b></div>
    </aside>
  )
}

// Page de la télé (duelia.vercel.app/tv) : aucun compte, un code à relier depuis un téléphone de la partie
const tvRpc = async (fn, args = {}) => {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: PUBLIC_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(args) })
  if (!res.ok) throw new Error(`serveur ${res.status}`)
  const t = await res.text()
  return t ? JSON.parse(t) : null
}
const TV_KEY = 'kraken:tv-code'
export function TraqueTV() {
  const [code, setCode] = useState(() => { try { return localStorage.getItem(TV_KEY) } catch { return null } })
  const [v, setV] = useState(null)
  const [err, setErr] = useState(null)
  const verRef = useRef(-1)
  useEffect(() => {
    if (code) return
    tvRpc('tv_new').then(c => { try { localStorage.setItem(TV_KEY, c) } catch { /* stockage indisponible */ } setCode(c) }).catch(() => setErr('Pas de connexion… on réessaie.'))
  }, [code, err])
  useEffect(() => {
    if (!code) { const id = setTimeout(() => setErr(e => e && e + ' '), 3000); return () => clearTimeout(id) }
    let alive = true, inflight = false
    const poll = async () => {
      if (inflight) return
      inflight = true
      try {
        const nv = await tvRpc('tv_view', { p_code: code })
        if (!alive) return
        if (nv?.missing) { try { localStorage.removeItem(TV_KEY) } catch { /* idem */ } setCode(null); return }
        if (nv?.waiting) { verRef.current = -1; setV(null) }
        else if (nv) {
          // la version ne bouge pas quand quelqu'un rejoint le salon : on compare aussi la partie et les joueurs
          const sig = `${nv.id}|${nv.version}|${nv.status}|${nv.phase}|${(nv.players || []).map(p => `${p.seat}:${p.status}:${p.pawn}:${p.name}`).join(',')}`
          if (sig !== verRef.current || nv.data?.left_ms != null) { verRef.current = sig; setV(nv) }
        }
        setErr(null)
      } catch { if (alive) setErr('Connexion perdue… on réessaie.') } finally { inflight = false }
    }
    poll()
    const iv = setInterval(poll, 1000)
    return () => { alive = false; clearInterval(iv) }
  }, [code])
  // pas de mise en veille de l'écran pendant la partie
  useEffect(() => {
    let lock = null
    const get = () => navigator.wakeLock?.request('screen').then(l => { lock = l }).catch(() => {})
    get()
    const vis = () => { if (!document.hidden) get() }
    document.addEventListener('visibilitychange', vis)
    return () => { document.removeEventListener('visibilitychange', vis); lock?.release?.().catch(() => {}) }
  }, [])
  const fs = () => { try { if (!document.fullscreenElement) document.documentElement.requestFullscreen?.() } catch { /* facultatif */ } }
  // son de la télé : musique du plateau + voix (le navigateur exige souvent un premier clic)
  const [soundOn, setSoundOn] = useState(() => { try { return localStorage.getItem('kraken:tv-sound') !== 'off' } catch { return true } })
  const [unlocked, setUnlocked] = useState(false)
  const music = useMemo(() => { try { const a = new Audio('/musique/kraken-plateau.mp3'); a.loop = true; a.volume = 0.22; return a } catch { return null } }, [])
  const playing = !!v && v.status !== 'cancelled'
  useEffect(() => {
    if (!music) return
    if (soundOn && playing) music.play().then(() => setUnlocked(true)).catch(() => setUnlocked(false))
    else music.pause()
  }, [soundOn, playing, music])
  useEffect(() => () => { music?.pause(); window.speechSynthesis?.cancel() }, [music])
  const unlock = () => {
    fs()
    if (!soundOn) return
    try { window.speechSynthesis?.speak(new SpeechSynthesisUtterance(' ')) } catch { /* voix indisponible */ }
    try { sfx.tap?.() } catch { /* son facultatif */ }
    if (music && playing) music.play().then(() => setUnlocked(true)).catch(() => {})
    else setUnlocked(true)
  }
  const toggleSound = (e) => {
    e.stopPropagation()
    const on = !soundOn
    setSoundOn(on); try { localStorage.setItem('kraken:tv-sound', on ? 'on' : 'off') } catch { /* stockage indisponible */ }
    if (!on) window.speechSynthesis?.cancel()
  }
  useTvVoice(v && v.status !== 'cancelled' ? v : null, soundOn && unlocked, music)
  // quitter depuis la télé : deux touches (pour éviter un appui par erreur sur la télécommande)
  const [quitAsk, setQuitAsk] = useState(false)
  useEffect(() => { if (!quitAsk) return; const id = setTimeout(() => setQuitAsk(false), 4000); return () => clearTimeout(id) }, [quitAsk])
  const quitTv = (e) => {
    e.stopPropagation()
    if (!quitAsk) { setQuitAsk(true); return }
    setQuitAsk(false)
    tvRpc('tv_unlink', { p_code: code }).catch(() => {})
    verRef.current = -1; setV(null)
    music?.pause(); window.speechSynthesis?.cancel()
  }

  if (!v || v.status === 'cancelled') return (
    <div className="tv-pair" onClick={unlock}>
      <img className="tv-pair-logo" src="/icon-512.png" alt="" />
      <h1>La Chasse au Kraken sur la télé</h1>
      {code ? <>
        <p>Dans la partie, sur ton téléphone, touche <b>📺</b> puis entre ce code :</p>
        <div className="tv-pair-code">{code.split('').map((c, i) => <span key={i}>{c}</span>)}</div>
        <p className="muted">{v?.status === 'cancelled' ? 'La partie a été annulée. Reliez une nouvelle partie avec le même code.' : 'Le plateau s\'affichera ici, chacun joue sur son téléphone.'}</p>
      </> : <div className="spinner" />}
      {err && <p className="muted">{err}</p>}
      <small className="tv-pair-hint">Astuce : touche l'écran pour passer en plein écran et activer le son 🔊</small>
    </div>
  )
  const skin = applySkin(v.map)
  const players = v.players.filter(p => p.status !== 'declined')
  return (
    <div className={`tq-skin-${skin} tv-root`} onClick={unlock}>
      <button className="tv-sound" onClick={toggleSound} aria-label={soundOn ? 'Couper le son' : 'Activer le son'}>{soundOn ? '🔊' : '🔇'}</button>
      <button className={`tv-quit ${quitAsk ? 'ask' : ''}`} onClick={quitTv}>{quitAsk ? 'Quitter la partie sur la télé ? Touche encore' : '✕ Quitter'}</button>
      {soundOn && !unlocked && <div className="tv-unlock">🔊 Touche l'écran (ou appuie sur OK) pour activer le son et le plein écran</div>}
      {v.status === 'lobby' || v.status === 'paused'
        ? <div className="tv-pair">
            <h1>{v.status === 'paused' ? '⏸️ Partie en pause' : '🐙 La Chasse au Kraken'}</h1>
            <p>{v.status === 'paused' ? 'La partie reprendra quand tout le monde sera revenu.' : 'Le salon se remplit… l\'hôte lance la partie depuis son téléphone.'}</p>
            <ul className="tv-lobby">{players.map(p => (
              <li key={p.seat} style={{ '--c': SEAT_COLORS[p.seat] }}>
                <img src={pawnImg(p.pawn, p.seat)} alt="" /><b>{bare(p.name)}</b>
                <small>{p.status === 'invited' ? '⏳ invité' : p.topics?.length === 3 ? '✅ prêt' : '✏️ choisit'}</small>
              </li>))}</ul>
            <small className="tv-pair-hint">📺 Code télé : {code}</small>
          </div>
        : <TraqueBoard key={v.id} v={v} gameId={v.id} act={() => {}} onExit={() => {}} tv={code}
            vc={{ voice: { speaking: {}, peerMic: {}, mic: 'off' }, peers: [], hungUp: true, onHangUp: () => {} }} />}
    </div>
  )
}

// Podium final : les 3 premiers montent sur les marches (3e, puis 2e, puis le vainqueur), pluie de confettis
function Podium({ v }) {
  const ranked = [...v.players].filter(p => p.status !== 'declined').sort((a, b) => (b.seat === v.winner) - (a.seat === v.winner) || b.pos - a.pos)
  const top = ranked.slice(0, 3)
  useEffect(() => {
    const ids = [700, 1300, 1950].map((ms, i) => setTimeout(() => { try { (i === 2 ? sfx.win : sfx.tap)?.() } catch { /* son facultatif */ } }, ms))
    return () => ids.forEach(clearTimeout)
  }, [])
  if (top.length < 2) return null
  // emplacements des pions sur l'illustration (centre du dessus de chaque marche, en fraction de l'image)
  const SPOT = [[50, 38.5], [19.5, 49.5], [81, 53.5]]
  return (
    <div className="tq-podium" aria-label="Podium">
      <div className="confetti" aria-hidden="true">{Array.from({ length: 26 }, (_, i) => <i key={i} style={{ '--i': i }} />)}</div>
      <div className="pd-stage">
        <img className="pd-img" src="/traque/podium.webp" alt="" draggable="false" />
        {[2, 1, 0].filter(i => top[i]).map(i => {
          const p = top[i]
          return (
            <div key={p.seat} className={`pd-fig r${i + 1}`} style={{ '--c': SEAT_COLORS[p.seat], '--d': `${[1.15, 0.55, 0][i]}s`, left: `${SPOT[i][0]}%`, top: `${SPOT[i][1]}%` }}>
              {i === 0 && <span className="pd-crown">👑</span>}
              <img src={pawnImg(p.pawn, p.seat)} alt="" draggable="false" />
            </div>
          )
        })}
      </div>
      <div className="pd-names">
        {[1, 0, 2].map(i => top[i]
          ? <span key={i} className={`r${i + 1}`} style={{ '--c': SEAT_COLORS[top[i].seat], '--d': `${[1.15, 0.55, 0][i] + 0.3}s` }}>
              <b>{top[i].seat === v.me ? 'Toi' : bare(top[i].name)}</b>
              <small>{i === 0 && v.winner === top[i].seat ? (v.map === 'epave' ? 'Tueur du Léviathan' : 'Tueur du Kraken') : `case ${top[i].pos}`}</small>
            </span>
          : <span key={i} />)}
      </div>
    </div>
  )
}

// Spectacle sur la télé : grande annonce du joueur dont c'est le tour, alerte quand quelqu'un approche du Kraken
function TvFx({ v }) {
  const [splash, setSplash] = useState(null)
  const [alert, setAlert] = useState(null)
  const turnKey = v.phase === 'roll' ? `${v.round}-${v.turn}` : null
  const seenTurn = useRef(null)
  useEffect(() => {
    if (!turnKey || seenTurn.current === turnKey) return
    seenTurn.current = turnKey
    const p = v.players.find(x => x.seat === v.turn)
    if (!p) return
    setTimeout(() => setSplash({ p, k: turnKey }), 0)
    const id = setTimeout(() => setSplash(s => (s?.k === turnKey ? null : s)), 2300)
    return () => clearTimeout(id)
  }, [turnKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const end = Math.max(1, (v.board?.length || 84) - 1)
  const lead = [...v.players].filter(p => ['joined', 'bot', 'left'].includes(p.status) && !p.ghost).sort((a, b) => b.pos - a.pos)[0]
  const left = lead ? end - lead.pos : 99
  const danger = v.status === 'playing' && left <= 8 ? (9 - left) / 9 : 0
  const seenLead = useRef(null)
  useEffect(() => {
    if (!lead || !danger || v.phase !== 'roll') return
    const k = `${lead.seat}-${lead.pos}`
    if (seenLead.current === k) return
    seenLead.current = k
    setTimeout(() => setAlert({ k, t: left <= 1 ? `${bare(lead.name)} est aux portes de l'antre !` : `${bare(lead.name)} n'est plus qu'à ${left} cases du Kraken !` }), 2300)
    try { setTimeout(() => sfx.thunder?.(), 2300) } catch { /* son facultatif */ }
    const id = setTimeout(() => setAlert(a => (a?.k === k ? null : a)), 6600)
    return () => clearTimeout(id)
  }, [lead?.seat, lead?.pos, v.phase]) // eslint-disable-line react-hooks/exhaustive-deps
  if (v.phase === 'done' || v.status === 'done') return null
  return <>
    {danger > 0 && <i className="tv-danger" style={{ '--k': danger }} aria-hidden="true" />}
    {splash && <div className="tv-splash" key={splash.k} style={{ '--c': SEAT_COLORS[splash.p.seat] }}>
      <img src={pawnImg(splash.p.pawn, splash.p.seat)} alt="" />
      <b>Au tour de {bare(splash.p.name)} !</b>
    </div>}
    {alert && <div className="tv-alert" key={alert.k}><span>⚠️</span><b>{alert.t}</b></div>}
  </>
}

// Voix de la télé : annonce le tour, lit les questions, la bonne réponse et les coups du sort
const unemoji = (t) => (t || '').replace(/\[photo:[^\]]*\]/g, '').replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '').replace(/ \((facile|moyen|expert)\)/g, '').replace(/\s+/g, ' ').trim()
function tvSay(text, music) {
  const t = unemoji(text)
  const synth = window.speechSynthesis
  if (!t || !synth || typeof SpeechSynthesisUtterance === 'undefined') return
  if (synth.pending) synth.cancel()
  const u = new SpeechSynthesisUtterance(t)
  u.lang = 'fr-FR'; u.rate = 1.05; u.pitch = 1
  const voice = synth.getVoices().find(x => /^fr(-|_)FR/i.test(x.lang)) || synth.getVoices().find(x => /^fr/i.test(x.lang))
  if (voice) u.voice = voice
  if (music) { u.onstart = () => { music.volume = 0.08 }; u.onend = () => { music.volume = 0.22 } }
  synth.speak(u)
}
function useTvVoice(v, on, music) {
  const seen = useRef({})
  useEffect(() => {
    if (!v || !on) return
    const d = v.data || {}
    const S = seen.current
    const name = (seat) => bare(v.players.find(p => p.seat === seat)?.name) || 'quelqu\'un'
    // au premier passage on note seulement l'état en cours (pas de vieille annonce en rafale), sauf le tour
    const dry = !S.boot
    S.boot = true
    const once = (k, val, fn) => { if (S[k] !== val) { S[k] = val; if (!dry || k === 'turn') fn() } }
    const topic = (id) => v.topics?.[id]?.name || ''
    if (v.status === 'done' || v.phase === 'done') once('done', v.id, () => tvSay(v.winner == null ? 'Le Kraken a gagné… tout l\'équipage a été dévoré !' : `${name(v.winner)} a ${v.map === 'epave' ? 'vaincu le Léviathan' : 'tué le Kraken'} ! Bravo !`, music))
    else if (v.phase === 'roll') once('turn', `${v.round}-${v.turn}`, () => tvSay(`Au tour de ${name(v.turn)} !`, music))
    else if (v.phase === 'intro') once('intro', `${v.version}-${d.kind}-${(d.seats || []).join()}`, () => {
      const who = (d.seats || []).map(name)
      tvSay(d.kind === 'duel' ? `Duel ! ${who.join(' contre ')}. Thème : ${topic(d.topic)}.`
        : d.kind === 'truce' ? 'Trêve ! Tout le monde répond ensemble pour remplir le trésor.'
        : d.kind === 'boarding' ? 'À l\'abordage ! Défendez le trésor !'
        : d.kind === 'final' ? `Combat final ! ${who[0]} affronte ${d.ctx?.boss === 'leviathan' ? 'le Léviathan' : 'le Kraken'} !`
        : `Question pour ${who[0]}. Thème : ${topic(d.topic)}.`, music)
    })
    else if (v.phase === 'quiz' && !d.reveal) once('q', `${d.topic}-${d.idx}-${d.q}`, () => tvSay(d.q, music))
    else if (v.phase === 'quiz' && d.reveal && d.c != null) once('r', `${d.topic}-${d.idx}-${d.q}`, () => {
      const w = (d.seats || []).filter(s => { const x = d.ans?.[s]?.[d.idx]?.[0]; return x != null && x >= 10 && x < 20 && x % 10 === d.c }).map(name)
      tvSay(`La bonne réponse : ${d.o?.[d.c]}.${w.length ? ` ${w.join(' et ')} ${w.length > 1 ? 'l\'ont' : 'l\'a'} écrite, gains doublés !` : ''}`, music)
    })
    else if (v.phase === 'event' && d.text && !d.fx?.order) once('ev', d.text, () => tvSay(d.text, music))
    if (d.flash?.id) once('flash', d.flash.id, () => tvSay(d.flash.t, music))
  }, [v, on]) // eslint-disable-line react-hooks/exhaustive-deps
}
