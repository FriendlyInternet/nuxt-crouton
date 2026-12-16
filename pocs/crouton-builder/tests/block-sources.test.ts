/**
 * #5206 (T5) — each bookings / sales block declares its own layout store `source`
 * in its `croutonLayoutBlocks` definition, so the Builder no longer keeps its own map
 * (was `BLOCK_SOURCES`, #3651 / #2599).
 *
 * Runs the REAL merge Nuxt does at build time (`defuFn(app, core, layout, bookings,
 * sales)`, highest layer first — same as sales-blocks.test.ts), then checks the
 * declared sources and that `withDefaultSources` fills every one of them in.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { defuFn } from 'defu'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import type { LayoutLeaf, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { withDefaultSources } from '@fyit/crouton-layout/app/utils/layout-sources'
import { boardLayoutStores } from '../app/utils/block-sources'

let registry: CroutonLayoutBlockRegistry

beforeAll(async () => {
  // app.config files call the Nuxt auto-import `defineAppConfig` (identity at runtime).
  ;(globalThis as any).defineAppConfig = (c: unknown) => c
  const layers = await Promise.all([
    import('../app/app.config'),
    import('../../../packages/crouton-core/app/app.config'),
    import('../../../packages/crouton-layout/app/app.config'),
    import('../../../packages/crouton-bookings/app/app.config'),
    import('../../../packages/crouton-sales/app/app.config'),
  ])
  const merged = defuFn(...(layers.map(m => m.default) as [object, ...object[]])) as {
    croutonLayoutBlocks: CroutonLayoutBlockRegistry
  }
  registry = merged.croutonLayoutBlocks
})

const EXPECTED: Record<string, string> = {
  // #5256: the composed « Calendar » block and the Map read the bookings store too
  'bookings-calendar': 'bookings',
  'bookings-map': 'bookings',
  'bookings-locations': 'bookings',
  'bookings-filters': 'bookings',
  'bookings-package-list': 'bookings',
  'bookings-calendar-only': 'bookings',
  'bookings-create': 'bookings',
  'sales-products': 'sales',
  'sales-order': 'sales',
  'sales-offline': 'sales',
}

describe('blocks declare their own store source (#5206)', () => {
  // covers: T5, T6 (#5256 adds bookings-calendar and bookings-map)
  it('the merged Builder registry declares bookings/sales on exactly the ten blocks', () => {
    const declared = Object.fromEntries(
      Object.entries(registry).filter(([, def]) => def.source).map(([id, def]) => [id, def.source]),
    )
    expect(declared).toEqual(EXPECTED)
  })

  // covers: T5
  it('the Builder\'s own bookings-list (Gigs · List) declares no source', () => {
    expect(registry['bookings-list']).toBeDefined()
    expect(registry['bookings-list']!.source).toBeUndefined()
  })

  // covers: T5
  it('withDefaultSources fills every one of the eight leaves, and the board needs both stores', () => {
    const ids = Object.keys(EXPECTED)
    const tree: LayoutTree = {
      renderer: 'panes',
      root: { type: 'split', direction: 'horizontal', children: ids.map(blockId => ({ type: 'leaf', blockId })) },
    }
    const filled = withDefaultSources(tree, registry)
    const leaves = (filled.root as { children: LayoutLeaf[] }).children
    expect(leaves.map(l => [l.blockId, l.source])).toEqual(ids.map(id => [id, EXPECTED[id]]))
    expect(boardLayoutStores(tree, registry)).toEqual([{ source: 'bookings' }, { source: 'sales' }])
  })
})
