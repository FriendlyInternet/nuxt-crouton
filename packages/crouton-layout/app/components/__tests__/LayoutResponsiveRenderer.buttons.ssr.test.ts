/**
 * T2 (#5687) — a published layout draws a block as a button from the server.
 *
 * « Locations » + « Bookings chart », bounded (as on pages), `chart` a button below 480:
 * the server HTML holds BOTH the chart pane (hidden in band 0) and its button (hidden from
 * 480, `aria-haspopup="dialog"`), and hydrates without a warning. After mount at 356 px the
 * chart pane's block is unmounted while its store lives on in the layout's scope. Clicking
 * the button opens the block (#5688 — through `showLeaf`, which emits `expand`; the full
 * tap contract is in `LayoutResponsiveRenderer.button-tap.test.ts`). An unknown id draws
 * the fallback text, not a button.
 *
 * `useElementSize` is swapped for a controllable width (0 on the server and at hydration,
 * like a real first paint); everything else is the real module.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createSSRApp, defineComponent, h, nextTick, onScopeDispose, ref, type Ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import * as vueuse from '@vueuse/core'
import type { LayoutLeaf, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { createLayoutStoreRegistry } from '@fyit/crouton-core/app/utils/layout-store-registry'
import LayoutRenderer from '../LayoutRenderer.vue'
import LayoutResponsiveRenderer from '../LayoutResponsiveRenderer.vue'

vi.mock('@vueuse/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@vueuse/core')>()
  const { ref: vref } = await import('vue')
  const width = vref(0)
  return { ...actual, useElementSize: () => ({ width, height: vref(0), stop: () => {} }), __width: width }
})
const width = (vueuse as unknown as { __width: Ref<number> }).__width

const registry: CroutonLayoutBlockRegistry = {
  'locations': { id: 'locations', name: 'Locations', description: '', icon: 'i-lucide-map-pin', component: 'TestLocations', minWidth: 220 },
  'bookings-chart': { id: 'bookings-chart', name: 'Bookings chart', description: '', icon: 'i-lucide-chart', component: 'TestChart', minWidth: 280 },
}

let storeSetups = 0
let storeDisposed = 0

beforeEach(() => {
  width.value = 0
  storeSetups = 0
  storeDisposed = 0
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
  vi.stubGlobal('useCrouton', () => ({ croutonStates: ref([]), openBlockPanel: () => null, close: () => {}, removeState: () => {} }))
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(registry),
    resolveComponentName: (id: string) => registry[id]?.component ?? null,
    sanitizeConfig: (_id: string, c?: Record<string, unknown>) => c ?? {},
    getBlock: (id: string) => registry[id],
  }))
  const stores = createLayoutStoreRegistry()
  stores.register({
    id: 'bookings',
    setup: () => {
      storeSetups++
      onScopeDispose(() => { storeDisposed++ })
      return { count: ref(3) }
    },
    feeds: { 'bookings-chart': { props: (s: { count: { value: number } }) => ({ count: s.count.value }) } },
  })
  vi.stubGlobal('useCroutonLayoutStoreRegistry', () => ({ get: stores.get, list: stores.list }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const leaf = (id: string, blockId: string, extra: Partial<LayoutLeaf> = {}): LayoutLeaf => ({ type: 'leaf', id, blockId, defaultSize: 50, ...extra })
const TREE: LayoutTree = {
  renderer: 'panes',
  exactBreakpoints: true,
  root: { type: 'split', direction: 'horizontal', children: [leaf('list', 'locations'), leaf('chart', 'bookings-chart', { source: 'bookings' })] },
  breakpoints: [{ minWidth: 0, buttons: ['chart'] }, { minWidth: 480, buttons: [] }],
}

const block = (tag: string) => defineComponent({
  props: { count: { type: Number, default: -1 } },
  setup: p => () => h('div', { 'data-tag': tag }, `${tag}:${p.count}`),
})
// Like the real UButton: the label inside, other attributes on the `<button>`.
const UButtonStub = defineComponent({
  props: { label: { type: String, default: '' }, icon: { type: String, default: '' } },
  emits: ['click'],
  setup: (p, { emit }) => () => h('button', { 'data-icon': p.icon, 'onClick': () => emit('click') }, [h('span', { 'data-label': '' }, p.label)]),
})

function app(tree: LayoutTree, onExpand?: (id: string) => void) {
  const a = createSSRApp(defineComponent({ render: () => h(LayoutResponsiveRenderer, { tree, interactive: false, bounded: true, onExpand }) }))
  a.component('CroutonLayoutRenderer', LayoutRenderer)
  a.component('CroutonLayoutCollapseHandle', defineComponent({ render: () => null }))
  a.component('CroutonPanel', defineComponent({ render: () => null }))
  a.component('USplitter', defineComponent({ render: () => null }))
  a.component('UIcon', defineComponent({ render: () => null }))
  a.component('UButton', UButtonStub)
  a.component('TestLocations', block('locations'))
  a.component('TestChart', block('chart'))
  return a
}

/** The host's container name, read from its inline `container: <id> / inline-size`. */
function containerId(el: Element): string {
  const m = (el.firstElementChild?.getAttribute('style') ?? '').match(/container:\s*([A-Za-z0-9-]+)\s*\/\s*inline-size/)
  return m ? m[1]! : ''
}
const classes = (el: Element | null) => (el?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)

