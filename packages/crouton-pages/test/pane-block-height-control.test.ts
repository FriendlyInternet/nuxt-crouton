// @vitest-environment happy-dom
/**
 * H3 (#5286) — the layout box's editor header has a Height choice: Standard (480) or
 * Screen height. A real TipTap editor renders the real PaneBlock extension, whose node
 * view is the real PaneBlockView.vue (host pattern from pane-block-strip.test.ts).
 * USelect is a stand-in that draws one button per item and emits `update:modelValue`.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import type { PropType } from 'vue'
import { Node } from '@tiptap/core'
import type { Editor } from '@tiptap/core'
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

let editorRef: Editor | undefined

function hostFor(height: unknown) {
  return defineComponent({
    name: 'Host',
    setup() {
      const attrs = height === undefined ? { layout: null } : { layout: null, height }
      const editor = useEditor({ extensions: [Doc, Paragraph, Text, PaneBlock], content: { type: 'doc', content: [{ type: 'paneBlock', attrs }] } })
      return () => {
        editorRef = editor.value
        return editor.value ? h(EditorContent, { editor: editor.value }) : null
      }
    }
  })
}

type Item = { label: string, value: unknown, disabled?: boolean }
const USelect = defineComponent({
  name: 'USelect',
  props: { items: { type: Array as PropType<Item[]>, default: () => [] }, modelValue: { type: null, default: null } },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h('div', { 'data-select': '', 'data-value': String(props.modelValue) },
    props.items.map(item => h('button', {
      'data-item': String(item.value),
      'data-label': item.label,
      'disabled': item.disabled || undefined,
      'onClick': () => emit('update:modelValue', item.value)
    }, item.label)))
})

const plain = (name: string) => defineComponent({ name, setup: (_p, { slots }) => () => h('div', {}, slots.default?.()) })

const wrappers: VueWrapper[] = []
afterEach(() => {
  wrappers.splice(0).forEach(w => w.unmount())
  editorRef = undefined
})

async function mountHost(height?: unknown) {
  const w = mount(hostFor(height), {
    attachTo: document.body,
    global: {
      components: {
        USelect,
        CroutonLayout: plain('CroutonLayout'),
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

const pick = async (value: string) => {
  (document.querySelector(`[data-item="${value}"]`) as HTMLButtonElement).click()
  await flushPromises()
  await nextTick()
}
const savedHeight = () => (editorRef!.getJSON().content![0]!.attrs as { height: unknown }).height
const composerHeight = () => document.querySelector('[data-pane-height]')?.getAttribute('data-pane-height')
const selected = () => document.querySelector('[data-select]')?.getAttribute('data-value')

describe('H3 the layout box Height control (#5286)', () => {
  // covers: T2
  it('choosing Screen height saves "screen" and the composer follows the screen', async () => {
    await mountHost()
    expect(selected()).toBe('480')
    expect(composerHeight()).toBe('480px')
    await pick('screen')
    expect(savedHeight()).toBe('screen')
    expect(composerHeight()).toBe('max(320px, 90svh)')
    expect(selected()).toBe('screen')
  })

  // covers: T2
  it('choosing Standard sets 480', async () => {
    await mountHost('screen')
    expect(selected()).toBe('screen')
    await pick('480')
    expect(savedHeight()).toBe(480)
    expect(composerHeight()).toBe('480px')
  })

  // covers: T2
  it('choosing Grow with content saves "content" and the composer keeps 480 px to edit in', async () => {
    await mountHost()
    const item = document.querySelector('[data-item="content"]') as HTMLButtonElement
    expect(item.getAttribute('data-label')).toBe('pages.paneBlock.heightContent')
    await pick('content')
    expect(savedHeight()).toBe('content')
    expect(selected()).toBe('content')
    expect(composerHeight()).toBe('480px')
  })

  // covers: T2
  it('a box saved at 600 shows a read-only « 600 px » item and keeps 600', async () => {
    await mountHost(600)
    expect(selected()).toBe('600')
    const custom = document.querySelector('[data-item="600"]') as HTMLButtonElement
    expect(custom.getAttribute('data-label')).toBe('600 px')
    expect(custom.disabled).toBe(true)
    expect(savedHeight()).toBe(600)
    expect(composerHeight()).toBe('600px')
  })
})
