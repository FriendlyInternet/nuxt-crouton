/**
 * T10 (#5628) — the page editor's scroll area keeps a stable scrollbar gutter, as the
 * full-screen layout editor does. A layout box's height follows its width, so with a
 * classic scrollbar the page could otherwise flip between two widths forever.
 *
 * The real Blocks.vue is mounted; the UEditor stand-in records the `ui` it is handed (the
 * scroll area is its `content` slot class). A real-browser replay with a classic scrollbar
 * needs the full TipTap editor in Chrome; the settling is checked by hand on the preview.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import Blocks from '../../app/components/Blocks.vue'

const seen: { ui?: Record<string, string> } = {}
const UEditorStub = defineComponent({
  name: 'UEditor',
  props: { ui: { type: Object, default: undefined } },
  setup(props) {
    seen.ui = props.ui as Record<string, string> | undefined
    return () => h('div', { 'data-ueditor': '' })
  }
})
const plain = (name: string, tag = 'div') => defineComponent({
  name,
  setup: (_, { slots }) => () => h(tag, {}, slots.default?.())
})
const stubs = {
  UEditor: UEditorStub,
  UEditorToolbar: plain('UEditorToolbar'),
  UEditorDragHandle: plain('UEditorDragHandle'),
  UEditorSuggestionMenu: plain('UEditorSuggestionMenu'),
  UButton: plain('UButton', 'button'),
  UIcon: plain('UIcon', 'span'),
  UDrawer: plain('UDrawer'),
  UInput: plain('UInput', 'input')
}

const wrappers: VueWrapper[] = []
afterEach(() => {
  wrappers.splice(0).forEach(w => w.unmount())
  delete seen.ui
})

describe('CroutonEditorBlocks: a stable scrollbar gutter (#5628)', () => {
  // covers: T10
  it('the editor\'s scroll area carries [scrollbar-gutter:stable]', async () => {
    const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hi' }] }] }
    wrappers.push(mount(Blocks, { props: { modelValue: JSON.stringify(doc) }, global: { stubs } }))
    await flushPromises()
    await new Promise(r => setTimeout(r, 20))
    await flushPromises()
    expect(seen.ui?.content).toBeDefined()
    expect(seen.ui!.content!.split(/\s+/)).toContain('[scrollbar-gutter:stable]')
    expect(seen.ui!.content).toContain('overflow-auto')
  })
})
