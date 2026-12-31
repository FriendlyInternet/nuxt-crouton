import { describe, it, expect } from 'vitest'
import { savableTheme } from '../app/utils/savable-theme'

const PRIMARY = ['emerald', 'blue']
const NEUTRAL = ['slate', 'neutral']

describe('savableTheme (#6063)', () => {
  it('keeps a listed primary and neutral', () => {
    expect(savableTheme({ primary: 'blue', neutral: 'neutral' }, PRIMARY, NEUTRAL))
      .toEqual({ primary: 'blue', neutral: 'neutral' })
  })

  it('leaves out an unlisted primary', () => {
    expect(savableTheme({ primary: 'sintlukas', neutral: 'slate' }, PRIMARY, NEUTRAL))
      .toEqual({ neutral: 'slate' })
  })

  it('leaves out an unlisted neutral', () => {
    expect(savableTheme({ primary: 'blue', neutral: 'old-neutral' }, PRIMARY, NEUTRAL))
      .toEqual({ primary: 'blue' })
  })

  it('passes every other field through', () => {
    expect(savableTheme({ preset: 'custom', radius: 0.5, allowUserThemes: false, primary: 'sintlukas' }, PRIMARY, NEUTRAL))
      .toEqual({ preset: 'custom', radius: 0.5, allowUserThemes: false })
  })

  it('does not change its input', () => {
    const input = { primary: 'sintlukas', neutral: 'old-neutral', radius: 0.25 }
    const out = savableTheme(input, PRIMARY, NEUTRAL)
    expect(input).toEqual({ primary: 'sintlukas', neutral: 'old-neutral', radius: 0.25 })
    expect(out).not.toBe(input)
  })
})
