/**
 * A published layout marked `exactBreakpoints` (#5576) is drawn by the server at its exact
 * widths: the host is a container named from `useId()` (inline `container: <id> /
 * inline-size`) and draws ONE `<style>` with that layout's band rules (numbers + id only).
 *
 * T5 — server HTML of the marked 40/60 → 50/50 @561 → 60/40 @851 tree: each block once,
 *      one `<style>` with the vars of 0, 561 and 851 and nothing the server escaped.
 * T6 — that HTML hydrates without a warning; two renderers side by side, and one inside a
 *      block of another, get different container ids.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createSSRApp, defineComponent, h, ref, type Component } from 'vue'
import { renderToString } from 'vue/server-renderer'
import type { LayoutLeaf, LayoutSplit, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import LayoutRenderer from '../LayoutRenderer.vue'
import LayoutResponsiveRenderer from '../LayoutResponsiveRenderer.vue'

const registry: CroutonLayoutBlockRegistry = {
  'collection-list': { id: 'collection-list', name: 'List', description: '', icon: '', component: 'TestList', minWidth: 260 },
  'stats': { id: 'stats', name: 'Stats', description: '', icon: '', component: 'TestStats', minWidth: 200 },
  'inner': { id: 'inner', name: 'Inner', description: '', icon: '', component: 'TestInner', minWidth: 200 },
}

beforeEach(() => {
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(registry),
    resolveComponentName: (id: string) => registry[id]?.component ?? null,
    sanitizeConfig: (_id: string, c?: Record<string, unknown>) => c ?? {},
    getBlock: (id: string) => registry[id],
  }))
  vi.stubGlobal('useCrouton', () => ({ croutonStates: ref([]), openBlockPanel: () => null, close: () => {}, removeState: () => {} }))
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const leaf = (id: string, blockId: string, defaultSize: number): LayoutLeaf => ({ type: 'leaf', id, blockId, defaultSize })
const row = (a: number, b: number): LayoutSplit => ({
  type: 'split',
  direction: 'horizontal',
  children: [leaf('list', 'collection-list', a), leaf('stats', 'stats', b)],
})
const MARKED: LayoutTree = {
  renderer: 'panes',
  exactBreakpoints: true,
  root: row(40, 60),
  breakpoints: [
    // (#6004: the published path reads a fold as a button, so band 0 is written as a button.)
    { minWidth: 0, buttons: ['stats'] },
    { minWidth: 561, buttons: [], root: row(50, 50) },
    { minWidth: 851, root: row(60, 40) },
  ],
}
/** A layout whose second block draws another published layout inside it. */
const OUTER: LayoutTree = {
  renderer: 'panes',
  root: { type: 'split', direction: 'horizontal', children: [leaf('list', 'collection-list', 50), leaf('inner', 'inner', 50)] },
}

const block = (tag: string) => defineComponent({ setup: () => () => h('div', { 'data-tag': tag }, tag) })
const Inner = defineComponent({ setup: () => () => h(LayoutResponsiveRenderer, { tree: MARKED, interactive: false }) })

function app(root: Component) {
  const a = createSSRApp(root)
  a.component('CroutonLayoutRenderer', LayoutRenderer)
  a.component('CroutonLayoutCollapseHandle', defineComponent({ render: () => null }))
  a.component('CroutonPanel', defineComponent({ render: () => null }))
  a.component('USplitter', defineComponent({ render: () => null }))
  a.component('UIcon', defineComponent({ render: () => null }))
  a.component('UButton', defineComponent({ setup: (_p, { slots }) => () => h('button', {}, slots.default?.()) }))
  a.component('TestList', block('list'))
  a.component('TestStats', block('stats'))
  a.component('TestInner', Inner)
  return a
}
const one = (tree: LayoutTree) => defineComponent({ render: () => h(LayoutResponsiveRenderer, { tree, interactive: false }) })

async function ssr(root: Component): Promise<{ html: string, el: HTMLElement }> {
  const html = await renderToString(app(root))
  const el = document.createElement('div')
  el.innerHTML = html
  return { html, el }
}

/** Every container name set inline on a host. */
function containerIds(html: string): string[] {
  return [...html.matchAll(/container:\s*([A-Za-z0-9-]+)\s*\/\s*inline-size/g)].map(m => m[1]!)
}

describe('published layout at exact widths (#5576)', () => {
  it('(T5) each block once, one band style with the vars of 0, 561 and 851, nothing escaped', async () => {
    const { html, el } = await ssr(one(MARKED))
    expect(html.match(/data-tag="list"/g)).toHaveLength(1)
    expect(html.match(/data-tag="stats"/g)).toHaveLength(1)

    const styles = el.querySelectorAll('style')
    expect(styles).toHaveLength(1)
    const raw = /<style[^>]*>([^]*?)<\/style>/.exec(html)![1]!
    for (const v of ['--g-0', '--g-561', '--g-851']) expect(raw).toContain(v)
    expect(raw).not.toMatch(/&lt;|&gt;|&amp;|&quot;|&#39;/)
    expect(raw).not.toContain('480')

    const ids = containerIds(html)
    expect(ids).toHaveLength(1)
    expect(ids[0]).toMatch(/^cl[A-Za-z0-9-]+$/)
    expect(raw).toContain(`@container ${ids[0]} (min-width: 561px) and (not (min-width: 851px))`)
    expect(html).not.toContain('@container/layout')

    // The panes read the band vars; `stats` hides in band 0 only.
    const stats = el.querySelector('[data-tag="stats"]')!.closest('[data-crouton-pane]')!
    expect(stats.getAttribute('style')).toMatch(/--g-0:\s*60/)
    expect(stats.getAttribute('style')).toMatch(/--g-561:\s*50/)
    expect(stats.getAttribute('style')).toMatch(/--g-851:\s*40/)
    const cls = (stats.getAttribute('class') ?? '').split(/\s+/)
    expect(cls).toContain(`g-${ids[0]}`)
    expect(cls).toContain(`h-${ids[0]}-0`)
    expect(cls).not.toContain(`h-${ids[0]}-561`)
  })

  it('(T6) hydrates without a warning', async () => {
    const { html } = await ssr(one(MARKED))
    const el = document.createElement('div')
    el.innerHTML = html
    document.body.appendChild(el)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const client = app(one(MARKED))
    const warnings: string[] = []
    client.config.warnHandler = (msg) => { warnings.push(msg) }
    client.mount(el)
    const all = [...warnings, ...warn.mock.calls.flat(), ...error.mock.calls.flat()].map(String)
    expect(all.filter(m => /hydrat|mismatch/i.test(m))).toEqual([])
    // The band style survived hydration.
    expect(el.querySelectorAll('style')).toHaveLength(1)
    client.unmount()
    el.remove()
  })

  it('(T6) two layouts side by side get different container ids', async () => {
    const two = defineComponent({
      render: () => h('div', [h(LayoutResponsiveRenderer, { tree: MARKED, interactive: false }), h(LayoutResponsiveRenderer, { tree: MARKED, interactive: false })]),
    })
    const { html } = await ssr(two)
    expect(new Set(containerIds(html)).size).toBe(2)
  })

  it('(T6) a layout inside a block of another gets its own container id', async () => {
    const { html, el } = await ssr(one(OUTER))
    expect(new Set(containerIds(html)).size).toBe(2)
    expect(el.querySelectorAll('style')).toHaveLength(2)
  })
})
