/**
 * #3815 — every block says how tall it wants to be: Fit (`sizing.height: 'hug'`) or
 * Fill (`'fill'`), always written out. #5154 — only a Fill block has a `minHeight`
 * floor; a Fit block is as tall as what it shows and declares none (Spacer: Fill, no floor).
 *
 * Runs the REAL merge Nuxt does at build time (`defuFn(app, core, layout, bookings)`,
 * highest layer first — same as bookings-blocks.test.ts), then reads the result
 * through `deriveSizing`, the function the renderer / floor readout use.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { defuFn } from 'defu'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import type { LayoutNode } from '@fyit/crouton-core/app/types/layout'
import { deriveSizing } from '../../../packages/crouton-layout/app/utils/layout-viability'
import { groupPaletteBlocks } from '../app/utils/palette-groups'
import { paletteBlocksOf } from '../app/utils/palette-blocks'

type Registry = CroutonLayoutBlockRegistry
let registry: Registry
let layoutLayer: Registry
let bookingsLayer: Registry
let allLayers: Array<[string, Registry]>

beforeAll(async () => {
  // app.config files call the Nuxt auto-import `defineAppConfig` (identity at runtime).
  ;(globalThis as Record<string, unknown>).defineAppConfig = (c: unknown) => c
  const layers = await Promise.all([
    import('../app/app.config'),
    import('../../../packages/crouton-core/app/app.config'),
    import('../../../packages/crouton-layout/app/app.config'),
    import('../../../packages/crouton-bookings/app/app.config'),
    // The Builder extends crouton-sales since #2599 (its till blocks join the row).
    import('../../../packages/crouton-sales/app/app.config'),
  ])
  const configs = layers.map(m => m.default) as Array<{ croutonLayoutBlocks: Registry }>
  // Raw package layers, read before the merge (defu doesn't mutate, but be explicit).
  layoutLayer = structuredClone(configs[2]!.croutonLayoutBlocks)
  bookingsLayer = structuredClone(configs[3]!.croutonLayoutBlocks)
  allLayers = [
    // Copied block by block, not structuredClone: the Builder's `bookings-list` holds the
    // function form (`() => …`) that replaces the package's arrays in the merge (#6112).
    ['builder', Object.fromEntries(Object.entries(configs[0]!.croutonLayoutBlocks).map(([id, b]) => [id, { ...b }])) as Registry],
    ['layout', layoutLayer],
    ['bookings', bookingsLayer],
    ['sales', structuredClone(configs[4]!.croutonLayoutBlocks)],
  ]
  const merged = defuFn(...(configs as [object, ...object[]])) as { croutonLayoutBlocks: Registry }
  registry = merged.croutonLayoutBlocks
})

const LISTED = {
  'collection-list': 'fill',
  'entity-form': 'hug',
  'stats': 'hug',
  'bookings-calendar': 'fill',
  'bookings-calendar-only': 'hug',
  'bookings-list': 'fill',
  'bookings-locations': 'hug',
  'bookings-filters': 'hug',
  'bookings-create': 'hug',
  'bookings-map': 'hug',
  'bookings-chart': 'hug',
  'artists-list': 'fill',
  'artists-form': 'hug',
  'bookings-package-list': 'fill',
  'artists-stats': 'hug',
  'app-toolbar': 'hug',
  'app-nav': 'hug',
  // crouton-sales till blocks (#2599)
  'sales-products': 'fill',
  'sales-order': 'fill',
  'sales-offline': 'hug',
} as const

const LAYOUT_IDS = ['collection-list', 'entity-form', 'stats'] as const
const BOOKINGS_IDS = ['bookings-calendar', 'bookings-calendar-only', 'bookings-list', 'bookings-locations', 'bookings-filters', 'bookings-create', 'bookings-map', 'bookings-chart'] as const

/** The #5154 rule for one derived leaf: Fill has a floor, Fit has none. */
function expectFloorRule(id: string, d: { height: string, minHeight: number }, where = '') {
  if (d.height === 'fill') expect(d.minHeight, `${id} minHeight${where} (Fill)`).toBeGreaterThan(0)
  else expect(d.minHeight, `${id} minHeight${where} (Fit)`).toBe(0)
}

