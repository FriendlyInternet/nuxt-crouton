/**
 * buildSeeAllItem (#5195): "Voir toute l'activité" opens the activity sheet when
 * crouton-events provides an opener, else links to the activity page; hidden when
 * not allowed (`activity:view`) or without a team.
 */
import { describe, it, expect, vi } from 'vitest'
import { buildSeeAllItem } from '../../app/utils/userPillRecent'

describe('buildSeeAllItem (#5195)', () => {
  // covers: T1
  it('with an opener: onSelect calls it once, and there is no link', () => {
    const open = vi.fn()
    const item = buildSeeAllItem({ label: 'See all', teamSlug: 't1', allowed: true, open })
    expect(item).not.toBeNull()
    expect(item!.to).toBeUndefined()
    expect(item!.label).toBe('See all')
    expect(item!.icon).toBe('i-lucide-list')
    ;(item!.onSelect as (e?: Event) => void)()
    expect(open).toHaveBeenCalledTimes(1)
  })

  // covers: T1
  it('without an opener: links to the activity page', () => {
    expect(buildSeeAllItem({ label: 'See all', teamSlug: 't1', allowed: true })).toEqual({
      label: 'See all', icon: 'i-lucide-list', to: '/admin/t1/activity'
    })
    expect(buildSeeAllItem({ label: 'See all', teamSlug: 't1', allowed: true, open: null })?.to).toBe('/admin/t1/activity')
  })

  // covers: T1
  it('null when not allowed or without a team', () => {
    const open = vi.fn()
    expect(buildSeeAllItem({ label: 'See all', teamSlug: 't1', allowed: false, open })).toBeNull()
    expect(buildSeeAllItem({ label: 'See all', teamSlug: null, allowed: true, open })).toBeNull()
    expect(buildSeeAllItem({ label: 'See all', teamSlug: '', allowed: true })).toBeNull()
    expect(open).not.toHaveBeenCalled()
  })
})
