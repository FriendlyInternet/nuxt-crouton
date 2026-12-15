/**
 * #2599 — the sales till blocks in the Builder block row (under the Sales group).
 *
 * Runs the REAL merge Nuxt does at build time (`defuFn(app, core, layout, bookings,
 * sales)`, highest layer first — same as bookings-blocks.test.ts), then reads the
 * result through the same `paletteBlocksOf` + `groupPaletteBlocks` the block row
 * uses. Showing a block goes through `withDefaultSources`, which fills its declared source (#5206).
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { defuFn } from 'defu'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import type { LayoutNode } from '@fyit/crouton-core/app/types/layout'
import { paletteBlocksOf } from '../app/utils/palette-blocks'
import { groupPaletteBlocks } from '../app/utils/palette-groups'
import { withDefaultSources } from '@fyit/crouton-layout/app/utils/layout-sources'

const salesPkg = resolve(__dirname, '../../../packages/crouton-sales')

let registry: CroutonLayoutBlockRegistry

beforeAll(async () => {
  // app.config files call the Nuxt auto-import `defineAppConfig` (identity at runtime).
  ;(globalThis as any).defineAppConfig = (c: unknown) => c
  const layers = await Promise.all([
    import('../app/app.config'),
    // Relative paths: the packages don't export their app.config (Nuxt reads it by layer path).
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

const SALES_BLOCKS = {
  'sales-products': { label: 'Products', component: 'SalesLayoutProducts' },
  'sales-order': { label: 'Order', component: 'SalesLayoutOrder' },
  'sales-offline': { label: 'Offline banner', component: 'SalesLayoutOffline' },
} as const

// `Sales` + path under app/components (the package's component prefix).
const componentFile = (component: string) =>
  resolve(salesPkg, 'app/components', component.replace(/^Sales/, '').replace(/^Layout(?=[A-Z])/, 'Layout/') + '.vue')

describe('sales blocks in the Builder block row (#2599)', () => {
  // covers: T2
  it('offers a Sales group with Products, Order and Offline banner on the package components', () => {
    const groups = groupPaletteBlocks(paletteBlocksOf(Object.values(registry)))
    const sales = groups.find(g => g.label === 'Sales')
    expect(sales, 'Sales group offered').toBeDefined()
    expect(sales!.items.map(i => i.label)).toEqual(Object.values(SALES_BLOCKS).map(b => b.label))
    for (const [id, want] of Object.entries(SALES_BLOCKS)) {
      const block = registry[id]!
      expect(block.component).toBe(want.component)
      expect(block.kind).toBe('atomic')
      expect(block.sizing?.height, `${id} declares a height`).toBeDefined()
      // #5154: only a Fill block declares a minHeight; a Fit one (the offline banner) has none.
      if (block.sizing?.height === 'fill') expect(block.minHeight, `${id} declares a minHeight`).toBeGreaterThan(0)
      else expect(block.minHeight, `${id} is Fit, no minHeight`).toBeUndefined()
      expect(existsSync(componentFile(want.component)), `${want.component} exists in crouton-sales`).toBe(true)
    }
  })

  // covers: T2
  it('placing a sales block seeds `source: \'sales\'`, so all three share one store copy', () => {
    const tree: LayoutNode = {
      type: 'split',
      direction: 'row',
      children: Object.keys(SALES_BLOCKS).map(blockId => ({ type: 'leaf', blockId })),
    } as LayoutNode
    const seeded = withDefaultSources({ renderer: 'panes', root: tree }, registry).root as unknown as { children: Array<{ blockId: string, source?: string }> }
    expect(seeded.children.map(c => c.source)).toEqual(['sales', 'sales', 'sales'])
  })
})
