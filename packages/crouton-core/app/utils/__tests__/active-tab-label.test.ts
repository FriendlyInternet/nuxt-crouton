/**
 * #4677 — on a phone CroutonTabsPanel hides the tab row and the bar names the
 * active page instead. activeTabLabel picks that name from the tabs + route.
 */
import { describe, it, expect } from 'vitest'
import { activeTabLabel } from '../active-tab-label'

const teamTabs = [
  { label: 'Leden', to: '/admin/t/team', exact: true },
  { label: 'Rollen', to: '/admin/t/team/roles' },
  { label: 'Uitnodigingen', to: '/admin/t/team/invitations' }
]

describe('activeTabLabel', () => {
  // covers: T1
  it('U1: an exact tab matches its own path (with or without trailing /), not a child', () => {
    const tabs = [{ label: 'Leden', to: '/admin/t/team', exact: true }]
    expect(activeTabLabel(tabs, '/admin/t/team')).toBe('Leden')
    expect(activeTabLabel(tabs, '/admin/t/team/')).toBe('Leden')
    expect(activeTabLabel(tabs, '/admin/t/team/roles')).toBeUndefined()
  })

  // covers: T1
  it('U2: a child route names its own tab, not the exact index tab', () => {
    expect(activeTabLabel(teamTabs, '/admin/t/team/roles')).toBe('Rollen')
    expect(activeTabLabel(teamTabs, '/admin/t/team')).toBe('Leden')
  })

  // covers: T1
  it('U3: the longest matching prefix wins', () => {
    const tabs = [
      { label: 'Admin', to: '/admin/t' },
      { label: 'Vertalingen', to: '/admin/t/translations' }
    ]
    expect(activeTabLabel(tabs, '/admin/t/translations/nl')).toBe('Vertalingen')
    // a sibling that only shares a string prefix is not a child route
    expect(activeTabLabel(tabs, '/admin/t/translationsx')).toBe('Admin')
  })

  // covers: T1
  it('U4: grouped tabs work, and no match gives undefined', () => {
    const grouped = [[teamTabs[0]!, teamTabs[1]!], [teamTabs[2]!, { label: 'No link' }]]
    expect(activeTabLabel(grouped, '/admin/t/team/invitations')).toBe('Uitnodigingen')
    expect(activeTabLabel(grouped, '/admin/t/bookings')).toBeUndefined()
  })
})
