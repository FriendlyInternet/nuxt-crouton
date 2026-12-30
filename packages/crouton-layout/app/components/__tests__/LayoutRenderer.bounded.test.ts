/**
 * BOUNDED view (#5222): a layout inside a fixed-height box (crouton-pages `PaneBlock`)
 * fills the box, and each pane's block scrolls inside its pane — instead of page-flow
 * (content-height leaves, `auto` rows, #983), which the box cut off.
 *
 *  - L1 (T1): a bounded leaf block is `h-full w-full overflow-auto`, its wrapper
 *    `h-full min-h-0 overflow-auto`; not bounded → today's `w-full` + bare wrapper.
 *  - L2 (T2): a bounded vertical split is `height:100%` with `minmax(0, <size>fr)` rows,
 *    per size checkpoint (`--r-<t>` from the tier plan); no `auto` anywhere.
 *  - L3 (T3): the bounded server HTML hydrates cleanly.
 *  - T6: every bounded side-by-side pane is capped at `max-height:100%`.
 * The layout rule itself is checked in real Chrome by `LayoutRenderer.bounded.browser.test.ts`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createSSRApp, defineComponent, h, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import type { LayoutLeaf, LayoutNode, LayoutSplit, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import LayoutRenderer from '../LayoutRenderer.vue'
import LayoutResponsiveRenderer from '../LayoutResponsiveRenderer.vue'
import { ALL_TIERS, planLayoutTiers } from '../../utils/layout-responsive'
import { pageRowTracks } from '../../utils/layout-viability'

const registry: CroutonLayoutBlockRegistry = {
  a: { id: 'a', name: 'A', description: '', icon: '', component: 'TestA', minWidth: 300, minHeight: 100 },
  b: { id: 'b', name: 'B', description: '', icon: '', component: 'TestB', minWidth: 200, minHeight: 120 },
  c: { id: 'c', name: 'C', description: '', icon: '', component: 'TestC', minWidth: 250, minHeight: 80 },
}

beforeEach(() => {
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(registry),
    resolveComponentName: (id: string) => registry[id]?.component ?? null,
    sanitizeConfig: (_id: string, c?: Record<string, unknown>) => c ?? {},
  }))
  vi.stubGlobal('useCrouton', () => ({ croutonStates: ref([]), openBlockPanel: () => null, close: () => {}, removeState: () => {} }))
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const block = (tag: string) => defineComponent({ setup: () => () => h('div', { 'data-tag': tag }, tag) })

function register(a: ReturnType<typeof createSSRApp>) {
  a.component('CroutonLayoutRenderer', LayoutRenderer)
  a.component('CroutonLayoutCollapseHandle', defineComponent({ render: () => null }))
  a.component('UIcon', defineComponent({ render: () => null }))
  a.component('UButton', defineComponent({ render: () => h('button') }))
  for (const t of ['a', 'b', 'c']) a.component(`Test${t.toUpperCase()}`, block(t))
  return a
}
const bareApp = (node: LayoutNode, bounded?: boolean) =>
  register(createSSRApp(defineComponent({ render: () => h(LayoutRenderer, { node, interactive: false, ...(bounded === undefined ? {} : { bounded }) }) })))
const treeApp = (tree: LayoutTree, bounded?: boolean) =>
  register(createSSRApp(defineComponent({ render: () => h(LayoutResponsiveRenderer, { tree, interactive: false, ...(bounded === undefined ? {} : { bounded }) }) })))

async function ssr(a: ReturnType<typeof createSSRApp>): Promise<{ html: string, el: HTMLElement }> {
  const html = await renderToString(a)
  const el = document.createElement('div')
  el.innerHTML = html
  return { html, el }
}
/** A declaration from the raw `style` attribute (custom property or plain). */
function styleOf(el: Element, name: string): string | null {
  const m = (el.getAttribute('style') ?? '').match(new RegExp(`(?:^|;)\\s*${name}:\\s*([^;]+)`))
  return m ? m[1]!.trim() : null
}
const grid = (el: Element) => el.querySelector('.croutonviewgrid')!
const leaf = (blockId: string, extra: Partial<LayoutLeaf> = {}): LayoutLeaf => ({ type: 'leaf', blockId, ...extra })
const fr = (...s: number[]) => s.map(x => `minmax(0, ${x}fr)`).join(' ')

