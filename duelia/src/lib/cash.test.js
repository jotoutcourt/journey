import { describe, it, expect } from 'vitest'
import { cashMatch } from './cash.js'
import { answerPts } from './duel.js'

describe('cash', () => {
  it('accepte les fautes légères', () => {
    expect(cashMatch('pikachu', 'Pikachu')).toBe(true)
    expect(cashMatch('pikatchu', 'Pikachu')).toBe(true)
    expect(cashMatch('Dracofeu', 'Dracaufeu')).toBe(true)
    expect(cashMatch('dracuafeu', 'Dracaufeu')).toBe(true)
    expect(cashMatch('evoli', 'Évoli')).toBe(true)
    expect(cashMatch('nidoran f', 'Nidoran♀')).toBe(true)
    expect(cashMatch('mr mime', 'M. Mime')).toBe(true)
  })
  it('refuse les autres Pokémon', () => {
    expect(cashMatch('raichu', 'Pikachu')).toBe(false)
    expect(cashMatch('mew', 'Mewtwo')).toBe(false)
    expect(cashMatch('salameche', 'Reptincel')).toBe(false)
    expect(cashMatch('', 'Pikachu')).toBe(false)
    expect(cashMatch('abo', 'Abra')).toBe(false)
  })
  it('double les points d\'un cash juste', () => {
    expect(answerPts({ choice: 2, t: 3000 }, 2, 1)).toBe(14)
    expect(answerPts({ choice: 12, t: 3000 }, 2, 1)).toBe(28)
    expect(answerPts({ choice: 20, t: 3000 }, 2, 1)).toBe(0)
    expect(answerPts({ choice: 11, t: 3000 }, 2, 1)).toBe(0)
    expect(answerPts({ choice: -1, t: 10000 }, 2, 1)).toBe(0)
  })
})
