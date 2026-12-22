/**
 * #5468 — `inertBlocks` is opt-in. Off (the default, every published page): the server
 * HTML is unchanged — no `inert`, no `pointer-events-none`. On (the editor frame): each
 * leaf wrapper carries `inert` + `pointer-events-none select-none`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createSSRApp, defineComponent, h, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import type { LayoutLeaf, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import LayoutRenderer from '../LayoutRenderer.vue'
import LayoutResponsiveRenderer from '../LayoutResponsiveRenderer.vue'

const registry: CroutonLayoutBlockRegistry = {
  a: { id: 'a', name: 'A', description: '', icon: '', component: 'TestBlock' },
  b: { id: 'b', name: 'B', description: '', icon: '', component: 'TestBlock' },
  c: { id: 'c', name: 'C', description: '', icon: '', component: 'TestBlock' },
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

const leaf = (id: string, size: number): LayoutLeaf => ({ type: 'leaf', blockId: id, defaultSize: size })
const root: LayoutNode = { type: 'split', direction: 'horizontal', children: [leaf('a', 40), leaf('b', 30), leaf('c', 30)] }
const tree: LayoutTree = { renderer: 'panes', root, breakpoints: [{ minWidth: 720, collapsed: ['c'] }] }

function app(render: () => ReturnType<typeof h>) {
  const a = createSSRApp(defineComponent({ render }))
  a.component('CroutonLayoutRenderer', LayoutRenderer)
  a.component('CroutonLayoutCollapseHandle', defineComponent({ render: () => null }))
  a.component('CroutonPanel', defineComponent({ render: () => null }))
  a.component('UIcon', defineComponent({ render: () => null }))
  a.component('UButton', defineComponent({ render: () => h('button', { class: 'u-button' }) }))
  a.component('USplitter', defineComponent({ render: () => h('div', { class: 'u-splitter' }) }))
  a.component('TestBlock', defineComponent({ setup: () => () => h('button', { class: 'blk-btn' }, '«') }))
  return a
}
const ssr = (props: Record<string, unknown>) =>
  renderToString(app(() => h(LayoutResponsiveRenderer, { tree, width: 800, interactive: false, ...props })))

describe('LayoutResponsiveRenderer — inertBlocks (#5468)', () => {
  // covers: T5
  it('off: no inert and no pointer-events-none, and the same HTML as inertBlocks=false; on: every leaf wrapper is covered', async () => {
    const off = await ssr({})
    expect(off).not.toMatch(/\binert\b/)
    expect(off).not.toContain('pointer-events-none')
    expect(await ssr({ inertBlocks: false })).toBe(off)

    const on = await ssr({ inertBlocks: true })
    const el = document.createElement('div')
    el.innerHTML = on
    const btns = Array.from(el.querySelectorAll('.blk-btn'))
    expect(btns.length).toBeGreaterThan(0)
    for (const btn of btns) {
      const cover = btn.closest('[inert]')
      expect(cover).not.toBeNull()
      expect(cover!.classList.contains('croutonpane')).toBe(true)
      expect(cover!.classList.contains('pointer-events-none')).toBe(true)
      expect(cover!.classList.contains('select-none')).toBe(true)
    }
  })

  // covers: T5
  it('a plain LayoutRenderer (no provider) renders no inert', async () => {
    const html = await renderToString(app(() => h(LayoutRenderer, { node: root, interactive: false })))
    expect(html).toContain('blk-btn')
    expect(html).not.toMatch(/\binert\b/)
    expect(html).not.toContain('pointer-events-none')
  })
})
