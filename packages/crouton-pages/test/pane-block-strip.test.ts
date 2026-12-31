// @vitest-environment happy-dom
/**
 * P2 (#5092) — the layout block's inner strip of blocks hides where the page editor's
 * phone « + » sheet can add layout blocks. A real TipTap editor (`useEditor` +
 * `EditorContent`, as UEditor draws it) renders the real PaneBlock extension, whose
 * node view is the real PaneBlockView.vue. A host component above the editor provides
 * `'croutonPagesSheetAddsLayoutBlocks'` (or nothing — the BlockEditor.vue case), which
 * proves the value crosses the node-view boundary. CroutonLayout is a stand-in that shows
 * the `palette` prop it receives.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, provide, ref } from 'vue'
import type { Ref } from 'vue'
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

// Minimal document schema (StarterKit's three base nodes)
const Doc = Node.create({ name: 'doc', topNode: true, content: 'block+' })
const Paragraph = Node.create({ name: 'paragraph', group: 'block', content: 'inline*', parseHTML: () => [{ tag: 'p' }], renderHTML: () => ['p', 0] })
const Text = Node.create({ name: 'text', group: 'inline' })

const content = { type: 'doc', content: [{ type: 'paneBlock', attrs: { layout: null } }] }

/** `flag` undefined → provides nothing. */
function hostFor(flag: Ref<boolean> | undefined) {
  return defineComponent({
    name: 'Host',
    setup() {
      if (flag) provide('croutonPagesSheetAddsLayoutBlocks', flag)
      const editor = useEditor({ extensions: [Doc, Paragraph, Text, PaneBlock], content })
      return () => editor.value ? h(EditorContent, { editor: editor.value }) : null
    }
  })
}

const plain = (name: string) => defineComponent({ name, setup: (_p, { slots }) => () => h('div', {}, slots.default?.()) })
const CroutonLayout = defineComponent({
  name: 'CroutonLayout',
  props: { palette: { type: Boolean, default: true }, inserterActive: Boolean, modelValue: { type: null, default: null } },
  setup: props => () => h('div', { 'data-layout': '', 'data-palette': String(props.palette) })
})

const wrappers: VueWrapper[] = []
afterEach(() => {
  wrappers.splice(0).forEach(w => w.unmount())
})

async function mountHost(flag: Ref<boolean> | undefined) {
  const w = mount(hostFor(flag), {
    attachTo: document.body,
    global: {
      components: {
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

const palette = () => document.querySelector('[data-layout]')?.getAttribute('data-palette')

describe('P2 PaneBlockView inner strip under the phone sheet (#5092)', () => {
  // covers: T5
  it('flag true (page editor below lg) → the strip is hidden, and it follows the flag', async () => {
    const flag = ref(true)
    await mountHost(flag)
    expect(palette()).toBe('false')
    flag.value = false
    await nextTick()
    expect(palette()).toBe('true')
  })

  // covers: T5
  it('flag false (laptop width, no Blocks panel) → the strip stays', async () => {
    await mountHost(ref(false))
    expect(palette()).toBe('true')
  })

  // covers: T5
  it('no provider (BlockEditor.vue) → the strip stays', async () => {
    await mountHost(undefined)
    expect(palette()).toBe('true')
  })
})
