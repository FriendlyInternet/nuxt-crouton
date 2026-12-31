/**
 * #6054 T8 — a server-rendered page with a changed saved block holds the NEW
 * blocks in its first HTML.
 *
 * The page endpoint hands crouton-pages' pane block the followed tree (T4 in
 * crouton-pages: `test/page-saved-blocks.test.ts`); the pane block passes it
 * through `foldsToButtons` and `sanitizeLayoutTree` to the published renderer.
 * Here the real `CroutonLayoutStoreScope` + `CroutonLayoutResponsiveRenderer`
 * (published path, no width) server-render that tree: the row's new list is
 * drawn and the stored copy's old text block is not. Without following, the old
 * copy is what the server draws.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createSSRApp, defineComponent, h, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import type { LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { createLayoutStoreRegistry } from '@fyit/crouton-core/app/utils/layout-store-registry'
import { sanitizeLayoutTree } from '@fyit/crouton-core/app/utils/layout-tree'
import LayoutRenderer from '../LayoutRenderer.vue'
import LayoutResponsiveRenderer from '../LayoutResponsiveRenderer.vue'
import LayoutStoreScope from '../LayoutStoreScope.vue'
import { collectDrawnLayoutStores } from '../../utils/layout-sources'
import { foldsToButtons } from '../../utils/layout-folds'
import { followSavedBlocks } from '../../utils/layout-saved-blocks'
import { savedBlockCopy, type SavedLayoutBlock } from '../../utils/layout-groups'

const registry: CroutonLayoutBlockRegistry = {
  'old-text': { id: 'old-text', name: 'Old text', description: '', icon: '', component: 'TestOld' },
  'new-list': { id: 'new-list', name: 'New list', description: '', icon: '', component: 'TestNew' },
  'intro': { id: 'intro', name: 'Intro', description: '', icon: '', component: 'TestIntro' },
}

beforeEach(() => {
  const stores = createLayoutStoreRegistry()
  vi.stubGlobal('useCroutonLayoutStoreRegistry', () => ({ get: stores.get, list: stores.list }))
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(registry),
    resolveComponentName: (id: string) => registry[id]?.component ?? null,
    sanitizeConfig: () => ({}),
    getBlock: (id: string) => registry[id],
  }))
  vi.stubGlobal('useCrouton', () => ({ croutonStates: ref([]), openBlockPanel: () => null, close: () => {}, removeState: () => {} }))
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
})
afterEach(() => vi.unstubAllGlobals())

const probe = (tag: string) => defineComponent({ setup: () => () => h('div', { 'class': 'probe', 'data-tag': tag }, tag) })

/** What the pane block does with `attrs.layout`, then the published render. */
async function firstHtml(raw: unknown): Promise<string[]> {
  const tree = foldsToButtons(sanitizeLayoutTree(raw))!
  const a = createSSRApp(defineComponent({
    render: () => h(LayoutStoreScope, { stores: collectDrawnLayoutStores(tree, registry) }, () =>
      h(LayoutResponsiveRenderer, { tree, interactive: false, bounded: true })),
  }))
  a.component('CroutonLayoutRenderer', LayoutRenderer)
  a.component('CroutonLayoutCollapseHandle', defineComponent({ render: () => null }))
  a.component('CroutonPanel', defineComponent({ render: () => null }))
  a.component('UIcon', defineComponent({ render: () => null }))
  a.component('UButton', defineComponent({ render: () => h('button') }))
  a.component('TestOld', probe('old'))
  a.component('TestNew', probe('new'))
  a.component('TestIntro', probe('intro'))
  const el = document.createElement('div')
  el.innerHTML = await renderToString(a)
  return Array.from(el.querySelectorAll('.probe')).map(p => p.getAttribute('data-tag')!)
}

const leaf = (blockId: string): LayoutNode => ({ type: 'leaf', blockId })
const row = (root: LayoutNode): SavedLayoutBlock => ({ id: 'saved-block-a', name: 'A', icon: '', tree: { renderer: 'panes', root } })
const OLD = row(leaf('old-text'))
const NEW = row({ type: 'split', direction: 'horizontal', children: [leaf('new-list'), leaf('new-list')] })

/** The page as stored: an intro beside the copy made when the block was placed. */
const STORED: LayoutTree = {
  renderer: 'panes',
  root: { type: 'split', direction: 'horizontal', children: [{ ...leaf('intro'), defaultSize: 40 }, { ...savedBlockCopy(OLD).copy, defaultSize: 60 }] },
}

describe('T8 — the server HTML holds the current saved block', () => {
  // covers: T8
  it('a changed row: the new blocks are in the first HTML, the old copy is not', async () => {
    expect((await firstHtml(STORED)).sort()).toEqual(['intro', 'old'])
    const followed = followSavedBlocks(STORED, [NEW], registry)
    // Through JSON, as the endpoint answers it.
    expect((await firstHtml(JSON.parse(JSON.stringify(followed)))).sort()).toEqual(['intro', 'new', 'new'])
  })
})
