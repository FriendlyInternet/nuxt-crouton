/**
 * pillSpaceCss — the space the fixed user pill takes at the bottom (#5077, T1)
 *
 * Rule: the pill sets `--crouton-pill-space` on `:root` from fixed values per
 * state — 0px from `lg` up, 3.5rem below `lg`, 2.75rem below `sm`, each plus the
 * part of the home-indicator inset the pill sits above; 0px when hidden.
 * Nothing is measured: the result is a plain string.
 */
import { describe, it, expect } from 'vitest'
import { pillSpaceCss } from '../../app/utils/pillSpace'

const SAFE = 'max(0px, calc(env(safe-area-inset-bottom) - 1.25rem))'

describe('pillSpaceCss (T1)', () => {
  // covers: T1
  it('shown: 0px at the root, 3.5rem below lg and 2.75rem below sm, plus the safe-area part', () => {
    expect(pillSpaceCss('shown')).toBe(
      ':root{--crouton-pill-space:0px}'
      + `@media (width < 64rem){:root{--crouton-pill-space:calc(3.5rem + ${SAFE})}}`
      + `@media (width < 40rem){:root{--crouton-pill-space:calc(2.75rem + ${SAFE})}}`
    )
  })

  // covers: T1
  it('hidden: only 0px, no media queries', () => {
    expect(pillSpaceCss('hidden')).toBe(':root{--crouton-pill-space:0px}')
  })

  // covers: T1
  it('is a pure string — same input, same output, no element measured', () => {
    expect(typeof pillSpaceCss('shown')).toBe('string')
    expect(pillSpaceCss('shown')).toBe(pillSpaceCss('shown'))
    expect(pillSpaceCss('hidden')).toBe(pillSpaceCss('hidden'))
  })
})
