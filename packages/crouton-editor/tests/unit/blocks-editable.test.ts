/**
 * #5615 — the running editor follows `editable`.
 *
 * The real Blocks.vue is mounted. The UEditor stand-in hands `editable` to a real
 * TipTap Editor ONCE, at creation, like @nuxt/ui's UEditor does — the previous
 * stand-in never passed it on, which is how the lock got through. So these tests
 * read the editor's own `isEditable`, not the prop.
 *
 * T1a JSON page without co-editing becomes editable after the check · T1b the prop
 * going false reaches the editor · T1c an unknown block still gives no editor +
 * content-error (#4799) · T1d co-editing stays read-only until it attaches (#4453).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, onBeforeUnmount, shallowRef } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import * as Y from 'yjs'
import { Schema } from '@tiptap/pm/model'
import { Editor, getSchema } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { prosemirrorJSONToYXmlFragment } from '@tiptap/y-tiptap'

const hold = { gate: Promise.resolve() as Promise<void> }

/** Hold the Collaboration import until the returned function is called (see blocks-collab-wait). */
function holdImport(): () => void {
  let release!: () => void
  hold.gate = new Promise<void>((r) => {
    release = r
  })
  return release
}

const editorSchema = getSchema([StarterKit])
const seedSchema = new Schema({
  nodes: editorSchema.spec.nodes.append({
    notARealBlock: { group: 'block', atom: true, toDOM: () => ['div', { 'data-x': '' }] }
  }),
  marks: editorSchema.spec.marks
})
const p = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const goodDoc = { type: 'doc', content: [p('Test page'), p('more')] }
const badDoc = { type: 'doc', content: [p('hi'), { type: 'notARealBlock' }] }

function liveCopy(json: Record<string, any>): Y.XmlFragment {
  const ydoc = new Y.Doc()
  const fragment = ydoc.getXmlFragment('default')
  prosemirrorJSONToYXmlFragment(seedSchema, json, fragment)
  return fragment
}

/** Every editor the stand-in created, newest last. */
const created: Editor[] = []

/** UEditor stand-in: `editable` and `content` go to a real Editor once, at creation. */
const UEditorStub = defineComponent({
  name: 'UEditor',
  props: {
    editable: { type: Boolean, default: true },
    extensions: { type: Array, default: () => [] },
    modelValue: { type: null, default: undefined },
    contentType: { type: String, default: 'json' }
  },
  setup(props, { expose }) {
    const ed = new Editor({
      extensions: [StarterKit],
      content: props.modelValue as any,
      editable: props.editable
    })
    created.push(ed)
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
let Blocks: any
beforeEach(async () => {
  vi.doMock('@tiptap/extension-collaboration', async () => {
    await hold.gate
    return await vi.importActual<typeof import('@tiptap/extension-collaboration')>('@tiptap/extension-collaboration')
  })
  Blocks = (await import('../../app/components/Blocks.vue')).default
})
afterEach(() => {
  wrappers.splice(0).forEach(w => w.unmount())
  created.splice(0)
  hold.gate = Promise.resolve()
  vi.doUnmock('@tiptap/extension-collaboration')
  vi.resetModules()
})

function mountBlocks(props: Record<string, unknown>) {
  const wrapper = mount(Blocks, { props, global: { stubs } })
  wrappers.push(wrapper)
  return wrapper
}

const settle = async () => {
  await flushPromises()
  await new Promise(r => setTimeout(r, 20))
  await flushPromises()
}

const current = () => created.filter(e => !e.isDestroyed).at(-1)

describe('CroutonEditorBlocks: the running editor follows editable (#5615)', () => {
  it('T1a — a JSON page without co-editing becomes editable once the check passes', async () => {
    const wrapper = mountBlocks({ modelValue: JSON.stringify(goodDoc) })
    await settle()
    expect(wrapper.find('[data-ueditor]').exists()).toBe(true)
    expect(current()?.isEditable).toBe(true)
  })

  it('T1b — the editable prop going false later reaches the running editor', async () => {
    const wrapper = mountBlocks({ modelValue: JSON.stringify(goodDoc) })
    await settle()
    expect(current()?.isEditable).toBe(true)
    await wrapper.setProps({ editable: false })
    await settle()
    expect(current()?.isEditable).toBe(false)
  })

  it('T1c — an unknown block still shows no editor and emits content-error', async () => {
    const wrapper = mountBlocks({ modelValue: JSON.stringify(badDoc) })
    await settle()
    expect(wrapper.find('[data-ueditor]').exists()).toBe(false)
    const errors = wrapper.emitted('content-error') ?? []
    expect(errors.some(e => e[0] !== null)).toBe(true)
  })

  it('T1d — with co-editing the editor stays read-only until live editing attaches', async () => {
    const release = holdImport()
    mountBlocks({ yxmlFragment: liveCopy(goodDoc) })
    await settle()
    expect(current()?.isEditable).toBe(false)

    release()
    await vi.waitFor(() => expect(current()?.isEditable).toBe(true), { timeout: 3000 })
  })
})
