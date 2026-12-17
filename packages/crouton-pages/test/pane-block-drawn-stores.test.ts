/**
 * #5264 G6/G7 — a saved page asks only for the store copies that are DRAWN.
 *
 * Runs `collectDrawnLayoutStores` (the call the pane block and the full-screen
 * editor make) with the REAL crouton-bookings block registry, plus a source scan
 * that both components use it.
 */
import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { collectLayoutStores } from '@fyit/crouton-core/app/utils/layout-stores'
import { collectDrawnLayoutStores, withDefaultSources } from '@fyit/crouton-layout/app/utils/layout-sources'
import { dropBlock, getNode } from '@fyit/crouton-layout/app/utils/layout-edit'

let blocks: CroutonLayoutBlockRegistry

beforeAll(async () => {
  // app.config calls the Nuxt auto-import `defineAppConfig` (identity at runtime).
  ;(globalThis as any).defineAppConfig = (c: unknown) => c
  blocks = (await import('../../crouton-bookings/app/app.config')).default.croutonLayoutBlocks as CroutonLayoutBlockRegistry
})

const leaf = (blockId: string, source?: string): LayoutNode => ({ type: 'leaf', blockId, ...(source ? { source } : {}) })
const split = (...children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'horizontal', children })
const sizedSplit = (a: number, ...children: LayoutNode[]): LayoutNode =>
  ({ type: 'split', direction: 'horizontal', children: children.map((c, i) => ({ ...c, defaultSize: i === 0 ? a : 100 - a })) })
/**
 * What the editor's *Join group* does to one leaf (crouton-layout `setLeafSource`, tested
 * there; that util is not in the package's exports map, so it is mirrored here).
 */
function setLeafSource(root: LayoutNode, path: number[], source: string): LayoutNode {
  if (!path.length) return { ...root, source } as LayoutNode
  const parent = getNode(root, path.slice(0, -1))!
  if (parent.type !== 'split' || root.type !== 'split') return root
  const [head, ...rest] = path
  const children = root.children.slice()
  children[head!] = setLeafSource(children[head!]!, rest, source)
  return { ...root, children }
}
const sources = (tree: LayoutTree) => collectDrawnLayoutStores(tree, blocks).map(s => s.source)

describe('G7 — only drawn roots ask for stores', () => {
  it('(a) Join on the only `bookings` leaf → only `bookings#2`, even with old checkpoints on `bookings`', () => {
    const before = leaf('bookings-calendar', 'bookings')
    const root = setLeafSource(before, [], 'bookings#2')
    const tree: LayoutTree = {
      renderer: 'panes',
      root,
      breakpoints: [
        { minWidth: 768, root: leaf('bookings-calendar', 'bookings') }, // same shape
        { minWidth: 1024, root: split(leaf('bookings-calendar', 'bookings'), leaf('bookings-calendar', 'bookings')) }, // other shape
      ],
    }
    expect(sources(tree)).toEqual(['bookings#2'])
    // today's path would also ask for the undrawn `bookings` copy
    expect(collectLayoutStores(withDefaultSources(tree, blocks)).map(s => s.source)).toEqual(['bookings', 'bookings#2'])
  })

  it('(b) a centre swap that changes a blockId leaves old checkpoints a different shape → nothing from them', () => {
    const old = split(leaf('bookings-calendar', 'bookings#2'), leaf('bookings-calendar', 'bookings'))
    const root = dropBlock(old, [0], 'bookings-list', 'center', blocks['bookings-list'])
    const tree: LayoutTree = {
      renderer: 'panes',
      root: setLeafSource(root, [0], 'bookings'),
      breakpoints: [{ minWidth: 768, root: sizedSplit(30, leaf('bookings-calendar', 'bookings#2'), leaf('bookings-calendar', 'bookings')) }],
    }
    expect(sources(tree)).toEqual(['bookings'])
  })

  it('(c) a tree saved before this with same-shape checkpoints → the same list as today', () => {
    const tree: LayoutTree = {
      renderer: 'panes',
      root: split(leaf('bookings-calendar', 'bookings'), leaf('bookings-calendar', 'bookings#mine')),
      sources: { 'bookings#mine': { options: { scope: 'personal' } } },
      breakpoints: [{ minWidth: 768, root: sizedSplit(40, leaf('bookings-calendar', 'bookings'), leaf('bookings-calendar', 'bookings#mine')) }],
    }
    expect(collectDrawnLayoutStores(tree, blocks)).toEqual(collectLayoutStores(withDefaultSources(tree, blocks)))
  })
})

describe('G6 — a page saved before groups is unchanged', () => {
  it('all-`bookings` tree, no `sources`, a source-less List leaf → one `bookings` copy, no new keys, List still sourceless', () => {
    const tree: LayoutTree = {
      renderer: 'panes',
      root: split(leaf('bookings-calendar'), leaf('bookings-calendar', 'bookings'), leaf('bookings-list')),
    }
    expect(collectDrawnLayoutStores(tree, blocks)).toEqual([{ source: 'bookings' }])
    const filled = withDefaultSources(tree, blocks)
    expect('sources' in filled).toBe(false)
    expect((filled.root as { children: LayoutNode[] }).children[2]).toEqual({ type: 'leaf', blockId: 'bookings-list' })
    expect(blocks['bookings-list']!.source).toBeUndefined()
  })
})

describe('the page\'s real call sites use it', () => {
  it.each([
    '../app/components/Blocks/Render/PaneBlock.vue',
    '../app/components/Blocks/Views/PaneLayoutFullscreen.vue',
  ])('%s calls collectDrawnLayoutStores', (rel) => {
    const src = readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
    expect(src).toMatch(/collectDrawnLayoutStores\(/)
    expect(src).not.toMatch(/collectLayoutStores\(/)
  })
})
