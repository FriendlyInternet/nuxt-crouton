/**
 * #6011 — the page tools give a stored layout its groups (`joinStoreGroups`):
 * a source-less leaf gets its block's declared `source`, else joins the first
 * group in tree order of the store its `joinsStore` names, else stays as is.
 */
import { describe, it, expect } from 'vitest'
import type { LayoutLeaf, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockDefinition, CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { checkLayoutForPageTools, joinStoreGroups } from '../layout-join-groups'
import { dropWithGroup, type StoreFeeds } from '../layout-groups'

const def = (id: string, extra: Partial<CroutonLayoutBlockDefinition> = {}): CroutonLayoutBlockDefinition =>
  ({ id, name: id, description: '', icon: '', component: 'X', ...extra })

const registry: CroutonLayoutBlockRegistry = {
  'bookings-locations': def('bookings-locations', { source: 'bookings' }),
  'bookings-list': def('bookings-list', { joinsStore: 'bookings' }),
  'bookings-chart': def('bookings-chart', { joinsStore: 'bookings' }),
  'stats': def('stats'),
}
const fed = new Set(['bookings-locations', 'bookings-list', 'bookings-chart'])
const storeFeeds: StoreFeeds = (storeId, blockId) => storeId === 'bookings' && fed.has(blockId)

const leaf = (blockId: string, source?: string): LayoutLeaf => ({ type: 'leaf', blockId, ...(source ? { source } : {}) })
const split = (...children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'horizontal', children })
const tree = (root: LayoutNode, extra: Partial<LayoutTree> = {}): LayoutTree => ({ renderer: 'panes', root, ...extra })

/** The editor's tree: each block dropped to the right of the last pane, with `dropWithGroup`. */
function editorTree(order: string[]): LayoutNode {
  let root: LayoutNode | null = null
  order.forEach((blockId, i) => {
    const path = i <= 1 ? [] : [i - 1]
    root = dropWithGroup(root, path, blockId, 'right', registry[blockId], storeFeeds, null)
  })
  return root!
}

function stripSources(node: LayoutNode): LayoutNode {
  if (node.type === 'leaf') {
    const { source: _s, ...rest } = node
    return rest
  }
  if (node.type === 'split') return { ...node, children: node.children.map(stripSources) }
  return node
}

function sourcesOf(node: LayoutNode): Array<string | undefined> {
  if (node.type === 'leaf') return [node.source]
  if (node.type === 'split') return node.children.flatMap(sourcesOf)
  return sourcesOf(node.layout.root)
}

