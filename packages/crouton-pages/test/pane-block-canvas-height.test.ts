// @vitest-environment happy-dom
/**
 * T9 (#5628) — the page editor's layout box hands its height to `CroutonLayout` as
 * `canvas-height` (the box inside is as high as on the page); the wrapper keeps
 * `data-pane-height` and no longer fixes its own height. Opening « Tailles » inside the
 * box changes neither; « Hauteur » → Screen height changes both.
 *
 * A real TipTap editor renders the real PaneBlock extension, whose node view is the real
 * PaneBlockView.vue (host pattern from pane-block-height-control.test.ts). `CroutonLayout`
 * is a stand-in that records its `canvasHeight` and has its own « Tailles » toggle.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import type { PropType } from 'vue'
import { Node } from '@tiptap/core'
import { EditorContent, useEditor } from '@tiptap/vue-3'

vi.mock('@fyit/crouton-layout/app/composables/useActiveLayoutInserter', () => ({
  useActiveLayoutInserter: () => ({ panelPresent: ref(false) })
}))
vi.stubGlobal('useT', () => ({ t: (key: string, fallback?: string) => fallback ?? key }))
// The view loads the team's saved blocks (#6081): none here.
vi.stubGlobal('useTeamContext', () => ({ getTeamId: () => 'team-1' }))
vi.stubGlobal('useFetch', () => ({ data: ref([]), refresh: () => {} }))
vi.stubGlobal('useAppConfig', () => ({ croutonLayoutBlocks: {} }))

const { PaneBlock } = await import('../app/editor/extensions/pane-block')

const Doc = Node.create({ name: 'doc', topNode: true, content: 'block+' })
const Paragraph = Node.create({ name: 'paragraph', group: 'block', content: 'inline*', parseHTML: () => [{ tag: 'p' }], renderHTML: () => ['p', 0] })
const Text = Node.create({ name: 'text', group: 'inline' })

function hostFor(height: unknown) {
  return defineComponent({
    name: 'Host',
    setup() {
      const attrs = height === undefined ? { layout: null } : { layout: null, height }
      const editor = useEditor({ extensions: [Doc, Paragraph, Text, PaneBlock], content: { type: 'doc', content: [{ type: 'paneBlock', attrs }] } })
      return () => (editor.value ? h(EditorContent, { editor: editor.value }) : null)
    }
  })
}

type Item = { label: string, value: unknown, disabled?: boolean }
const USelect = defineComponent({
  name: 'USelect',
  props: { items: { type: Array as PropType<Item[]>, default: () => [] }, modelValue: { type: null, default: null } },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h('div', { 'data-select': '' },
    props.items.map(item => h('button', { 'data-item': String(item.value), 'onClick': () => emit('update:modelValue', item.value) }, item.label)))
})

/** CroutonLayout stand-in: shows its `canvasHeight`, with a « Tailles » toggle of its own. */
const CroutonLayout = defineComponent({
  name: 'CroutonLayout',
  props: { canvasHeight: { type: String, default: undefined } },
  setup(props) {
    const open = ref(false)
    return () => h('div', { 'data-testid': 'layout', 'data-canvas-height': props.canvasHeight ?? '' }, [
      h('button', { 'data-testid': 'layout-sizes-toggle', 'onClick': () => { open.value = !open.value } }),
      open.value ? h('div', { 'data-testid': 'slider' }) : null
    ])
  }
})
const plain = (name: string) => defineComponent({ name, setup: (_p, { slots }) => () => h('div', {}, slots.default?.()) })

const wrappers: VueWrapper[] = []
afterEach(() => {
  wrappers.splice(0).forEach(w => w.unmount())
})

async function mountHost(height?: unknown) {
  const w = mount(hostFor(height), {
    attachTo: document.body,
    global: {
      components: {
        USelect,
        CroutonLayout,
        UIcon: plain('UIcon'),
        UButton: plain('UButton'),
        UTooltip: plain('UTooltip'),
        CroutonPagesBlocksViewsPaneLayoutFullscreen: plain('CroutonPagesBlocksViewsPaneLayoutFullscreen')
      }
    }
  })
  wrappers.push(w)
  await flushPromises()
  await nextTick()
  return w
}
const settle = async () => {
  await flushPromises()
  await nextTick()
}
const click = async (sel: string) => {
  (document.querySelector(sel) as HTMLButtonElement).click()
  await settle()
}
const wrapper = () => document.querySelector('[data-pane-height]') as HTMLElement
const canvasHeight = () => document.querySelector('[data-testid="layout"]')?.getAttribute('data-canvas-height')

describe('the layout box hands its height to the box inside (#5628)', () => {
  // covers: T9
  it('Standard: canvas-height 480px, data-pane-height kept, no inline height', async () => {
    await mountHost()
    expect(canvasHeight()).toBe('480px')
    expect(wrapper().getAttribute('data-pane-height')).toBe('480px')
    expect(wrapper().style.height).toBe('')
    expect(wrapper().getAttribute('style')).toBeNull()
  })

  // covers: T9
  it('opening « Tailles » changes neither; « Hauteur » → Screen height changes both', async () => {
    await mountHost()
    await click('[data-testid="layout-sizes-toggle"]')
    expect(document.querySelector('[data-testid="slider"]')).not.toBeNull()
    expect(canvasHeight()).toBe('480px')
    expect(wrapper().getAttribute('data-pane-height')).toBe('480px')
    await click('[data-item="screen"]')
    expect(canvasHeight()).toBe('max(320px, 90svh)')
    expect(wrapper().getAttribute('data-pane-height')).toBe('max(320px, 90svh)')
    expect(wrapper().getAttribute('style')).toBeNull()
  })

  // covers: T9
  it('a box saved at Screen height starts with canvas-height max(320px, 90svh)', async () => {
    await mountHost('screen')
    expect(canvasHeight()).toBe('max(320px, 90svh)')
  })
})
