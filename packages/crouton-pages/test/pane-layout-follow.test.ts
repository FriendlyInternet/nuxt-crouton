// @vitest-environment node
/**
 * #6081 T1–T2 — `followPaneLayout(layout, rows, blocks)`: the editor block and the preview
 * show each saved block on the page at its current version. Display only: the input is
 * never changed, nothing from a row leaks in by reference, and "nothing to follow" gives
 * back the very same object (a drag in the inline box needs that identity).
 */
import { describe, it, expect } from 'vitest'
import type { LayoutNested, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { savedBlockCopy, type SavedLayoutBlock } from '../../crouton-layout/app/utils/layout-groups'
// Relative: `layout-groups` is not an exported subpath of crouton-layout.
import { followPaneLayout } from '../app/utils/pane-layout-edit'

const registry = {
  list: { id: 'list', name: 'List', description: '', icon: '', component: 'X' },
  text: { id: 'text', name: 'Text', description: '', icon: '', component: 'X' },
} as unknown as CroutonLayoutBlockRegistry

const leaf = (blockId: string): LayoutNode => ({ type: 'leaf', blockId })
const split = (children: LayoutNode[], sizes?: number[]): LayoutNode => ({
  type: 'split',
  direction: 'horizontal',
  children: sizes ? children.map((c, i) => ({ ...c, defaultSize: sizes[i] })) : children,
})
const row = (id: string, root: LayoutNode, name = id): SavedLayoutBlock =>
  ({ id, name, icon: 'i-lucide-layout-template', tree: { renderer: 'panes', root } })
const stored = (saved: SavedLayoutBlock): LayoutNested => savedBlockCopy(saved).copy

const OLD = row('saved-block-a', leaf('text'), 'Old name')
const NEW = row('saved-block-a', split([leaf('text'), leaf('list'), leaf('text')]), 'New name')

/** A page box: a list next to the saved block, other widths at 720. */
const pageWith = (saved: SavedLayoutBlock): LayoutTree => ({
  renderer: 'panes',
  root: split([leaf('list'), stored(saved)], [40, 60]),
  breakpoints: [{ minWidth: 720, root: split([leaf('list'), stored(saved)], [25, 75]) }],
})

function refNode(node: LayoutNode | undefined): LayoutNested {
  const n = (node as { children: LayoutNode[] }).children[1] as LayoutNested
  expect(n.ref).toBe('saved-block-a')
  return n
}

/** Every object reachable from `v`. */
function objectsIn(v: unknown, out = new Set<object>()): Set<object> {
  if (typeof v === 'object' && v !== null && !out.has(v)) {
    out.add(v)
    Object.values(v).forEach(c => objectsIn(c, out))
  }
  return out
}

describe('T1 — a changed row is shown in every root', () => {
  // covers: T1
  it('gives the new blocks in root and each breakpoint root, keeps the page widths, and is stable', () => {
    const input = pageWith(OLD)
    const out = followPaneLayout(input, [NEW], registry) as LayoutTree
    expect(out).not.toBe(input)
    const main = refNode(out.root)
    expect(main).toMatchObject({ label: 'New name', defaultSize: 60 })
    expect(main.layout.root).toEqual(NEW.tree.root)
    const bp = refNode(out.breakpoints![0]!.root)
    expect(bp).toMatchObject({ label: 'New name', defaultSize: 75 })
    expect(bp.layout.root).toEqual(NEW.tree.root)
    expect((out.root as { children: LayoutNode[] }).children[0]).toMatchObject({ blockId: 'list', defaultSize: 40 })
    // Following the result again changes nothing: the same object comes back.
    expect(followPaneLayout(out, [NEW], registry)).toBe(out)
  })
})

describe('T2 — nothing to follow gives back the input itself', () => {
  const plain: LayoutTree = { renderer: 'panes', root: split([leaf('list'), leaf('text')]) }

  // covers: T2
  it('no rows', () => {
    const input = pageWith(OLD)
    expect(followPaneLayout(input, [], registry)).toBe(input)
  })

  // covers: T2
  it('no saved block in the layout', () => {
    expect(followPaneLayout(plain, [NEW], registry)).toBe(plain)
  })

  // covers: T2
  it('a ref with no row', () => {
    const input = pageWith(OLD)
    expect(followPaneLayout(input, [row('saved-block-other', leaf('list'))], registry)).toBe(input)
  })

  // covers: T2
  it('a row equal to the copy', () => {
    const input = pageWith(OLD)
    expect(followPaneLayout(input, [OLD], registry)).toBe(input)
  })

  // covers: T2
  it('an invalid layout, or none', () => {
    const bad = { renderer: 'panes', root: { type: 'nope' } }
    expect(followPaneLayout(bad, [NEW], registry)).toBe(bad)
    expect(followPaneLayout(null, [NEW], registry)).toBe(null)
  })

  // covers: T2
  it('never mutates the input and shares no object with a row', () => {
    const input = pageWith(OLD)
    const before = JSON.parse(JSON.stringify(input))
    const rowObjects = objectsIn(NEW)
    const out = followPaneLayout(input, [NEW], registry)
    expect(input).toEqual(before)
    for (const o of objectsIn(out)) expect(rowObjects.has(o)).toBe(false)
  })
})
