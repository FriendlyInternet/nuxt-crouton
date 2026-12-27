/**
 * #5851 T15 — « Largeur » follows the page's layout gap: `leafShareAt(root, path, w, r, reg, gap)`
 * works out the row's width as the page draws it (the outer padding and the gaps between taken
 * off), so the field is there exactly where the page draws the row side by side.
 *
 * Runs the real `layout-share` → `layout-responsive` (`nodeWidthsAt`) → `layout-viability` code.
 */
import { describe, it, expect } from 'vitest'
import type { LayoutLeaf, LayoutNode } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { leafShareAt } from '../layout-share'

const block = (id: string, minWidth?: number) => ({
  id, name: id, description: '', icon: '', component: 'TestBlock', ...(minWidth != null ? { minWidth } : {}),
})
const registry = {
  'cal': block('cal', 520),
  'loc': block('loc', 220),
  'chart': block('chart', 280),
  'bookings-filters': block('bookings-filters', 40),
} as unknown as CroutonLayoutBlockRegistry

const leaf = (blockId: string, defaultSize?: number, id?: string): LayoutLeaf =>
  ({ type: 'leaf', blockId, ...(id ? { id } : {}), ...(defaultSize != null ? { defaultSize } : {}) })
const row = (children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'horizontal', children })
const NONE = { collapsed: [] as string[], buttons: [] as string[] }

/** « Calendar » (520) | « Calendar » (520). */
const calendars = () => row([leaf('cal', 50), leaf('cal', 50)])

describe('T15 — « Largeur » takes the layout gap (#5851)', () => {
  it('gap 12: no field at 1063 (the row is 1039, stacked), a field at 1064 (least 50, most 50)', () => {
    expect(leafShareAt(calendars(), [0], 1063, NONE, registry, 12)).toBeNull()
    const s = leafShareAt(calendars(), [0], 1064, NONE, registry, 12)
    expect(s).not.toBeNull()
    expect(s!.least).toBe(50)
    expect(s!.most).toBe(50)
  })

  it('gap 8: no field at 1055, a field at 1056', () => {
    expect(leafShareAt(calendars(), [0], 1055, NONE, registry, 8)).toBeNull()
    expect(leafShareAt(calendars(), [0], 1056, NONE, registry, 8)).not.toBeNull()
  })

  it('no gap: a field from 1040, as before', () => {
    expect(leafShareAt(calendars(), [0], 1039, NONE, registry)).toBeNull()
    expect(leafShareAt(calendars(), [0], 1040, NONE, registry)).not.toBeNull()
    // The old call (gap 0) and no 6th argument agree.
    expect(leafShareAt(calendars(), [0], 1040, NONE, registry, 0)).toEqual(leafShareAt(calendars(), [0], 1040, NONE, registry))
    // Without the gap the old code shows a field at 1063 — the case the gap fixes.
    expect(leafShareAt(calendars(), [0], 1063, NONE, registry)).not.toBeNull()
  })

  it('a row with a button: the least is worked out from the inner width', () => {
    const root = row([leaf('loc', 10), leaf('bookings-filters', 30, 'f'), leaf('chart', 60)])
    const sets = { collapsed: [] as string[], buttons: ['f'] }
    // No gap: 220 / 1000 → 22 %.
    expect(leafShareAt(root, [0], 1000, sets, registry)!.least).toBe(22)
    // Gap 12: the panes share 1000 − 2·12 − 12 = 964 → 220 / 964 → 23 %.
    expect(leafShareAt(root, [0], 1000, sets, registry, 12)!.least).toBe(23)
  })
})
