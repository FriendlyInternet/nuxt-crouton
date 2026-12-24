/**
 * #5675 T2/T3 — `buttons` is a fifth size field that follows exactly the `collapsed`
 * rules in the points editor: an edit makes a point, removing / moving a point carries
 * it, and a structural edit keeps or prunes it. Each scenario is checked side by side
 * against the same scenario run on `collapsed`.
 */
import { describe, it, expect } from 'vitest'
import type { LayoutLeaf, LayoutNode, LayoutSplit, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { prepareTiers, resolveLayoutAtWidth } from '../layout-responsive'
import { dropBlock, removeNode } from '../layout-edit'
import { editAtWidth, editEverySize, movePoint, pointsOf, removePoint } from '../layout-sizes'

type ListField = 'collapsed' | 'buttons'

const leaf = (blockId: string): LayoutLeaf => ({ type: 'leaf', blockId })
const split = (children: LayoutNode[]): LayoutSplit => ({ type: 'split', direction: 'horizontal', children })
const fresh: LayoutTree = { renderer: 'panes', root: split([leaf('a'), leaf('b')]) }

const listAt = (tree: LayoutTree, w: number, f: ListField) =>
  resolveLayoutAtWidth(prepareTiers(tree), w)[f].slice().sort()
const setAt = (tree: LayoutTree, w: number, f: ListField, ids: string[]) =>
  editAtWidth(tree, w, v => ({ ...v, [f]: ids }))

describe('editAtWidth with buttons (T2)', () => {
  it('a buttons edit at 479 makes exactly one point', () => {
    const t = setAt(fresh, 479, 'buttons', ['a'])
    expect(pointsOf(t)).toEqual([479])
    expect(listAt(t, 0, 'buttons')).toEqual(['a'])
    expect(listAt(t, 479, 'buttons')).toEqual(['a'])
    expect(listAt(t, 480, 'buttons')).toEqual([])
    expect(listAt(t, 960, 'buttons')).toEqual([])
  })

  it('an edit at the base keeps a point\'s own buttons', () => {
    const withPoint = setAt(fresh, 479, 'buttons', ['b'])
    const t = setAt(withPoint, 960, 'buttons', ['a'])
    expect(listAt(t, 479, 'buttons')).toEqual(['b'])
    expect(listAt(t, 960, 'buttons')).toEqual(['a'])
  })
})

describe('buttons follow the collapsed rules (T3)', () => {
  for (const f of ['collapsed', 'buttons'] as const) {
    it(`removePoint: the band below takes the band above's ${f}`, () => {
      const t = setAt(setAt(fresh, 959, f, ['b']), 600, f, ['a'])
      expect(pointsOf(t)).toEqual([600, 959])
      const r = removePoint(t, 600)
      expect(pointsOf(r)).toEqual([959])
      expect(listAt(r, 0, f)).toEqual(['b'])
      expect(listAt(r, 959, f)).toEqual(['b'])
      expect(listAt(r, 960, f)).toEqual([])
    })

    it(`movePoint: the ${f} move with the point`, () => {
      const t = setAt(fresh, 600, f, ['a'])
      const { tree: m, point } = movePoint(t, 600, 700)
      expect(point).toBe(700)
      expect(pointsOf(m)).toEqual([700])
      expect(listAt(m, 700, f)).toEqual(['a'])
      expect(listAt(m, 701, f)).toEqual([])
    })

    it(`editEverySize: adding a leaf keeps ${f}; removing a leaf prunes it`, () => {
      const t = setAt(setAt(fresh, 479, f, ['a', 'b']), 700, f, ['a'])
      const added = editEverySize(t, r => dropBlock(r, [], 'c', 'right'))!
      expect(JSON.stringify(added.root)).toContain('"c"')
      expect(listAt(added, 0, f)).toEqual(['a', 'b'])
      expect(listAt(added, 600, f)).toEqual(['a'])

      const removed = editEverySize(t, r => removeNode(r, [0]))!
      const lists = (removed.breakpoints ?? []).map(bp => bp[f]).filter(Boolean)
      expect(lists.every(l => !l!.includes('a'))).toBe(true)
      expect(lists).toContainEqual([])
      expect(listAt(removed, 0, f)).toEqual(['b'])
    })
  }
})
