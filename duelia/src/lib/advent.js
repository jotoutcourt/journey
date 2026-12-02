// Contenu affiché des cases (le serveur reste seul juge de ce qui est donné)
export const ADVENT_REWARDS = {
  1: { topic: 'noel' }, 2: { lingots: 5 }, 3: { decor: 'noel' }, 4: { lingots: 5 }, 5: { lingots: 8 }, 6: { pawn: 'noel-1' },
  7: { lingots: 8 }, 8: { lingots: 10 }, 9: { lingots: 10 }, 10: { lingots: 10 }, 11: { lingots: 12 }, 12: { pawn: 'noel-2' },
  13: { lingots: 12 }, 14: { lingots: 15 }, 15: { lingots: 15 }, 16: { lingots: 15 }, 17: { lingots: 20 }, 18: { pawn: 'noel-3' },
  19: { lingots: 20 }, 20: { lingots: 20 }, 21: { lingots: 25 }, 22: { lingots: 25 }, 23: { lingots: 30 }, 24: { pawn: 'noel-4', lingots: 50 },
}
// Ordre des portes sur le calendrier (mélangé, comme un vrai calendrier)
export const ADVENT_LAYOUT = [7, 15, 1, 22, 10, 18, 3, 12, 24, 5, 20, 9, 14, 2, 17, 11, 23, 6, 19, 4, 13, 21, 8, 16]

export const adventOpenable = (s) => (s && s.today > 0 ? Array.from({ length: s.today }, (_, k) => k + 1).filter(d => !s.claimed.includes(d)).length : 0)

