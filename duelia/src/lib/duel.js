import { shuffle } from './rng.js'

export const ROUNDS = 7
export const TIME = 10000

// Tire 7 questions : d'abord celles jamais vues, puis celles vues il y a le plus longtemps
// (« seen » est rangé de la plus ancienne à la plus récente), et mélange les réponses.
export function buildQuestions(topic, seen = []) {
  const all = topic.questions.map((q, i) => ({ ...q, idx: i }))
  const seenSet = new Set(seen)
  const fresh = shuffle(all.filter(q => !seenSet.has(q.idx)))
  const byIdx = new Map(all.map(q => [q.idx, q]))
  const oldest = seen.filter(i => byIdx.has(i)).map(i => byIdx.get(i))
  // un peu de hasard parmi la moitié la plus ancienne, jamais parmi les toutes dernières vues
  const half = Math.max(ROUNDS * 2, Math.floor(oldest.length / 2))
  const old = [...shuffle(oldest.slice(0, half)), ...oldest.slice(half)]
  const chosen = [...fresh, ...old].slice(0, ROUNDS)
  return chosen.map(q => {
    const order = shuffle([0, 1, 2, 3])
    if (q.img) new Image().src = q.img // préchargement pendant l'écran face-à-face
    return { q: q.q, img: q.img, dex: q.dex, idx: q.idx, options: order.map(i => q.a[i]), correct: order.indexOf(0) }
  })
}

// Réponse « cash » (on tape le nom au lieu de voir les 4 propositions) : 10 + bonne réponse si juste, 20 si raté.
// Un cash juste rapporte le double des points.
export const CASH_MISS = 20
export const okChoice = (c) => Number.isInteger(c) && (c >= -1 && c <= 3 || (c >= 10 && c <= 13) || c === CASH_MISS)
export const shownPick = (c) => (c >= 10 && c < 20 ? c - 10 : c >= 0 && c <= 3 ? c : -1) // case à marquer à l'écran
export const answerPts = (a, correct, mult) => (a && a.choice >= 0 && a.choice < 20 && a.choice % 10 === correct ? pointsFor(a.t, mult) * (a.choice >= 10 ? 2 : 1) : 0)

// 20 points à la volée, puis 2 de moins par seconde écoulée. Dernière question : x2.
export const pointsFor = (t, mult) => Math.max(2, Math.ceil((TIME - t) / 1000) * 2) * mult
