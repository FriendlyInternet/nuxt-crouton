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
    // Gap 12: the row is 1000 − 2·12 = 976; its 3 children have 2 lines, each one gap wide
    // (step 11b), so the panels share 976 − 2·12 = 952, and the floor is the page's 220 − 12:
    // 208 / 952 → 22 % (23 % before the line counted, one gap per line).
    expect(leafShareAt(root, [0], 1000, sets, registry, 12)!.least).toBe(22)
  })
})

const loc = () => row([leaf('loc', 50), leaf('chart', 50)])

describe('T5 — « Largeur » counts one gap per line, like the splitter (step 11b of #3955)', () => {
  it('« Locations » (220) | « Bookings chart » (280), 50/50, width 648, gap 24 → least 35, most 55', () => {
    // The row is 648 − 2·24 = 600; the panels share 600 − 24 = 576.
    // least = ceil((220 − 24) / 576) = 35; chart least = ceil((280 − 24) / 576) = 45 → most 55.
    const s = leafShareAt(loc(), [0], 648, NONE, registry, 24)
    expect(s).not.toBeNull()
    expect(s!.least).toBe(35)
    expect(s!.most).toBe(55)
  })

  it('the same row without a gap keeps the old sum: least 37, most 53', () => {
    const s = leafShareAt(loc(), [0], 600, NONE, registry)
    expect(s!.least).toBe(37)
    expect(s!.most).toBe(53)
  })
})