const leaf = (blockId: string): LayoutNode => ({ type: 'leaf', blockId } as LayoutNode)

describe('block sizing contract (#3815)', () => {
  // covers: T2
  it('every listed block derives its Fit/Fill, and only Fill has a minimum height', () => {
    for (const [id, height] of Object.entries(LISTED)) {
      const d = deriveSizing(leaf(id), registry)
      expect(d.height, `${id} height`).toBe(height)
      expectFloorRule(id, d)
    }
  })

  it('package blocks declare it in their own layer', () => {
    // Builder's `bookings-list` (Gigs) wins the merge, so the merged registry can't
    // see the package's own `bookings-list` — check each package layer directly.
    for (const [layer, ids] of [[layoutLayer, LAYOUT_IDS], [bookingsLayer, BOOKINGS_IDS]] as const) {
      for (const id of ids) {
        const d = deriveSizing(leaf(id), layer)
        expect(d.height, `${id} height (own layer)`).toBe(LISTED[id])
        expectFloorRule(id, d, ' (own layer)')
      }
    }
  })

  it('a Stats-over-List column adds up its minimums (Fit Stats adds none, #5154)', () => {
    for (const [stats, list] of [['artists-stats', 'artists-list'], ['stats', 'collection-list']] as const) {
      const column: LayoutNode = { type: 'split', direction: 'vertical', children: [leaf(stats), leaf(list)] } as LayoutNode
      const want = (registry[stats]!.minHeight ?? 0) + registry[list]!.minHeight!
      expect(want).toBe(registry[list]!.minHeight)
      expect(want).toBeGreaterThan(0)
      expect(deriveSizing(column, registry).minHeight, `${stats} over ${list}`).toBe(want)
      expect(deriveSizing(leaf(stats), registry).height).toBe('hug')
    }
  })

  it('every Fill block in Builder\'s row except Spacer has a minimum height; no Fit block has one', () => {
    const offered = groupPaletteBlocks(paletteBlocksOf(Object.values(registry)))
      .flatMap(g => g.items)
      .filter(item => item.blockId !== 'spacer')
    expect(offered.length).toBeGreaterThan(0)
    expect(offered.some(item => registry[item.blockId]?.sizing?.height === 'hug')).toBe(true)
    expect(offered.some(item => registry[item.blockId]?.sizing?.height === 'fill')).toBe(true)
    for (const item of offered) {
      const def = registry[item.blockId]!
      if (def.sizing?.height === 'fill') expect(def.minHeight ?? 0, `${item.blockId} minHeight (Fill)`).toBeGreaterThan(0)
      else expect(def.minHeight, `${item.blockId} minHeight (Fit)`).toBeUndefined()
    }
  })

  it('no Fit block in any layer declares a minHeight (#5154)', () => {
    let fit = 0
    for (const [name, layer] of [...allLayers, ['merged', registry] as [string, Registry]]) {
      for (const [id, def] of Object.entries(layer)) {
        // A block with no height derives Fit too (#5154), so it must not carry a floor either.
        if (def?.sizing?.height === 'fill') continue
        fit++
        expect(def?.minHeight, `${name}: ${id} is Fit and declares a minHeight`).toBeUndefined()
      }
    }
    expect(fit).toBeGreaterThan(0)
  })

  it('every listed block writes sizing.height out', () => {
    // Read the entry directly: deriveSizing treats a missing height as hug (#5154).
    for (const [id, height] of Object.entries(LISTED)) {
      expect(registry[id]?.sizing?.height, `${id} sizing.height`).toBe(height)
    }
    for (const [layer, ids] of [[layoutLayer, LAYOUT_IDS], [bookingsLayer, BOOKINGS_IDS]] as const) {
      for (const id of ids) {
        expect(layer[id]?.sizing?.height, `${id} sizing.height (own layer)`).toBe(LISTED[id])
      }
    }
  })
})
