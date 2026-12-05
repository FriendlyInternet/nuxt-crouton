import { describe, it, expect } from 'vitest'
import type { DropdownMenuItem } from '@nuxt/ui'
import { insertPillExtras } from '../../app/utils/userPillExtras'

const header: DropdownMenuItem[] = [{ label: 'Ada', type: 'label' }]
const recent: DropdownMenuItem[] = [{ label: 'Recent', children: [] }]
const prefs: DropdownMenuItem[] = [{ label: 'Language' }, { label: 'Theme' }]
const signOut: DropdownMenuItem[] = [{ label: 'Sign out', icon: 'i-lucide-log-out' }]
const signOutHelper: DropdownMenuItem[] = [{ label: 'Sign out helper', icon: 'i-lucide-log-out' }]
const developer: DropdownMenuItem[] = [{ label: 'Developer', icon: 'i-lucide-glasses', children: [] }]

describe('insertPillExtras', () => {
  // covers: X1 (T4)
  it('puts the extras just above the sign-out group of the member menu', () => {
    const out = insertPillExtras([header, recent, prefs, signOut], [developer])
    expect(out).toEqual([header, recent, prefs, developer, signOut])
  })

  // covers: X2 (T5)
  it('returns the groups unchanged with no or empty extras', () => {
    const groups = [header, prefs, signOut]
    expect(insertPillExtras(groups)).toBe(groups)
    expect(insertPillExtras(groups, null)).toBe(groups)
    expect(insertPillExtras(groups, [])).toBe(groups)
    expect(insertPillExtras([], [developer])).toEqual([])
  })

  // covers: X3 (T6)
  it('works for the helper (PIN) menu shape: above "sign out helper"', () => {
    const helperHeader: DropdownMenuItem[] = [{ label: 'Bo · helper', type: 'label' }]
    const out = insertPillExtras([helperHeader, prefs, signOutHelper], [developer])
    expect(out).toEqual([helperHeader, prefs, developer, signOutHelper])
    expect(out.at(-1)).toBe(signOutHelper)
  })
})
