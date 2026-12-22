/**
 * T1 (#5504) — `splitStacks` is the page's own stack threshold: a horizontal split stacks
 * exactly below `Math.round(deriveSizing(split).softMinWidth)`, the width the published
 * renderer switches at. Never the capped `panelMinSizePct` sum (Calendar + Options: the page
 * stacks below 560, that sum only below 400).
 */
import { describe, it, expect } from 'vitest'
import type { LayoutNode, LayoutSplit } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { deriveSizing, minWidthResolver, splitStacks } from '../layout-viability'

const registry: CroutonLayoutBlockRegistry = {
  calendar: { id: 'calendar', name: 'Calendar', description: '', icon: '', component: 'C', minWidth: 520 },
  options: { id: 'options', name: 'Options', description: '', icon: '', component: 'O', minWidth: 40 },
  free: { id: 'free', name: 'Free', description: '', icon: '', component: 'F' },
}
const minWidthFor = minWidthResolver(registry)

const leaf = (blockId: string, extra: Partial<LayoutNode> = {}): LayoutNode => ({ type: 'leaf', blockId, ...extra } as LayoutNode)
const row = (...children: LayoutNode[]): LayoutSplit => ({ type: 'split', direction: 'horizontal', children })

/** The smallest width at which the split no longer stacks. */
function switchPoint(split: LayoutSplit): number {
  let w = 1
  while (splitStacks(split, w, minWidthFor)) w++
  return w
}

describe('splitStacks — the page\'s stack threshold (#5504)', () => {
  // covers: T1
  it('two 520 px Calendars: 390 and 1039 stack, 1040 does not', () => {
    const s = row(leaf('calendar'), leaf('calendar'))
    expect(splitStacks(s, 390, minWidthFor)).toBe(true)
    expect(splitStacks(s, 1039, minWidthFor)).toBe(true)
    expect(splitStacks(s, 1040, minWidthFor)).toBe(false)
  })

  // covers: T1
  it('Calendar + Options (520 + 40): 450 and 559 stack, 560 does not', () => {
    const s = row(leaf('calendar'), leaf('options'))
    expect(splitStacks(s, 450, minWidthFor)).toBe(true)
    expect(splitStacks(s, 559, minWidthFor)).toBe(true)
    expect(splitStacks(s, 560, minWidthFor)).toBe(false)
  })

  // covers: T1
  it('520 + a block with no minWidth stacks at 390', () => {
    expect(splitStacks(row(leaf('calendar'), leaf('free')), 390, minWidthFor)).toBe(true)
  })

  // covers: T1
  it('an authored minSize changes nothing', () => {
    const plain = row(leaf('calendar'), leaf('options'))
    const authored = row(leaf('calendar', { minSize: 80 }), leaf('options', { minSize: 60 }))
    expect(switchPoint(authored)).toBe(switchPoint(plain))
    expect(splitStacks(authored, 559, minWidthFor)).toBe(true)
    expect(splitStacks(authored, 560, minWidthFor)).toBe(false)
  })

  // covers: T1
  it('a vertical split never stacks; an unmeasured width (0) never stacks', () => {
    const vertical: LayoutSplit = { type: 'split', direction: 'vertical', children: [leaf('calendar'), leaf('calendar')] }
    expect(splitStacks(vertical, 100, minWidthFor)).toBe(false)
    expect(splitStacks(row(leaf('calendar'), leaf('calendar')), 0, minWidthFor)).toBe(false)
    expect(splitStacks(leaf('calendar'), 100, minWidthFor)).toBe(false)
  })

  // covers: T1
  it('for each tree the switch point equals the page\'s Math.round(softMinWidth)', () => {
    const trees: LayoutSplit[] = [
      row(leaf('calendar'), leaf('calendar')),
      row(leaf('calendar'), leaf('options')),
      row(leaf('calendar'), leaf('free')),
      row(leaf('calendar', { minSize: 80 }), leaf('options')),
      row(leaf('options'), { type: 'split', direction: 'vertical', children: [leaf('calendar'), leaf('options')] }),
      row(leaf('options'), row(leaf('calendar'), leaf('options'))),
    ]
    for (const t of trees)
      expect(switchPoint(t)).toBe(Math.round(deriveSizing(t, registry).softMinWidth))
  })
})
