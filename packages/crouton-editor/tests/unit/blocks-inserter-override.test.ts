/**
 * #5092 — the phone « + » sheet can list another set of blocks (`inserterOverride`).
 *
 * The real Blocks.vue is mounted; UEditor is stubbed with a component that builds a real
 * TipTap Editor (as in blocks-collab-wait.test.ts). The toolbar, the sheet and the list are
 * small stand-ins that render buttons, so the test drives the same handlers a tap would.
 * The viewport is `window.matchMedia` (Blocks.vue reads `(max-width: 1023.98px)` on mount).
 *
 * T1 phone + override → override items, choose (no editor insert), sheet closes; no override →
 * page blocks inserted as today · T2 phone, no suggestionItems + override → « + » shows and opens
 * the sheet · T3 laptop + override → « + » only with suggestionItems, it types « / », no sheet.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, onBeforeUnmount, shallowRef } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { Editor } from '@tiptap/vue-3'
import StarterKit from '@tiptap/starter-kit'
import Blocks from '../../app/components/Blocks.vue'

const UEditorStub = defineComponent({
  name: 'UEditor',
  props: {
    editable: { type: Boolean, default: true },
    extensions: { type: Array, default: () => [] },
    modelValue: { type: null, default: undefined },
    contentType: { type: String, default: 'json' }
  },
  setup(_props, { expose }) {
    const editor = shallowRef(new Editor({ element: document.createElement('div'), extensions: [StarterKit] }))
    expose({ editor })
    onBeforeUnmount(() => editor.value.destroy())
    return () => h('div', { 'data-ueditor': '' })
  }
})

const plain = (name: string, tag = 'div') => defineComponent({
  name,
  setup: (_, { slots }) => () => h(tag, {}, slots.default?.())
})

/** One button per toolbar item, labelled like the real one. */
const UEditorToolbarStub = defineComponent({
  name: 'UEditorToolbar',
  props: { items: { type: Array, default: () => [] }, editor: { type: null, default: null } },
  setup(props) {
    return () => h('div', { 'data-toolbar': '' }, (props.items as any[][]).flat().map(item =>
      h('button', { 'aria-label': item['aria-label'] ?? item.label, 'onClick': () => item.onClick?.() })))
  }
})

const UDrawerStub = defineComponent({
  name: 'UDrawer',
  props: { open: { type: Boolean, default: false }, title: { type: String, default: '' } },
  emits: ['update:open'],
  setup(props, { slots }) {
    return () => props.open ? h('div', { 'data-sheet': '', 'data-title': props.title }, slots.body?.()) : null
  }
})

/** A row per item; a click chooses, a `hold` event on the row (the test fires it) holds. */
const InserterListStub = defineComponent({
  name: 'CroutonEditorInserterList',
  props: { groups: { type: Array, default: () => [] }, emptyLabel: { type: String, default: '' }, holdable: { type: Boolean, default: false } },
  emits: ['choose', 'hold'],
  setup(props, { emit }) {
    return () => h('div', { 'data-list': '', 'data-holdable': String(props.holdable) }, (props.groups as { items: any[] }[]).flatMap(g => g.items).map(item =>
      h('button', {
        'data-row': item.label,
        'onClick': () => emit('choose', item),
        'onHold': (e: CustomEvent) => emit('hold', item, e.detail)
      }, item.label)))
  }
})

const stubs = {
  UEditor: UEditorStub,
  UEditorToolbar: UEditorToolbarStub,
  UEditorDragHandle: plain('UEditorDragHandle'),
  UEditorSuggestionMenu: plain('UEditorSuggestionMenu'),
  UButton: plain('UButton', 'button'),
  UIcon: plain('UIcon', 'span'),
  UDrawer: UDrawerStub,
  UInput: plain('UInput', 'input'),
  CroutonEditorInserterList: InserterListStub
}

const pageBlocks = [
  // A real StarterKit command, so the insert lands in the document
  { type: 'horizontalRule', label: 'Divider', command: 'setHorizontalRule', category: 'Content' }
]
const layoutBlocks = [
  { type: 'calendar', label: 'Calendar', command: 'calendar', category: 'Layout blocks' },
  { type: 'locations', label: 'Locations', command: 'locations', category: 'Layout blocks' }
]

function setViewport(small: boolean) {
  window.matchMedia = (() => ({ matches: small, addEventListener() {}, removeEventListener() {} })) as any
}

const wrappers: VueWrapper[] = []
afterEach(() => {
  wrappers.splice(0).forEach(w => w.unmount())
})

async function mountBlocks(props: Record<string, unknown>) {
  const wrapper = mount(Blocks as any, { props, global: { stubs }, attachTo: document.body })
  wrappers.push(wrapper)
  await flushPromises()
  await new Promise(r => setTimeout(r, 0))
  await flushPromises()
  return wrapper
}

const plusButton = (w: VueWrapper) => w.find('[data-toolbar] button[aria-label="Insert block"]')
const editorOf = (w: VueWrapper) => (w.vm as any).editor as Editor

