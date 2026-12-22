/**
 * A Fit pane in a read-only side-by-side row gets no minimum height (#5154).
 *
 * Before: `viewChildStyle` floored every pane at its block's `minHeight` (#3865), Fit
 * panes included, so a short Stats block sat at the top of a taller empty box.
 * Rule: a Fit (`height: 'hug'`) pane is as tall as what it shows; only a Fill pane keeps
 * its floor. The Fit fixture still declares `minHeight: 96` to prove the renderer ignores it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createApp, defineComponent, h, nextTick, ref, type App } from 'vue'
import type { LayoutSplit } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import LayoutRenderer from '../LayoutRenderer.vue'

vi.mock('../../composables/useLayoutFlip', () => ({ useLayoutFlip: () => {} }))

const registry: CroutonLayoutBlockRegistry = {
  list: { id: 'list', name: 'List', description: '', icon: '', component: 'TestList', minWidth: 300, minHeight: 240, sizing: { width: 'fill', height: 'fill' } },
  stats: { id: 'stats', name: 'Stats', description: '', icon: '', component: 'TestStats', minWidth: 200, minHeight: 96, sizing: { width: 'fill', height: 'hug' } },
} as CroutonLayoutBlockRegistry

const row: LayoutSplit = {
  type: 'split',
  direction: 'horizontal',
  children: [
    { type: 'leaf', blockId: 'list', defaultSize: 60 },
    { type: 'leaf', blockId: 'stats', defaultSize: 40 },
  ],
}

let app: App | null = null
let el: HTMLElement

beforeEach(() => {
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(registry),
    resolveComponentName: (id: string) => registry[id]?.component ?? null,
    sanitizeConfig: () => ({}),
  }))
  el = document.createElement('div')
  document.body.appendChild(el)
})
afterEach(() => {
  app?.unmount()
  app = null
  el.remove()
  vi.unstubAllGlobals()
})

async function mount(node: LayoutSplit) {
  app = createApp(defineComponent({ render: () => h(LayoutRenderer, { node, interactive: false }) }))
  app.component('CroutonLayoutRenderer', LayoutRenderer)
  app.component('CroutonLayoutCollapseHandle', defineComponent({ render: () => null }))
  for (const name of ['TestList', 'TestStats'])
    app.component(name, defineComponent({ render: () => h('div', name) }))
  app.mount(el)
  await nextTick()
}

const panes = () => Array.from(el.querySelectorAll<HTMLElement>('.croutonviewgrid > [data-crouton-pane]'))

describe('a Fit pane in a read-only row gets no floor (#5154)', () => {
  it('renders the read-only row with one pane per child', async () => {
    await mount(row)
    expect(panes()).toHaveLength(2)
  })

  it('floors the Fill pane at its minHeight and leaves the Fit pane unfloored', async () => {
    await mount(row)
    const [list, stats] = panes()
    expect(list!.style.minHeight).toBe('240px')
    expect(stats!.style.minHeight).toBe('')
  })
})
