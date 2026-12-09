import { describe, it, expect } from 'vitest'
import { existsSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'

// #4841: one composable name, one definition across the layers. Two packages
// both defining app/composables/useTeamContext.ts made the winner depend on
// layer order, so a package check that layers auth above core broke.
describe('useTeamContext has one definition', () => {
  // covers: T1
  it('only crouton-core defines app/composables/useTeamContext.ts', () => {
    const packagesDir = resolve(import.meta.dirname, '../..')
    const definers = readdirSync(packagesDir)
      .filter(pkg => existsSync(resolve(packagesDir, pkg, 'app/composables/useTeamContext.ts')))
      .sort()

    expect(definers).toEqual(['crouton-core'])
  })
})