describe('L1 bounded leaf fills and scrolls (#5222)', () => {
  // covers: T1
  it('not bounded: the block is content-height and its wrapper is bare (page-flow, #983)', async () => {
    const { el } = await ssr(bareApp(leaf('a')))
    const block = el.querySelector('[data-tag="a"]')!
    expect(block.className.trim()).toBe('w-full')
    const wrapper = block.parentElement!
    // A bare renderer is the outermost layout: its root has the layout padding once (#5851).
    expect(wrapper.className.split(/\s+/).sort()).toEqual(['croutonpane', 'p-(--ui-layout-gap)', 'w-full'])
  })

  // covers: T1
  it('bounded: the block is h-full w-full overflow-auto and its wrapper h-full min-h-0 overflow-auto', async () => {
    const { el } = await ssr(bareApp(leaf('a'), true))
    const block = el.querySelector('[data-tag="a"]')!
    expect(block.className.split(/\s+/)).toEqual(expect.arrayContaining(['h-full', 'w-full', 'overflow-auto']))
    const wrapper = block.parentElement!
    expect(wrapper.className.split(/\s+/)).toEqual(expect.arrayContaining(['croutonpane', 'h-full', 'min-h-0', 'overflow-auto']))
  })

  // covers: T8 — iOS phone test: after the page scrolled, a finger on the list scrolled the page
  it('bounded: both leaf scrollers contain overscroll, so a gesture at the pane\'s top/end stays in the pane', async () => {
    const { el } = await ssr(bareApp(leaf('a'), true))
    const block = el.querySelector('[data-tag="a"]')!
    expect(block.className.split(/\s+/)).toContain('overscroll-contain')
    expect(block.parentElement!.className.split(/\s+/)).toContain('overscroll-contain')
  })

  // covers: T8
  it('not bounded: no overscroll-contain (page-flow and authoring are unchanged)', async () => {
    const { el } = await ssr(bareApp(leaf('a')))
    expect(el.innerHTML).not.toContain('overscroll-contain')
    const { el: authoring } = await ssr(register(createSSRApp(defineComponent({ render: () => h(LayoutRenderer, { node: leaf('a'), interactive: true }) }))))
    expect(authoring.innerHTML).not.toContain('overscroll-contain')
  })
})

describe('L2 bounded vertical rows share the box at every size (#5222)', () => {
  const vertical: LayoutSplit = { type: 'split', direction: 'vertical', children: [leaf('a', { defaultSize: 60 }), leaf('b', { defaultSize: 40 })] }

  // covers: T2
  it('bare renderer: height:100% and fr rows from the sizes', async () => {
    const { el } = await ssr(bareApp(vertical, true))
    const g = grid(el)
    expect(styleOf(g, 'height')).toBe('100%')
    expect(styleOf(g, 'min-height')).toBeNull()
    expect(styleOf(g, 'grid-template-rows')).toBe(fr(60, 40))
  })

  // covers: T2
  it('not bounded: unchanged page-flow rows and min-height:100%', async () => {
    const { el } = await ssr(bareApp(vertical))
    const g = grid(el)
    expect(styleOf(g, 'min-height')).toBe('100%')
    expect(styleOf(g, 'grid-template-rows')).toBe(pageRowTracks(vertical.children, registry))
  })

  // covers: T2
  it('published: each size checkpoint uses its own row sizes', async () => {
    const tree: LayoutTree = {
      renderer: 'panes',
      root: vertical,
      breakpoints: [{ minWidth: 960, root: { type: 'split', direction: 'vertical', children: [leaf('a', { defaultSize: 30 }), leaf('b', { defaultSize: 70 })] } }],
    }
    const plan = planLayoutTiers(tree)
    const sizes = plan.sizes.get('')!
    expect(sizes[960]).toEqual([30, 70])
    const { el } = await ssr(treeApp(tree, true))
    const g = grid(el)
    expect(styleOf(g, 'height')).toBe('100%')
    for (const t of [0, 480, 720] as const) expect(styleOf(g, `--r-${t}`)).toBe(fr(...sizes[t]!))
    expect(styleOf(g, '--r-0')).toBe(fr(60, 40))
    expect(styleOf(g, '--r-960')).toBe(fr(30, 70))
    for (const t of ALL_TIERS) expect(styleOf(g, `--r-${t}`)).not.toContain('auto')
  })

  // covers: T2
  // (#6004: the published path reads a fold as a button, so this case is written with `buttons`.)
  it('published: a button row hugs its button at that size; the others share the rest', async () => {
    const tree: LayoutTree = {
      renderer: 'panes',
      root: { type: 'split', direction: 'vertical', children: [leaf('a', { defaultSize: 50 }), leaf('b', { defaultSize: 30 }), leaf('c', { defaultSize: 20 })] },
      breakpoints: [{ minWidth: 0, buttons: ['b'] }, { minWidth: 960, buttons: [] }],
    }
    const plan = planLayoutTiers(tree)
    expect(plan.buttonIds[0]).toEqual(['b'])
    expect(plan.buttonIds[960]).toEqual([])
    const { el } = await ssr(treeApp(tree, true))
    const g = grid(el)
    expect(styleOf(g, '--r-0')).toBe('minmax(0, 50fr) auto minmax(0, 20fr)')
    expect(styleOf(g, '--r-960')).toBe(fr(50, 30, 20))
  })

  // covers: T2
  it('published, not bounded: still page-flow rows', async () => {
    const tree: LayoutTree = { renderer: 'panes', root: vertical }
    const { el } = await ssr(treeApp(tree))
    const g = grid(el)
    expect(styleOf(g, 'min-height')).toBe('100%')
    expect(styleOf(g, '--r-0')).toBe(pageRowTracks(vertical.children, registry))
  })
})

