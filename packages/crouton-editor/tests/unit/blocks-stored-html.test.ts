/**
 * #5615 — a page stored as HTML opens with its content, editable, and sends nothing.
 *
 * The real Blocks.vue is mounted. The UEditor stand-in mirrors @nuxt/ui 4.13.2's
 * Editor.vue where it matters: a real TipTap Editor with StarterKit + Image +
 * Mention + the passed extensions; `content` and `editable` handed in once, at
 * creation; its `modelValue` watcher (`setContent(newVal)` with the default emit
 * when the JSON differs); and `onUpdate` → `update:modelValue` on a doc change.
 *
 * T3a HTML with text + image opens converted, editable, no emit · T3b markup that
 * converts to nothing → content-error, no editor · T3c a language switch to HTML
 * converts with no emit · T3d typing emits once, keeping old text, image and new.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h, onBeforeUnmount, shallowRef, watch } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Image from '@tiptap/extension-image'
import Mention from '@tiptap/extension-mention'
import Blocks from '../../app/components/Blocks.vue'

const created: Editor[] = []

const UEditorStub = defineComponent({
  name: 'UEditor',
  props: {
    editable: { type: Boolean, default: true },
    extensions: { type: Array, default: () => [] },
    modelValue: { type: null, default: undefined },
    contentType: { type: String, default: 'json' }
  },
  emits: ['update:modelValue'],
  setup(props, { expose, emit }) {
    const ed = new Editor({
      extensions: [StarterKit, Image, Mention, ...(props.extensions as any[])],
      content: props.modelValue as any,
      editable: props.editable,
      onUpdate: ({ editor, transaction, appendedTransactions }) => {
        if (!transaction.docChanged && !appendedTransactions.some(tr => tr.docChanged)) return
        emit('update:modelValue', editor.getJSON())
      }
    })
    created.push(ed)
    watch(() => props.modelValue, (newVal) => {
      if (newVal == null) return
      const currentContent = JSON.stringify(ed.getJSON())
      const newContent = typeof newVal === 'object' ? JSON.stringify(newVal) : String(newVal)
      if (currentContent !== newContent) ed.commands.setContent(newVal as any)
    })
    const editor = shallowRef(ed)
    expose({ editor })
    onBeforeUnmount(() => ed.destroy())
    return () => h('div', { 'data-ueditor': '' })
  }
})

const plain = (name: string, tag = 'div') => defineComponent({
  name,
  inheritAttrs: true,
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
  created.splice(0)
})

function mountBlocks(props: Record<string, unknown>) {
  const wrapper = mount(Blocks as any, { props, global: { stubs } })
  wrappers.push(wrapper)
  return wrapper
}

const settle = async () => {
  await flushPromises()
  await new Promise(r => setTimeout(r, 20))
  await flushPromises()
}

const current = () => created.filter(e => !e.isDestroyed).at(-1)!
const imageCount = (ed: Editor) => {
  let n = 0
  ed.state.doc.descendants((node) => {
    if (node.type.name === 'image') n++
  })
  return n
}

const storedHtml = '<p>Hello <strong>you</strong></p><img src="a.png">'

describe('CroutonEditorBlocks with content stored as HTML (#5615)', () => {
  it('T3a — opens converted (text + image), editable, and emits nothing', async () => {
    const wrapper = mountBlocks({ modelValue: storedHtml })
    await settle()
    const ed = current()
    expect(ed.getText()).toContain('Hello you')
    expect(imageCount(ed)).toBe(1)
    expect(ed.isEditable).toBe(true)
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    expect((wrapper.emitted('content-error') ?? []).some(e => e[0] !== null)).toBe(false)
  })

  it('T3b — markup that converts to nothing shows no editor and emits content-error', async () => {
    const wrapper = mountBlocks({ modelValue: '<video src="v.mp4"></video>' })
    await settle()
    expect(wrapper.find('[data-ueditor]').exists()).toBe(false)
    expect(wrapper.emitted('content-error')?.at(-1)?.[0]).toEqual({ problems: [], content: null })
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  })

  it('T3c — switching to a language stored as HTML converts it with no emit', async () => {
    const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'First' }] }] }
    const wrapper = mountBlocks({ modelValue: JSON.stringify(doc) })
    await settle()
    expect(current().getText()).toBe('First')

    await wrapper.setProps({ modelValue: '<p>Other</p>' })
    await settle()
    expect(current().getText()).toBe('Other')
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  })

  it('T3d — typing emits once, keeping the old text, the image and the new text', async () => {
    const wrapper = mountBlocks({ modelValue: storedHtml })
    await settle()
    const ed = current()
    ed.commands.setTextSelection(ed.state.doc.firstChild!.nodeSize - 1)
    ed.commands.insertContent(' Fresh')
    await settle()

    const emitted = wrapper.emitted('update:modelValue') ?? []
    expect(emitted).toHaveLength(1)
    const json = String(emitted[0]![0])
    expect(json).toContain('Hello ')
    expect(json).toContain('you')
    expect(json).toContain('Fresh')
    expect(json).toContain('"type":"image"')
  })
})