describe('CroutonEditorBlocks inserterOverride on a phone (#5092)', () => {
  // covers: T1
  it('E1 — the sheet lists the override items; choosing calls choose, inserts nothing, closes the sheet', async () => {
    setViewport(true)
    const choose = vi.fn()
    const w = await mountBlocks({
      suggestionItems: pageBlocks,
      inserterOverride: { items: layoutBlocks, subtitle: 'Adding to the layout', choose }
    })
    const editor = editorOf(w)
    const before = JSON.stringify(editor.getJSON())

    await plusButton(w).trigger('click')
    const sheet = w.find('[data-sheet]')
    expect(sheet.exists()).toBe(true)
    expect(sheet.text()).toContain('Adding to the layout')
    expect(sheet.findAll('[data-row]').map(r => r.attributes('data-row'))).toEqual(['Calendar', 'Locations'])

    await sheet.find('[data-row="Calendar"]').trigger('click')
    expect(choose).toHaveBeenCalledTimes(1)
    expect(choose.mock.calls[0]![0]).toMatchObject({ command: 'calendar' })
    expect(JSON.stringify(editor.getJSON())).toBe(before)
    expect(w.find('[data-sheet]').exists()).toBe(false)
  })

  // covers: T1
  it('E1 — with no override the phone sheet lists the page blocks and inserts the chosen one', async () => {
    setViewport(true)
    const w = await mountBlocks({ suggestionItems: pageBlocks })
    const editor = editorOf(w)

    await plusButton(w).trigger('click')
    const sheet = w.find('[data-sheet]')
    expect(sheet.findAll('[data-row]').map(r => r.attributes('data-row'))).toEqual(['Divider'])
    expect(sheet.find('p').exists()).toBe(false)

    await sheet.find('[data-row="Divider"]').trigger('click')
    expect(JSON.stringify(editor.getJSON())).toContain('horizontalRule')
    expect(w.find('[data-sheet]').exists()).toBe(false)
  })

  // covers: T2
  it('E2 — no suggestionItems + override: the toolbar « + » shows and opens the sheet', async () => {
    setViewport(true)
    const choose = vi.fn()
    const w = await mountBlocks({ suggestionItems: [], inserterOverride: { items: layoutBlocks, choose } })
    expect(plusButton(w).exists()).toBe(true)
    await plusButton(w).trigger('click')
    expect(w.find('[data-sheet]').exists()).toBe(true)
    expect(w.findAll('[data-row]').length).toBe(2)
  })

  // covers: T2
  it('E2 — no suggestionItems and no override: no « + » (unchanged)', async () => {
    setViewport(true)
    const w = await mountBlocks({ suggestionItems: [] })
    expect(plusButton(w).exists()).toBe(false)
  })
})

describe('CroutonEditorBlocks inserterOverride.startDrag on a phone (#5188)', () => {
  // covers: T4
  it('E1 — with startDrag the list is holdable; a hold calls startDrag(item, event), not choose, and closes the sheet', async () => {
    setViewport(true)
    const choose = vi.fn()
    const startDrag = vi.fn()
    const w = await mountBlocks({ suggestionItems: pageBlocks, inserterOverride: { items: layoutBlocks, choose, startDrag } })
    await plusButton(w).trigger('click')
    expect(w.find('[data-list]').attributes('data-holdable')).toBe('true')

    const evt = new PointerEvent('pointerdown', { pointerId: 1 })
    w.find('[data-row="Calendar"]').element.dispatchEvent(new CustomEvent('hold', { detail: evt }))
    await flushPromises()
    expect(startDrag).toHaveBeenCalledTimes(1)
    expect(startDrag.mock.calls[0]![0]).toMatchObject({ command: 'calendar' })
    expect(startDrag.mock.calls[0]![1]).toBe(evt)
    expect(choose).not.toHaveBeenCalled()
    expect(w.find('[data-sheet]').exists()).toBe(false)
  })

  // covers: T4
  it('E1 — with startDrag a short tap still chooses', async () => {
    setViewport(true)
    const choose = vi.fn()
    const startDrag = vi.fn()
    const w = await mountBlocks({ suggestionItems: pageBlocks, inserterOverride: { items: layoutBlocks, choose, startDrag } })
    await plusButton(w).trigger('click')
    await w.find('[data-row="Calendar"]').trigger('click')
    expect(choose).toHaveBeenCalledTimes(1)
    expect(startDrag).not.toHaveBeenCalled()
  })

  // covers: T4
  it('E1 — an override without startDrag is not holdable', async () => {
    setViewport(true)
    const w = await mountBlocks({ suggestionItems: pageBlocks, inserterOverride: { items: layoutBlocks, choose: vi.fn() } })
    await plusButton(w).trigger('click')
    expect(w.find('[data-list]').attributes('data-holdable')).toBe('false')
  })
})

describe('CroutonEditorBlocks inserterOverride on a laptop (#5092)', () => {
  // covers: T3
  it('E3 — override ignored: no « + » without suggestionItems', async () => {
    setViewport(false)
    const w = await mountBlocks({ suggestionItems: [], inserterOverride: { items: layoutBlocks, choose: vi.fn() } })
    expect(plusButton(w).exists()).toBe(false)
  })

  // covers: T3
  it('E3 — override ignored: « + » types « / », the sheet stays shut, choose is not called', async () => {
    setViewport(false)
    const choose = vi.fn()
    const w = await mountBlocks({ suggestionItems: pageBlocks, inserterOverride: { items: layoutBlocks, choose } })
    expect(plusButton(w).exists()).toBe(true)
    await plusButton(w).trigger('click')
    expect(editorOf(w).getText()).toContain('/')
    expect(w.find('[data-sheet]').exists()).toBe(false)
    expect(choose).not.toHaveBeenCalled()
  })
})
