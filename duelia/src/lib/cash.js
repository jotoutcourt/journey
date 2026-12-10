// Réponse « cash » : le nom tapé est accepté avec une petite tolérance sur l'orthographe
// (accents, majuscules, tirets et espaces ignorés ; quelques lettres de travers selon la longueur).
export const norm = (s) => (s || '').toLowerCase().replace(/♀/g, 'f').replace(/♂/g, 'm').replace(/œ/g, 'oe')
  .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '')

// Distance d'édition (ajout, suppression, remplacement, inversion de deux lettres voisines = 1 faute)
export function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
    }
  }
  return d[a.length][b.length]
}

export const tolerance = (len) => (len <= 3 ? 0 : len <= 5 ? 1 : len <= 9 ? 2 : 3)

export function cashMatch(typed, answer) {
  const a = norm(typed), b = norm(answer)
  if (!a || !b) return false
  if (a === b) return true
  if (Math.abs(a.length - b.length) > tolerance(b.length)) return false
  return distance(a, b) <= tolerance(b.length)
}
