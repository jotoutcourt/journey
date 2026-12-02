// Contenu affiché des cases (le serveur reste seul juge de ce qui est donné)
export const ADVENT_REWARDS = {
  1: { topic: 'noel' }, 2: { lingots: 5 }, 3: { decor: 'noel' }, 4: { lingots: 5 }, 5: { lingots: 8 }, 6: { pawn: 'noel-1' },
  7: { lingots: 8 }, 8: { lingots: 10 }, 9: { lingots: 10 }, 10: { lingots: 10 }, 11: { lingots: 12 }, 12: { pawn: 'noel-2' },
  13: { lingots: 12 }, 14: { lingots: 15 }, 15: { lingots: 15 }, 16: { lingots: 15 }, 17: { lingots: 20 }, 18: { pawn: 'noel-3' },
  19: { lingots: 20 }, 20: { lingots: 20 }, 21: { lingots: 25 }, 22: { lingots: 25 }, 23: { lingots: 30 }, 24: { pawn: 'noel-4', lingots: 50 },
}

export const adventOpenable = (s) => (s && s.today > 0 ? Array.from({ length: s.today }, (_, k) => k + 1).filter(d => !s.claimed.includes(d)).length : 0)


// Portes du calendrier : [jour, gauche %, haut %, largeur %, hauteur %] sur l'illustration (1024 × 1536)
export const ADVENT_DOORS = [
  [7, 2.7, 5.1, 19, 11],
  [15, 29.3, 6.6, 17, 11.5],
  [1, 52.2, 6.1, 18, 10.5],
  [22, 78.7, 5.4, 18, 10.5],
  [10, 4.4, 20.2, 17, 11],
  [18, 27.6, 18.9, 17, 12],
  [3, 53.2, 19.8, 18, 11.5],
  [12, 76.7, 20.1, 19, 11],
  [24, 1.5, 33.4, 21.5, 13],
  [5, 29.0, 34.1, 17, 11],
  [20, 53.3, 33.4, 19, 12],
  [9, 78.9, 34.4, 19, 11],
  [14, 3.7, 48.3, 18, 10.5],
  [2, 27.3, 48.5, 19, 12],
  [17, 52.9, 47.2, 17, 12],
  [11, 76.0, 47.8, 20, 12],
  [23, 3.6, 61.9, 19, 11.5],
  [6, 28.6, 63.1, 20, 10.5],
  [19, 51.1, 62.7, 20, 10.5],
  [4, 78.2, 62.5, 20, 11.5],
  [13, 4.4, 76.5, 19, 10.5],
  [21, 27.6, 76.5, 17, 12],
  [8, 53.2, 77.3, 18, 11],
  [16, 76.4, 76.6, 20, 10.5],
]
