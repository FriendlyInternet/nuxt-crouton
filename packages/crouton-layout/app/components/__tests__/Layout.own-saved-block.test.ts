/**
 * #6122 T2, T4 — `Layout.vue` as a saved block's own editor (`savedBlockId`).
 *
 * T2: with `savedBlockId` the inner list starts with the team's other saved blocks, without
 *     the block and every block holding it; without the prop it lists the registry only.
 * T4: with `savedBlockId` in a 390 px area the frame is drawn 390 px wide with no transform
 *     (the phone view); a row resize and a typed « Largeur » emit a tree without
 *     `breakpoints`; the width line, « Enregistrer comme bloc » and the « À cette taille »
 *     tabs are absent. Without the prop they are there (and the same resize makes a point).
 *
 * Mount harness (real Layout.vue + LayoutEditorPane, stubbed Nuxt UI): `./settings-sheet-mount.ts`.
 * happy-dom has no layout, so `useElementSize` is mocked to the measured area width.
 *
 * Run: pnpm --filter @fyit/crouton-layout exec vitest run app/components/__tests__/Layout.own-saved-block.test.ts
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { nextTick, ref, type Ref } from 'vue'
import type { LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { SavedLayoutBlock } from '../../utils/layout-groups'
import { LAYOUT_EDIT_KEY, type LayoutEditApi } from '../../composables/useCroutonLayoutEdit'
import { leaf, split, mountLayout, panel } from './settings-sheet-mount'

const g = globalThis as unknown as { __measured: Ref<number> }
vi.mock('@vueuse/core', async (orig) => {
  const actual = await orig<typeof import('@vueuse/core')>()
  const { ref: vref } = await import('vue')
  return {
    ...actual,
    useElementSize: () => ({ width: g.__measured, height: vref(0) }),
    // The settings sheet (#5546) on a laptop screen: the right slideover.
    useMediaQuery: () => vref(true),
  }
})

let clock = 1_000_000
beforeEach(() => {
  g.__measured = ref(390)
  clock = 1_000_000
  vi.spyOn(Date, 'now').mockImplementation(() => clock)
})
afterEach(() => {
  vi.restoreAllMocks()
})

const sized = (n: LayoutNode, defaultSize: number): LayoutNode => ({ ...n, defaultSize })
const tree = (root: LayoutNode): LayoutTree => ({ renderer: 'panes', root })
const placed = (ref: string): LayoutNode => ({ type: 'nested', ref, label: ref, layout: tree(leaf('map')) })
const row = (id: string, root: LayoutNode): SavedLayoutBlock => ({ id, name: `Name ${id}`, icon: 'i-lucide-box', tree: tree(root) })

const savedRows: SavedLayoutBlock[] = [
  row('saved-block-c', leaf('map')),
  row('saved-block-self', split(leaf('bookings-list'), leaf('map'))),
  row('saved-block-holder', split(placed('saved-block-self'), leaf('map'))),
  row('saved-block-d', leaf('bookings-list')),
]
const pair = () => tree(split(sized(leaf('bookings-list'), 50), sized(leaf('map'), 50)))
const paletteIds = (w: VueWrapper) => w.findAll('[data-testid="palette-item"]').map(i => i.attributes('data-block-id'))
const editApi = (w: VueWrapper) => (w.vm.$ as unknown as { provides: Record<symbol, LayoutEditApi> }).provides[LAYOUT_EDIT_KEY as symbol]!

describe('T2 — the list in a saved block\'s own editor', () => {
  // covers: T2
  it('starts with the other saved blocks, without the block and those holding it, then the registry', () => {
    const { w } = mountLayout(pair(), { savedRows, props: { savedBlockId: 'saved-block-self' } })
    expect(paletteIds(w)).toEqual(['saved-block-c', 'saved-block-d', 'bookings-calendar', 'bookings-list', 'map'])
    const first = w.find('[data-testid="palette-item"]')
    expect(first.text()).toBe('Name saved-block-c')
  })

  // covers: T2
  it('without the prop it lists the registry only', () => {
    const { w } = mountLayout(pair(), { savedRows })
    expect(paletteIds(w)).toEqual(['bookings-calendar', 'bookings-list', 'map'])
  })
})

describe('T4 — base-only edits at 390 px, no width chrome', () => {
  // covers: T4
  it('draws the phone view: the frame is 390 px wide with no transform', async () => {
    const { w } = mountLayout(pair(), { savedRows, props: { savedBlockId: 'saved-block-self' } })
    await nextTick()
    const style = (w.find('[data-testid="layout-frame"]').element as HTMLElement).style
    expect(style.width).toBe('390px')
    expect(style.transform).toBe('')
  })

  // covers: T4
  it('a row resize emits a tree without breakpoints (the base changes)', async () => {
    const { w, last } = mountLayout(pair(), { savedRows, props: { savedBlockId: 'saved-block-self' } })
    await nextTick()
    editApi(w).resize([], [30, 70], ['block', 'block'])
    const out = last()
    expect(out.breakpoints).toBeUndefined()
    expect((out.root as { children: { defaultSize?: number }[] }).children.map(c => c.defaultSize)).toEqual([30, 70])
  })

  // covers: T4
  it('a typed « Largeur » emits a tree without breakpoints', async () => {
    const { w, last } = mountLayout(pair(), { savedRows, props: { savedBlockId: 'saved-block-self' } })
    await nextTick()
    await w.find('[data-testid="editor-pane"][data-path="0"]').trigger('click')
    await nextTick()
    const field = w.findComponent('[data-testid="width-share"]') as unknown as VueWrapper
    expect(field.exists()).toBe(true)
    field.vm.$emit('update:modelValue', 30)
    await nextTick()
    const out = last()
    expect(out.breakpoints).toBeUndefined()
    const sizes = (out.root as { children: { defaultSize?: number }[] }).children.map(c => c.defaultSize)
    expect(sizes).not.toEqual([50, 50])
  })

  // covers: T4
  it('the width line, « Enregistrer comme bloc » and the « À cette taille » tabs are absent; « Largeur » stays', async () => {
    const { w } = mountLayout(pair(), { savedRows, props: { savedBlockId: 'saved-block-self' } })
    await nextTick()
    expect(w.find('[data-testid="layout-width-line"]').exists()).toBe(false)
    expect(w.find('[data-testid="save-as-block"]').exists()).toBe(false)
    await w.find('[data-testid="editor-pane"][data-path="0"]').trigger('click')
    await nextTick()
    expect(panel(w).find('[data-testid="shown-as-tabs"]').exists()).toBe(false)
    expect(panel(w).find('[data-testid="shown-as-range"]').exists()).toBe(false)
    expect(panel(w).find('[data-testid="shown-as-line"]').exists()).toBe(false)
    expect(panel(w).find('[data-testid="width-share-row"]').exists()).toBe(true)
  })

  // covers: T4
  it('without the prop they are there, and the same resize at 390 px makes a breakpoint', async () => {
    const { w, last } = mountLayout(pair(), { savedRows })
    await nextTick()
    expect(w.find('[data-testid="layout-width-line"]').exists()).toBe(true)
    expect(w.find('[data-testid="save-as-block"]').exists()).toBe(true)
    await w.find('[data-testid="editor-pane"][data-path="0"]').trigger('click')
    await nextTick()
    expect(panel(w).find('[data-testid="shown-as-tabs"]').exists()).toBe(true)
    editApi(w).resize([], [30, 70], ['block', 'block'])
    expect(last().breakpoints?.length).toBeGreaterThan(0)
  })
})