describe('published layout draws a block as a button (#5687)', () => {
  it('(T2) the server HTML holds the chart pane and its button, each hidden at the other band', async () => {
    const html = await renderToString(app(TREE))
    const el = document.createElement('div')
    el.innerHTML = html
    const id = containerId(el)
    expect(id).toMatch(/^cl/)

    expect(html.match(/data-tag="chart"/g)).toHaveLength(1)
    const pane = el.querySelector('[data-tag="chart"]')!.closest('[data-crouton-pane]')!
    expect(classes(pane)).toContain(`h-${id}-0`)
    expect(classes(pane)).not.toContain(`h-${id}-480`)

    const buttons = el.querySelectorAll('[data-crouton-button]')
    expect(buttons).toHaveLength(1)
    const item = buttons[0]!
    expect(item.hasAttribute('data-crouton-pane')).toBe(false)
    expect(classes(item)).not.toContain('croutonpane')
    expect(classes(item)).toContain(`h-${id}-480`)
    expect(classes(item)).not.toContain(`h-${id}-0`)
    // Just before its block's pane, in the same row (bounded: inside its `display: contents`
    // group, which keeps the item a flex sibling of the pane).
    expect((item.closest('[data-crouton-button-group]') ?? item).nextElementSibling).toBe(pane)
    const button = item.querySelector('button')!
    expect(button.getAttribute('aria-haspopup')).toBe('dialog')
    expect(button.getAttribute('data-icon')).toBe('i-lucide-chart')
    expect(button.querySelector('[data-label]')!.textContent).toBe('Bookings chart')
    // The list is never a button.
    const list = el.querySelector('[data-tag="locations"]')!.closest('[data-crouton-pane]')!
    expect(classes(list).filter(c => c.startsWith('h-'))).toEqual([])
    // Not a whole-layout button: no root button row.
    expect(el.querySelector('[data-crouton-button-row]')).toBeNull()
  })

  it('(T2) hydrates without a warning; after mount at 356 px the chart block is gone, its store kept, and a click opens it (#5688)', async () => {
    const html = await renderToString(app(TREE))
    const el = document.createElement('div')
    el.innerHTML = html
    document.body.appendChild(el)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const expand = vi.fn()
    storeSetups = 0
    const client = app(TREE, expand)
    const warnings: string[] = []
    client.config.warnHandler = (msg) => { warnings.push(msg) }
    client.mount(el)
    const all = [...warnings, ...warn.mock.calls.flat(), ...error.mock.calls.flat()].map(String)
    expect(all.filter(m => /hydrat|mismatch/i.test(m))).toEqual([])
    // Hydrated with the width unknown: the chart block is still mounted (no jump).
    expect(el.querySelector('[data-tag="chart"]')!.textContent).toBe('chart:3')
    expect(storeSetups).toBe(1)

    width.value = 356
    await nextTick()
    await nextTick()
    expect(el.querySelector('[data-tag="chart"]')).toBeNull()
    // The pane wrapper and the button stay; the store was not disposed.
    expect(el.querySelectorAll('[data-crouton-pane]')).toHaveLength(2)
    expect(el.querySelectorAll('[data-crouton-button]')).toHaveLength(1)
    expect(storeDisposed).toBe(0)
    expect(storeSetups).toBe(1)

    el.querySelector<HTMLButtonElement>('[data-crouton-button] button')!.click()
    await nextTick()
    // #5688: the tap now opens the block on the published path (was "emits nothing" in #5687).
    expect(expand).toHaveBeenCalledWith('bookings-chart')

    // Back to a wide box: the block is mounted again, fed from the same store.
    width.value = 1000
    await nextTick()
    await nextTick()
    expect(el.querySelector('[data-tag="chart"]')!.textContent).toBe('chart:3')
    expect(storeSetups).toBe(1)

    client.unmount()
    el.remove()
    expect(storeDisposed).toBe(1)
  })

  it('(T2) an unknown block id in `buttons` draws the fallback text, not a button', async () => {
    const tree: LayoutTree = {
      renderer: 'panes',
      exactBreakpoints: true,
      root: { type: 'split', direction: 'horizontal', children: [leaf('list', 'locations'), leaf('ghost', 'no-such-block')] },
      breakpoints: [{ minWidth: 0, buttons: ['ghost'] }, { minWidth: 480, buttons: [] }],
    }
    const html = await renderToString(app(tree))
    const el = document.createElement('div')
    el.innerHTML = html
    const item = el.querySelector('[data-crouton-button]')!
    expect(item).toBeTruthy()
    expect(item.querySelector('button')).toBeNull()
    expect(item.textContent).toContain('layout.block.unknownBlock')
    expect(item.querySelector('code')!.textContent).toBe('no-such-block')
  })
})
