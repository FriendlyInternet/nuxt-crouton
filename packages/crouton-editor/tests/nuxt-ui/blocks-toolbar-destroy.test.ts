/**
 * #5620 — the toolbar never renders a destroyed editor.
 *
 * The real Blocks.vue with the real UEditorToolbar (Nuxt UI via `@nuxt/ui/vite`, inside a
 * TooltipProvider). UEditor is stubbed with a component that builds a real TipTap Editor and
 * destroys it on unmount, as UEditor does. Going from a live copy to none flips Blocks'
 * :key, so the editor is destroyed and rebuilt — the path a lost connection took.
 *
 * T3 the swap collects no error and the toolbar comes back for the new editor ·
 * T4 a destroy event from the OLD editor leaves the new one bound.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, onBeforeUnmount, ref, shallowRef, toRaw } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { TooltipProvider } from 'reka-ui'
import * as Y from 'yjs'
import { Editor, getSchema } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { prosemirrorJSONToYXmlFragment } from '@tiptap/y-tiptap'
import UEditorToolbar from '@nuxt/ui/components/EditorToolbar.vue'
import Blocks from '../../app/components/Blocks.vue'

const schema = getSchema([StarterKit])
const p = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const doc = { type: 'doc', content: [p('Test page'), p('more')] }

function liveCopy(): Y.XmlFragment {
  const fragment = new Y.Doc().getXmlFragment('default')
  prosemirrorJSONToYXmlFragment(schema, doc, fragment)
  return fragment
}

/** UEditor stand-in: a real TipTap Editor (StarterKit), exposed as `editor`, destroyed on unmount. */
const UEditorStub = defineComponent({
  name: 'UEditor',
  props: {
    editable: { type: Boolean, default: true },
    extensions: { type: Array, default: () => [] },
    modelValue: { type: null, default: undefined },
    contentType: { type: String, default: 'json' }
  },
  setup(_props, { expose }) {
    const editor = shallowRef(new Editor({ extensions: [StarterKit] }))
    expose({ editor })
    onBeforeUnmount(() => editor.value.destroy())
    return () => h('div', { 'data-ueditor': '' })
  }
})

const plain = (name: string, tag = 'div') => defineComponent({
  name,
  setup: (_, { slots }) => () => h(tag, {}, slots.default?.())
})

const stubs = {
  UEditor: UEditorStub,
  UEditorDragHandle: plain('UEditorDragHandle'),
  UEditorSuggestionMenu: plain('UEditorSuggestionMenu'),
  UIcon: plain('UIcon', 'span'),
  UDrawer: plain('UDrawer'),
  UInput: plain('UInput', 'input'),
  CroutonEditorInserterList: plain('CroutonEditorInserterList')
}

const wrappers: VueWrapper[] = []
afterEach(() => {
  wrappers.splice(0).forEach(w => w.unmount())
  vi.restoreAllMocks()
})

function mountBlocks(initial: Y.XmlFragment | undefined) {
  const fragment = ref<Y.XmlFragment | undefined>(initial)
  const errors: unknown[] = []
  // Errors reach the test either way: Vue's app errorHandler, or a console.error
  const consoleError = vi.spyOn(console, 'error').mockImplementation((...args) => { errors.push(args) })
  const Host = defineComponent({
    setup: () => () => h(TooltipProvider, () => h(Blocks, { yxmlFragment: fragment.value, modelValue: JSON.stringify(doc) }))
  })
  const wrapper = mount(Host, {
    global: {
      stubs,
      components: { UEditorToolbar },
      config: { errorHandler: (err) => { errors.push(err) } }
    }
  })
  wrappers.push(wrapper)
  const blocks = () => wrapper.findComponent(Blocks)
  // The exposed `editor` (Blocks' editorInstance ref), read off the instance's expose object
  const bound = () => toRaw((blocks().vm as any).$.exposed.editor.value) as Editor | null
  const toolbar = () => wrapper.findComponent(UEditorToolbar)
  return { wrapper, fragment, errors, consoleError, blocks, bound, toolbar }
}

const settle = async () => {
  await flushPromises()
  await new Promise(r => setTimeout(r, 20))
  await flushPromises()
}

describe('CroutonEditorBlocks toolbar after the editor is destroyed (#5620)', () => {
  it('T3 — live copy → none: no error, and the toolbar comes back for the new editor', async () => {
    const m = mountBlocks(liveCopy())
    await settle()
    const first = m.bound()
    expect(first).toBeTruthy()
    expect(m.toolbar().exists()).toBe(true)

    m.fragment.value = undefined
    await settle()

    expect(m.errors).toEqual([])
    expect(first!.isDestroyed).toBe(true)
    const second = m.bound()
    expect(second).toBeTruthy()
    expect(second).not.toBe(first)
    expect(second!.isDestroyed).toBe(false)
    expect(m.toolbar().exists()).toBe(true)
    expect(toRaw(m.toolbar().props('editor'))).toBe(second)
  })

  it('T4 — a destroy event from the older editor leaves the newer one bound', async () => {
    const m = mountBlocks(liveCopy())
    await settle()
    const first = m.bound()!
    m.fragment.value = undefined
    await settle()
    const second = m.bound()
    expect(second).toBeTruthy()
    expect(second).not.toBe(first)

    first.emit('destroy')
    await settle()

    expect(m.bound()).toBe(second)
    expect(m.toolbar().exists()).toBe(true)
    expect(m.errors).toEqual([])
  })
})