describe('T6 bounded side-by-side panes are capped at the box height (#5222)', () => {
  const horizontal: LayoutSplit = { type: 'split', direction: 'horizontal', children: [leaf('a', { defaultSize: 60 }), leaf('b', { defaultSize: 40 })] }
  const panes = (el: Element) => Array.from(el.querySelectorAll('[data-crouton-pane]'))

  // covers: T6
  it('bare and published: every pane carries max-height:100%, and the row stretches', async () => {
    for (const a of [bareApp(horizontal, true), treeApp({ renderer: 'panes', root: horizontal }, true)]) {
      const { el } = await ssr(a)
      expect(panes(el)).toHaveLength(2)
      for (const p of panes(el)) expect(styleOf(p, 'max-height')).toBe('100%')
      const g = grid(el)
      expect(styleOf(g, 'align-items')).toBe('stretch')
      expect(styleOf(g, 'overflow-y')).toBe('auto')
      expect(styleOf(g, 'height')).toBe('100%')
    }
  })

  // covers: T6
  it('not bounded: no cap, top-aligned as before (#3865)', async () => {
    for (const a of [bareApp(horizontal), treeApp({ renderer: 'panes', root: horizontal })]) {
      const { el } = await ssr(a)
      for (const p of panes(el)) expect(styleOf(p, 'max-height')).toBeNull()
      expect(styleOf(grid(el), 'align-items')).toBe('flex-start')
    }
  })
})

describe('L3 bounded server HTML hydrates cleanly (#5222)', () => {
  const tree: LayoutTree = {
    renderer: 'panes',
    root: {
      type: 'split',
      direction: 'horizontal',
      children: [leaf('a', { defaultSize: 50 }), { type: 'split', direction: 'vertical', defaultSize: 50, children: [leaf('b', { defaultSize: 60 }), leaf('c', { defaultSize: 40 })] }],
    },
  }

  // covers: T3
  it('server HTML is bounded and hydrates without a mismatch', async () => {
    const html = await renderToString(treeApp(tree, true))
    expect(html).toContain('overflow-auto')
    expect(html).toContain('max-height:100%')
    const el = document.createElement('div')
    el.innerHTML = html
    document.body.appendChild(el)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const client = treeApp(tree, true)
    const warnings: string[] = []
    client.config.warnHandler = msg => { warnings.push(msg) }
    client.mount(el)
    const all = [...warnings, ...warn.mock.calls.flat(), ...error.mock.calls.flat()].map(String)
    expect(all.filter(m => /hydrat|mismatch/i.test(m))).toEqual([])
    client.unmount(); el.remove()
  })
})
