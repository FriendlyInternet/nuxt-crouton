/**
 * #5338 (T7) — regression guard for the rule « saving a box as a block changes
 * nothing it shows or loads ».
 *
 * A box before Save and the same box after Save (built the way the editor builds it:
 * `liftNestedSources`, then one nested node with `ref`), both passed through
 * `sanitizeLayoutTree` like a stored page, render the same blocks with the same
 * data on the server at 390 and 1280 px, and `collectLayoutStores` returns the same
 * sources and options for both. Run for a plain box and for a box holding an older
 * nested block that carries its own settings.
 *
 * Server-renders the real `CroutonLayoutStoreScope` + `CroutonLayoutResponsiveRenderer`
 * (the published path); the store registry is a real `createLayoutStoreRegistry()`
 * whose copies show `<source>:<scope>` through their feed.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createSSRApp, defineComponent, h, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import type { LayoutNested, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { createLayoutStoreRegistry } from '@fyit/crouton-core/app/utils/layout-store-registry'
import { collectLayoutStores } from '@fyit/crouton-core/app/utils/layout-stores'
import { sanitizeLayoutTree } from '@fyit/crouton-core/app/utils/layout-tree'
import LayoutRenderer from '../LayoutRenderer.vue'
import LayoutResponsiveRenderer from '../LayoutResponsiveRenderer.vue'
import LayoutStoreScope from '../LayoutStoreScope.vue'
import { liftNestedSources } from '../../utils/layout-sources'

const registry: CroutonLayoutBlockRegistry = {
  'bookings-calendar': { id: 'bookings-calendar', name: 'Calendar', description: '', icon: '', component: 'TestCalendar', source: 'bookings' },
  'bookings-list': { id: 'bookings-list', name: 'List', description: '', icon: '', component: 'TestList' },
}

beforeEach(() => {
  const stores = createLayoutStoreRegistry()
  const feed = { props: (s: { label: string }) => ({ label: s.label }) }
  stores.register({
    id: 'bookings',
    setup: ctx => ({ label: `${ctx.source}:${String(ctx.options.scope ?? 'none')}` }),
    feeds: { 'bookings-calendar': feed, 'bookings-list': feed },
  })
  vi.stubGlobal('useCroutonLayoutStoreRegistry', () => ({ get: stores.get, list: stores.list }))
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(registry),
    resolveComponentName: (id: string) => registry[id]?.component ?? null,
    sanitizeConfig: () => ({}),
  }))
  vi.stubGlobal('useCrouton', () => ({ croutonStates: ref([]), openBlockPanel: () => null, close: () => {}, removeState: () => {} }))
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
})
afterEach(() => vi.unstubAllGlobals())

const probe = (tag: string) => defineComponent({
  props: { label: { type: String, default: 'none' } },
  setup: p => () => h('div', { 'class': 'probe', 'data-tag': tag, 'data-label': p.label }, `${tag}=${p.label}`),
})

async function render(tree: LayoutTree, width: number): Promise<string[]> {
  const a = createSSRApp(defineComponent({
    render: () => h(LayoutStoreScope, { stores: collectLayoutStores(tree) }, () =>
      h(LayoutResponsiveRenderer, { tree, width, interactive: false })),
  }))
  a.component('CroutonLayoutRenderer', LayoutRenderer)
  a.component('CroutonLayoutCollapseHandle', defineComponent({ render: () => null }))
  a.component('UIcon', defineComponent({ render: () => null }))
  a.component('UButton', defineComponent({ render: () => h('button') }))
  a.component('TestCalendar', probe('calendar'))
  a.component('TestList', probe('list'))
  const el = document.createElement('div')
  el.innerHTML = await renderToString(a)
  return Array.from(el.querySelectorAll('.probe')).map(p => `${p.getAttribute('data-tag')}=${p.getAttribute('data-label')}`)
}

/** The box after « Save as block », as the editor builds and the server stores it. */
function saved(before: LayoutTree): LayoutTree {
  const lifted = liftNestedSources(before.root, before.sources)
  const root: LayoutNested = { type: 'nested', ref: 'saved-block-1', label: 'Planning', layout: { renderer: 'panes', root: lifted.root } }
  return sanitizeLayoutTree({ renderer: 'panes', root, ...(lifted.sources ? { sources: lifted.sources } : {}) })!
}

const leaf = (blockId: string, source?: string): LayoutNode => ({ type: 'leaf', blockId, ...(source ? { source } : {}) })
const split = (...children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'horizontal', children })
const personal = { options: { scope: 'personal' } }

const cases: [string, LayoutTree][] = [
  ['a plain box (calendar + list on bookings, box sources = personal)', {
    renderer: 'panes',
    root: split(leaf('bookings-calendar', 'bookings'), leaf('bookings-list', 'bookings')),
    sources: { bookings: personal },
  }],
  ['a box holding an older nested block with its own personal setting, no box sources', {
    renderer: 'panes',
    root: split(
      { type: 'nested', layout: { renderer: 'panes', root: leaf('bookings-list', 'bookings'), sources: { bookings: personal } } },
      leaf('bookings-calendar', 'bookings'),
    ),
  }],
]

describe('T7 — a box saved as a block shows and loads what it did before', () => {
  for (const [name, box] of cases) {
    // covers: T7
    it(name, async () => {
      const before = sanitizeLayoutTree(box)!
      const after = saved(box)
      expect(after.root).toMatchObject({ type: 'nested', ref: 'saved-block-1', label: 'Planning' })
      expect(collectLayoutStores(before)).toEqual([{ source: 'bookings', options: { scope: 'personal' } }])
      expect(collectLayoutStores(after)).toEqual(collectLayoutStores(before))
      for (const width of [390, 1280]) {
        const shown = await render(before, width)
        expect(shown.length, `blocks at ${width}px`).toBe(2)
        expect(shown.every(s => s.endsWith('=bookings:personal'))).toBe(true)
        expect((await render(after, width)).sort(), `after Save at ${width}px`).toEqual(shown.sort())
      }
    })
  }
})