describe('T1 joinStoreGroups — the page tools give a stored layout its groups', () => {
  // covers: T1
  it('(a) locations, list, chart → all three join bookings, equal to the editor\'s tree', () => {
    const editor = editorTree(['bookings-locations', 'bookings-list', 'bookings-chart'])
    expect(sourcesOf(editor)).toEqual(['bookings', 'bookings', 'bookings'])
    const stored = joinStoreGroups(tree(stripSources(editor)), registry)
    expect(stored.root).toEqual(editor)
  })

  // covers: T1
  it('(b) list, locations, chart → the list joins bookings too (the editor gives it none in that order)', () => {
    const editor = editorTree(['bookings-list', 'bookings-locations', 'bookings-chart'])
    expect(sourcesOf(editor)).toEqual([undefined, 'bookings', 'bookings'])
    const stored = joinStoreGroups(tree(stripSources(editor)), registry)
    expect(sourcesOf(stored.root)).toEqual(['bookings', 'bookings', 'bookings'])
  })

  // covers: T1
  it('(c) a list alone, and list + chart, stay without a source', () => {
    const alone = tree(leaf('bookings-list'))
    expect(joinStoreGroups(alone, registry)).toBe(alone)
    const pair = tree(split(leaf('bookings-list'), leaf('bookings-chart')))
    expect(sourcesOf(joinStoreGroups(pair, registry).root)).toEqual([undefined, undefined])
  })

  // covers: T1
  it('(d) a breakpoint root gets the same sources; an inline nested layout is filled, a saved-block copy is not', () => {
    const t = tree(split(leaf('bookings-locations'), leaf('bookings-list')), {
      breakpoints: [{ minWidth: 768, root: split(leaf('bookings-list'), leaf('bookings-chart')) }],
    })
    const out = joinStoreGroups(t, registry)
    expect(sourcesOf(out.root)).toEqual(['bookings', 'bookings'])
    expect(sourcesOf(out.breakpoints![0]!.root!)).toEqual(['bookings', 'bookings'])
    expect(out.breakpoints![0]!.minWidth).toBe(768)

    const inline: LayoutNode = { type: 'nested', layout: tree(split(leaf('bookings-list'), leaf('bookings-chart'))) }
    const saved: LayoutNode = { type: 'nested', ref: 'saved-block-x', layout: tree(leaf('bookings-list')) }
    const n = joinStoreGroups(tree(split(leaf('bookings-locations'), inline, saved)), registry)
    const [, gotInline, gotSaved] = (n.root as Extract<LayoutNode, { type: 'split' }>).children
    expect(sourcesOf(gotInline!)).toEqual(['bookings', 'bookings'])
    expect(gotSaved).toBe(saved)
  })

  // covers: T1
  it('(d) a saved-block copy\'s leaves still count for the groups', () => {
    const saved: LayoutNode = { type: 'nested', ref: 'saved-block-x', layout: tree(leaf('stats', 'bookings#3')) }
    const out = joinStoreGroups(tree(split(saved, leaf('bookings-list'))), registry)
    expect(sourcesOf(out.root)).toEqual(['bookings#3', 'bookings#3'])
  })

  // covers: T1
  it('(e) groups bookings and bookings#2 → a source-less list joins the first; tree.sources untouched', () => {
    const sources = { 'bookings': { options: { scope: 'personal' } }, 'bookings#2': { options: {} } }
    const t = tree(split(leaf('bookings-locations'), leaf('bookings-chart', 'bookings#2'), leaf('bookings-list')), { sources })
    const out = joinStoreGroups(t, registry)
    expect(sourcesOf(out.root)).toEqual(['bookings', 'bookings#2', 'bookings'])
    expect(out.sources).toBe(sources)

    const second = tree(split(leaf('bookings-chart', 'bookings#2'), leaf('bookings-locations'), leaf('bookings-list')))
    expect(sourcesOf(joinStoreGroups(second, registry).root)).toEqual(['bookings#2', 'bookings', 'bookings#2'])
  })

  // covers: T1
  it('(f) a leaf with a source keeps it; a block no store feeds gets none', () => {
    const t = tree(split(leaf('bookings-locations'), leaf('bookings-list', 'bookings#2'), leaf('stats')))
    expect(sourcesOf(joinStoreGroups(t, registry).root)).toEqual(['bookings', 'bookings#2', undefined])
  })

  // covers: T1
  it('(g) a tree with nothing to fill comes back as the same object', () => {
    const t = tree(split(leaf('bookings-locations', 'bookings'), leaf('stats')), {
      breakpoints: [{ minWidth: 768, root: leaf('stats') }],
    })
    expect(joinStoreGroups(t, registry)).toBe(t)
  })

  // covers: T1
  it('checkLayoutForPageTools stores the grouped tree, and leaves a refused layout alone', () => {
    const ok = checkLayoutForPageTools(tree(split(leaf('bookings-locations'), leaf('bookings-list'))), registry)
    expect(ok.ok).toBe(true)
    expect(sourcesOf(ok.tree!.root)).toEqual(['bookings', 'bookings'])

    const refused = checkLayoutForPageTools(tree(split(leaf('bookings-locations'), leaf('nope'))), registry)
    expect(refused.ok).toBe(false)
    expect(sourcesOf(refused.tree!.root)).toEqual([undefined, undefined])
  })
})
