// #5346 — the shared slugify. The first block locks today's results for text without accents
// (written before the change; it must keep passing unchanged).
import { describe, it, expect } from 'vitest'
import { isSlugOf, slugify } from '../shared/utils/slugify'

describe('slugify — results without accents stay the same (#5346)', () => {
  it.each([
    ['Start Here!', 'start-here'],
    ['  Hello  World  ', 'hello-world'],
    ['a_b', 'a-b'],
    ['--x--', 'x'],
    ['forest-walks', 'forest-walks'],
  ])('%j → %j', (input, expected) => {
    expect(slugify(input)).toBe(expected)
  })
})

describe('slugify — accented letters keep their base letter (#5346)', () => {
  it('"Promenades en forêt" → promenades-en-foret', () => {
    expect(slugify('Promenades en forêt')).toBe('promenades-en-foret')
  })

  it('"Ça coûte €5" → ca-coute-5', () => {
    expect(slugify('Ça coûte €5')).toBe('ca-coute-5')
  })
})

describe('isSlugOf — option values keep following their label (#5346 case 10)', () => {
  it('a value made by the old rule from an accented label still follows it', () => {
    expect(isSlugOf('fort', 'Forêt')).toBe(true)
  })

  it('a value made by the new rule follows it', () => {
    expect(isSlugOf('foret', 'Forêt')).toBe(true)
  })

  it('a hand-typed value does not follow', () => {
    expect(isSlugOf('custom', 'Forêt')).toBe(false)
  })
})
