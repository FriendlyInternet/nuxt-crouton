/**
 * #5735 T4 (the function half) — folded wins over a button (#5675), so either choice
 * unfolds the tapped leaf from that width down to the next point. A list that names the
 * block id is replaced, at that width, by the other copies' pane ids: only the tapped
 * copy changes.
 */
import { describe, it, expect } from 'vitest'
import type { LayoutLeaf, LayoutNode, LayoutSplit, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { isLeafButton, isLeafCollapsed, prepareTiers, resolveLayoutAtWidth } from '../layout-responsive'
import { editAtWidth, setShownAs } from '../layout-sizes'

const leaf = (blockId: string, extra: Partial<LayoutLeaf> = {}): LayoutLeaf => ({ type: 'leaf', blockId, ...extra })
const split = (children: LayoutNode[]): LayoutSplit => ({ type: 'split', direction: 'horizontal', children })

const at = (tree: LayoutTree, w: number) => resolveLayoutAtWidth(prepareTiers(tree), w)
/** Every leaf (plan order, nested included) as `fold`, `button` or `block` at `w`. */
function shownAt(tree: LayoutTree, w: number): string[] {
  const r = at(tree, w)
  const c = new Set(r.collapsed)
  const b = new Set(r.buttons)
  return leavesOf(r.root).map(l => (isLeafCollapsed(l, c) ? 'fold' : isLeafButton(l, b, c) ? 'button' : 'block'))
}
/** Every leaf in plan order, nested boxes included. */
function leavesOf(n: LayoutNode): LayoutLeaf[] {
  if (n.type === 'leaf') return [n]
  return n.type === 'split' ? n.children.flatMap(leavesOf) : leavesOf(n.layout.root)
}

describe('setShownAs on a folded leaf (T4)', () => {
  const folded = (): LayoutTree => editAtWidth(
    { renderer: 'panes', root: split([leaf('calendar', { id: 'a' }), leaf('list', { id: 'b' })]) },
    719,
    v => ({ ...v, collapsed: ['a'] }),
  )

  for (const as of ['button', 'block'] as const) {
    it(`« ${as} » takes it out of collapsed from that width down to the next point`, () => {
      // 479 has its own `collapsed` (a and b), so it is not carried down to.
      const start = editAtWidth(folded(), 479, v => ({ ...v, collapsed: ['a', 'b'] }))
      const t = setShownAs(start, [0], 719, as)
      expect(shownAt(t, 600)[0]).toBe(as)
      expect(shownAt(t, 719)[0]).toBe(as)
      expect(shownAt(t, 600)[1]).toBe('block')
      expect(shownAt(t, 356)).toEqual(['fold', 'fold'])
      expect(shownAt(t, 1000)[0]).toBe('block')
    })
  }

  it('a folded leaf named by its block id unfolds and stays the only change', () => {
    const start = editAtWidth(
      { renderer: 'panes', root: split([leaf('calendar'), leaf('list')]) },
      479,
      v => ({ ...v, collapsed: ['calendar'] }),
    )
    const t = setShownAs(start, [0], 479, 'block')
    expect(shownAt(t, 356)).toEqual(['block', 'block'])
    expect(at(t, 356).collapsed).toEqual([])
  })
})

describe('setShownAs when a list names the block id (T4)', () => {
  const copies = (key: 'collapsed' | 'buttons'): LayoutTree => editAtWidth(
    {
      renderer: 'panes',
      root: split([
        leaf('calendar'),
        leaf('list', { id: 'l' }),
        { type: 'nested', label: 'Saved', layout: { renderer: 'panes', root: leaf('calendar') } },
      ]),
    },
    479,
    v => ({ ...v, [key]: ['calendar'] }),
  )

  it('collapsed names « calendar »: only the tapped copy unfolds, the others stay folded by pane id', () => {
    const start = copies('collapsed')
    expect(shownAt(start, 356)).toEqual(['fold', 'block', 'fold'])
    const t = setShownAs(start, [0], 479, 'button')
    expect(shownAt(t, 356)).toEqual(['button', 'block', 'fold'])
    const r = at(t, 356)
    expect(r.collapsed).not.toContain('calendar')
    expect(r.collapsed).toHaveLength(1)
    // The nested copy got its own pane id.
    const nested = ((t.root as LayoutSplit).children[2] as { layout: { root: LayoutLeaf } }).layout.root
    expect(nested.id).toBeTruthy()
    expect(r.collapsed).toEqual([nested.id])
    // Wider: nothing changed.
    expect(shownAt(t, 1000)).toEqual(['block', 'block', 'block'])
  })

  it('buttons names « calendar »: « Bloc » changes only the tapped copy', () => {
    const start = copies('buttons')
    expect(shownAt(start, 356)).toEqual(['button', 'block', 'button'])
    const t = setShownAs(start, [0], 479, 'block')
    expect(shownAt(t, 356)).toEqual(['block', 'block', 'button'])
    expect(at(t, 356).buttons).not.toContain('calendar')
  })
})
