/**
 * #5669 — Blocks.vue never sends an update nobody typed.
 *
 * The real Blocks.vue with the real UEditor (Nuxt UI via `@nuxt/ui/vite`, happy-dom).
 * With a placeholder, UEditor dispatches a transaction on create; StarterKit's trailing
 * node then adds an empty paragraph after a last block that isn't one. On a content swap
 * UEditor's modelValue watcher calls setContent, which fills in block defaults. Neither
 * is an edit, so neither may reach `update:modelValue`.
 *
 * T4 opening a doc ending in a list, and a heading without attrs, emits nothing; inserting
 *    a word emits, and deleting it again emits too ·
 * T8 swapping modelValue (a language switch or Reset) shows the new text and emits nothing.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h, ref, toRaw } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { TooltipProvider } from 'reka-ui'
import type { Editor } from '@tiptap/core'
import Blocks from '../../app/components/Blocks.vue'

const text = (t: string) => ({ type: 'text', text: t })
const listDoc = {
  type: 'doc',
  content: [
    { type: 'paragraph', content: [text('Intro')] },
    { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [text('one')] }] }] }
  ]
}
const headingDoc = {
  type: 'doc',
  content: [{ type: 'heading', content: [text('Title')] }]
}

const wrappers: VueWrapper[] = []
afterEach(() => {
  wrappers.splice(0).forEach(w => w.unmount())
})

const settle = async () => {
  await flushPromises()
  await new Promise(r => setTimeout(r, 20))
  await flushPromises()
}

function mountBlocks(initial: object) {
  const model = ref<string>(JSON.stringify(initial))
  const emits: string[] = []
  const Host = defineComponent({
    setup: () => () => h(TooltipProvider, () => h(Blocks, {
      'modelValue': model.value,
      'placeholder': 'Type / for blocks',
      'contentType': 'json',
      'onUpdate:modelValue': (v: string) => { emits.push(v) }
    }))
  })
  const wrapper = mount(Host, { attachTo: document.body })
  wrappers.push(wrapper)
  const editor = () => toRaw((wrapper.findComponent(Blocks).vm as any).$.exposed.editor.value) as Editor | null
  return { model, emits, editor }
}

describe('CroutonEditorBlocks sends no update nobody typed (#5669)', () => {
  it('T4 — opening a doc that ends in a list emits nothing', async () => {
    const m = mountBlocks(listDoc)
    await settle()
    expect(m.editor()).toBeTruthy()
    expect(m.editor()!.getText()).toContain('one')
    expect(m.emits).toEqual([])
  })

  it('T4 — opening a heading saved without attrs emits nothing', async () => {
    const m = mountBlocks(headingDoc)
    await settle()
    expect(m.editor()!.getText()).toContain('Title')
    expect(m.emits).toEqual([])
  })

  it('T4 — inserting a word emits, and deleting it again emits too', async () => {
    const m = mountBlocks(listDoc)
    await settle()
    const ed = m.editor()!
    ed.commands.insertContentAt(1, 'Hello ')
    await settle()
    expect(m.emits.length).toBe(1)
    expect(m.emits[0]).toContain('Hello ')
    m.model.value = m.emits[0]!
    await settle()

    ed.commands.deleteRange({ from: 1, to: 7 })
    await settle()
    expect(m.emits.length).toBe(2)
    expect(m.emits[1]).not.toContain('Hello')
  })

  it('T8 — swapping modelValue shows the new text and emits nothing', async () => {
    const m = mountBlocks(listDoc)
    await settle()
    m.model.value = JSON.stringify(headingDoc)
    await settle()
    expect(m.editor()!.getText()).toContain('Title')
    expect(m.editor()!.getText()).not.toContain('one')
    expect(m.emits).toEqual([])
  })
})
