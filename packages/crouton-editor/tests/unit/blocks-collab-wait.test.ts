/**
 * #4453 — while live editing attaches, the block editor never shows an empty doc.
 *
 * The real Blocks.vue is mounted; UEditor is stubbed with a component that builds a
 * real TipTap Editor (so a schema exists for the #4799 pre-open check). The dynamic
 * import of the Collaboration extension is held on a gate so the wait stays open.
 *
 * T1 hidden behind a spinner during the wait, revealed with live editing after ·
 * T2 read-only for the whole wait · T3 guards: failed check, no live editing,
 * spinner before any schema then removed on a failed check. The #4799 rules
 * themselves are in content-check.test.ts.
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

/**
 * Hold the Collaboration import until the returned function is called. The mock is
 * re-registered (and the module registry reset in afterEach) because a resolved
 * mocked import is cached, so a gate set later would otherwise be ignored.
 */
function holdImport(): () => void {
  let release!: () => void
  hold.gate = new Promise<void>((r) => { release = r })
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

/** UEditor stand-in: a real TipTap Editor (StarterKit, as UEditor builds it), exposed as `editor`. */
const UEditorStub = defineComponent({
  name: 'UEditor',
  props: {
    editable: { type: Boolean, default: true },
    extensions: { type: Array, default: () => [] },
    modelValue: { type: null, default: undefined },
    contentType: { type: String, default: 'json' }
  },
  setup(props, { expose }) {
    const editor = shallowRef(new Editor({ extensions: [StarterKit] }))
    expose({ editor })
    onBeforeUnmount(() => editor.value.destroy())
    return () => h('div', {
      'data-ueditor': '',
      'data-editable': String(props.editable),
      'data-extensions': String(props.extensions.length)
    })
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
  hold.gate = Promise.resolve()
  vi.doUnmock('@tiptap/extension-collaboration')
  vi.resetModules()
})

/** Mounts synchronously, so the first render can be inspected before any watcher runs. */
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

describe('CroutonEditorBlocks while live editing attaches (#4453)', () => {
  it('T1 — hides the waiting editor behind a spinner, then reveals it with live editing attached', async () => {
    const release = holdImport()
    const wrapper = mountBlocks({ yxmlFragment: liveCopy(goodDoc) })
    await settle()

    const waiting = wrapper.find('[data-ueditor]')
    expect(waiting.exists()).toBe(true)
    expect(waiting.classes()).toContain('invisible')
    expect(waiting.attributes('aria-hidden')).toBe('true')
    expect(wrapper.find('[role=status]').exists()).toBe(true)
    expect(waiting.attributes('data-extensions')).toBe('0')

    release()
    await vi.waitFor(() => {
      const ready = wrapper.find('[data-ueditor]')
      expect(ready.exists()).toBe(true)
      expect(ready.classes()).not.toContain('invisible')
      expect(ready.attributes('aria-hidden')).toBeUndefined()
      expect(wrapper.find('[role=status]').exists()).toBe(false)
      expect(Number(ready.attributes('data-extensions'))).toBeGreaterThan(0)
    }, { timeout: 3000 })
  })

  it('T2 — the waiting editor is read-only even after the check has passed', async () => {
    const release = holdImport()
    const wrapper = mountBlocks({ yxmlFragment: liveCopy(goodDoc) })
    await settle()

    // The check has passed (no content-error emitted, editor still drawn) but the import is held.
    expect(wrapper.emitted('content-error')?.some(e => e[0] !== null) ?? false).toBe(false)
    expect(wrapper.find('[data-ueditor]').attributes('data-editable')).toBe('false')

    release()
    await vi.waitFor(() => expect(wrapper.find('[data-ueditor]').attributes('data-editable')).toBe('true'), { timeout: 3000 })
  })
})

describe('CroutonEditorBlocks guards (#4453 + #4799)', () => {
  it('T3a — a failed check shows no editor and no spinner', async () => {
    const wrapper = mountBlocks({ yxmlFragment: liveCopy(badDoc) })
    await settle()
    expect(wrapper.find('[data-ueditor]').exists()).toBe(false)
    expect(wrapper.find('[role=status]').exists()).toBe(false)
  })

  it('T3b — without live editing the editor is visible from the first render, with no spinner', async () => {
    const wrapper = mountBlocks({ modelValue: JSON.stringify(goodDoc) })
    const first = wrapper.find('[data-ueditor]')
    expect(first.exists()).toBe(true)
    expect(first.classes()).not.toContain('invisible')
    expect(wrapper.find('[role=status]').exists()).toBe(false)
    await settle()
    expect(wrapper.find('[data-ueditor]').classes()).not.toContain('invisible')
    expect(wrapper.find('[role=status]').exists()).toBe(false)
  })

  it('T3c — the spinner shows before any schema exists, and a failed check removes it (never spins forever)', async () => {
    holdImport()
    const wrapper = mountBlocks({ yxmlFragment: liveCopy(badDoc) })
    // First render: no schema yet, check pending.
    expect(wrapper.find('[role=status]').exists()).toBe(true)
    expect(wrapper.find('[data-ueditor]').classes()).toContain('invisible')

    await settle()
    expect(wrapper.find('[role=status]').exists()).toBe(false)
    expect(wrapper.find('[data-ueditor]').exists()).toBe(false)
  })
})
