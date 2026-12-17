// @vitest-environment happy-dom
/**
 * #5418 diagnostic — remove in Part 2 (T1).
 *
 * The real PaneBlock extension in a real TipTap editor (host pattern of
 * pane-block-height-control.test.ts): its node view, the real PaneBlockView.vue, hooks a
 * transaction listener that logs every change of the box's `layout` as one
 * `[layout-write #5418]` console line, tagged `local`, `sync` (y-tiptap's `y-sync$`
 * meta with `isChangeOrigin`) or `undo` (`isUndoRedoOperation`).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import { Node } from '@tiptap/core'
import type { Editor } from '@tiptap/core'
import { EditorContent, useEditor } from '@tiptap/vue-3'

vi.mock('@fyit/crouton-layout/app/composables/useActiveLayoutInserter', () => ({
  useActiveLayoutInserter: () => ({ panelPresent: ref(false) })
}))
vi.stubGlobal('useT', () => ({ t: (key: string, fallback?: string) => fallback ?? key }))

const { PaneBlock } = await import('../app/editor/extensions/pane-block')

const Doc = Node.create({ name: 'doc', topNode: true, content: 'block+' })
const Paragraph = Node.create({ name: 'paragraph', group: 'block', content: 'inline*', parseHTML: () => [{ tag: 'p' }], renderHTML: () => ['p', 0] })
const Text = Node.create({ name: 'text', group: 'inline' })

const leaf = (blockId: string) => ({ type: 'leaf', blockId })
const one = { renderer: 'panes', root: leaf('bookings-calendar-only') }
const two = {
  renderer: 'panes',
  root: { type: 'split', direction: 'horizontal', children: [leaf('bookings-calendar-only'), leaf('bookings-calendar')] }
}

let editorRef: Editor | undefined
const Host = defineComponent({
  name: 'Host',
  setup() {
    const editor = useEditor({ extensions: [Doc, Paragraph, Text, PaneBlock], content: { type: 'doc', content: [{ type: 'paneBlock', attrs: { layout: one } }] } })
    return () => {
      editorRef = editor.value
      return editor.value ? h(EditorContent, { editor: editor.value }) : null
    }
  }
})

const plain = (name: string) => defineComponent({ name, setup: (_p, { slots }) => () => h('div', {}, slots.default?.()) })

let info: { mock: { calls: unknown[][] }, mockRestore: () => void }
const wrappers: VueWrapper[] = []
beforeEach(() => {
  info = vi.spyOn(console, 'info').mockImplementation(() => {})
})
afterEach(() => {
  wrappers.splice(0).forEach(w => w.unmount())
  editorRef = undefined
  info.mockRestore()
})

async function mountHost() {
  const w = mount(Host, {
    attachTo: document.body,
    global: {
      components: {
        USelect: plain('USelect'),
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

/** The parsed `[layout-write #5418]` lines written so far. */
const lines = () => info.mock.calls
  .map((args: unknown[]) => String(args[0]))
  .filter((s: string) => s.startsWith('[layout-write #5418] '))
  .map((s: string) => JSON.parse(s.slice('[layout-write #5418] '.length)) as Record<string, unknown>)

function setLayout(layout: unknown, meta?: Record<string, unknown>) {
  const editor = editorRef!
  const tr = editor.state.tr.setNodeAttribute(0, 'layout', layout)
  if (meta) tr.setMeta('y-sync$', meta)
  editor.view.dispatch(tr)
}

describe('T1 #5418 diagnostic: every layout write is logged with where it came from', () => {
  it('logs a local add, a sync back to one leaf, and an undo', async () => {
    await mountHost()
    expect(editorRef).toBeTruthy()

    setLayout(two)
    const local = lines().filter(l => l.event === 'local')
    expect(local).toHaveLength(1)
    expect(local[0]).toMatchObject({ leaves: 2, beforeLeaves: 1, ed: expect.stringMatching(/^ed\d+$/) })
    expect(local[0]).toHaveProperty('visible')

    setLayout(one, { isChangeOrigin: true, isUndoRedoOperation: false })
    const sync = lines().filter(l => l.event === 'sync')
    expect(sync).toHaveLength(1)
    expect(sync[0]).toMatchObject({ leaves: 1, beforeLeaves: 2 })

    setLayout(two, { isChangeOrigin: true, isUndoRedoOperation: true })
    const undo = lines().filter(l => l.event === 'undo')
    expect(undo).toHaveLength(1)
    expect(undo[0]).toMatchObject({ leaves: 2 })

    // The raw console line is one readable string, the shape the preview sender stores.
    expect(String(info.mock.calls.at(-1)![0])).toMatch(/^\[layout-write #5418\] \{"t":\d+/)
  })

  it('logs the node view mounting, with its leaves', async () => {
    await mountHost()
    expect(lines().find(l => l.event === 'nodeview-mount')).toMatchObject({ leaves: 1 })
  })
})
