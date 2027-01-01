// @vitest-environment happy-dom
/**
 * #6081 T3–T4 — the real PaneBlockView.vue in a TipTap host shows each saved block on the
 * page at its current version (the team's rows from `useSavedLayoutBlocks`, stubbed through
 * the `useFetch` auto-import), and never writes that to the document.
 *
 * T3: the box's `CroutonLayout` `modelValue` and the full-screen editor's `layout` get the
 *     followed tree — at mount, when the rows arrive later, and when a row changes — and the
 *     document is never changed (no `updateAttributes`).
 * T4: after the box emits a tree (written to the node), the next `modelValue` is that same
 *     object (`toRaw`), so one drag stays one edit.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref, toRaw } from 'vue'
import type { Ref } from 'vue'
import { Node } from '@tiptap/core'
import type { Editor } from '@tiptap/core'
import { EditorContent, useEditor } from '@tiptap/vue-3'
import type { LayoutNested, LayoutNode, LayoutTree } from '../../crouton-core/app/types/layout'
import { savedBlockCopy, type SavedLayoutBlock } from '../../crouton-layout/app/utils/layout-groups'

vi.mock('@fyit/crouton-layout/app/composables/useActiveLayoutInserter', () => ({
  useActiveLayoutInserter: () => ({ panelPresent: ref(false) })
}))

const leaf = (blockId: string): LayoutNode => ({ type: 'leaf', blockId })
const split = (children: LayoutNode[], sizes?: number[]): LayoutNode => ({
  type: 'split',
  direction: 'horizontal',
  children: sizes ? children.map((c, i) => ({ ...c, defaultSize: sizes[i] })) : children,
})
const row = (root: LayoutNode, name: string): SavedLayoutBlock =>
  ({ id: 'saved-block-a', name, icon: 'i-lucide-layout-template', tree: { renderer: 'panes', root } })

const OLD = row(split([leaf('old-a'), leaf('old-b')]), 'Bloc')
const NEW = row(split([leaf('new-a'), leaf('new-b'), leaf('new-c')]), 'Bloc')
const NEWER = row(leaf('newer'), 'Bloc')
const page = (): LayoutTree => ({
  renderer: 'panes',
  root: { type: 'split', direction: 'vertical', children: [{ ...leaf('top-list'), defaultSize: 30 }, { ...savedBlockCopy(OLD).copy, defaultSize: 70 }] },
})

/** The blockIds drawn inside the saved block of a box tree. */
function savedIds(t: LayoutTree | null | undefined): string[] {
  const nested = (t!.root as { children: LayoutNode[] }).children[1] as LayoutNested
  const ids = (n: LayoutNode): string[] => n.type === 'leaf' ? [n.blockId] : n.type === 'split' ? n.children.flatMap(ids) : []
  return ids(nested.layout.root)
}

let rows: Ref<SavedLayoutBlock[]>
beforeEach(() => {
  rows = ref([])
  vi.stubGlobal('useT', () => ({ t: (key: string, fallback?: string) => fallback ?? key }))
  vi.stubGlobal('useAppConfig', () => ({ croutonLayoutBlocks: {} }))
  vi.stubGlobal('useTeamContext', () => ({ getTeamId: () => 'team-1' }))
  vi.stubGlobal('useFetch', () => ({ data: rows, refresh: () => {} }))
})

const { PaneBlock: PaneBlockExt } = await import('../app/editor/extensions/pane-block')
const Doc = Node.create({ name: 'doc', topNode: true, content: 'block+' })
const Paragraph = Node.create({ name: 'paragraph', group: 'block', content: 'inline*', parseHTML: () => [{ tag: 'p' }], renderHTML: () => ['p', 0] })
const Text = Node.create({ name: 'text', group: 'inline' })

const pass = (name: string) => defineComponent({ name, setup: (_p, { slots }) => () => h('div', {}, slots.default?.()) })
let editorRef: Editor | undefined
let docChanges = 0
const seen: LayoutTree[] = []
let fullscreen: LayoutTree | null = null
let emitTree: ((t: LayoutTree) => void) | null = null
const LayoutStub = defineComponent({
  name: 'CroutonLayout',
  props: { modelValue: { type: Object, default: null } },
  emits: ['update:modelValue'],
  setup(p, { emit }) {
    emitTree = t => emit('update:modelValue', t)
    return () => {
      seen.push(p.modelValue as LayoutTree)
      return h('div', { 'data-layout': '' })
    }
  },
})
const FullscreenStub = defineComponent({
  name: 'CroutonPagesBlocksViewsPaneLayoutFullscreen',
  props: { layout: { type: Object, default: null }, open: Boolean },
  setup(p) {
    return () => {
      fullscreen = p.layout as LayoutTree
      return h('div')
    }
  },
})
const wrappers: VueWrapper[] = []
afterEach(() => {
  wrappers.splice(0).forEach(w => w.unmount())
  editorRef = undefined
  docChanges = 0
  seen.length = 0
  fullscreen = null
  emitTree = null
  vi.unstubAllGlobals()
})

async function settle() {
  await flushPromises()
  await nextTick()
}
async function mountBox(layout: LayoutTree) {
  const Host = defineComponent({
    setup() {
      const editor = useEditor({
        extensions: [Doc, Paragraph, Text, PaneBlockExt],
        content: { type: 'doc', content: [{ type: 'paneBlock', attrs: { layout } }] },
        onTransaction: ({ transaction }) => { if (transaction.docChanged) docChanges++ },
      })
      return () => {
        editorRef = editor.value
        return editor.value ? h(EditorContent, { editor: editor.value }) : null
      }
    },
  })
  const w = mount(Host, {
    attachTo: document.body,
    global: {
      components: {
        CroutonLayout: LayoutStub,
        USelect: pass('USelect'),
        UIcon: pass('UIcon'),
        UButton: pass('UButton'),
        UTooltip: pass('UTooltip'),
        CroutonPagesBlocksViewsPaneLayoutFullscreen: FullscreenStub,
      },
    },
  })
  wrappers.push(w)
  await settle()
  return w
}
const savedLayout = () => (editorRef!.getJSON().content![0]!.attrs as { layout: LayoutTree }).layout

describe('T3 — the editor block shows the current saved block and writes nothing', () => {
  // covers: T3
  it('at mount: box and full-screen get the changed row; the doc keeps its copy', async () => {
    rows.value = [NEW]
    await mountBox(page())
    expect(savedIds(seen.at(-1))).toEqual(['new-a', 'new-b', 'new-c'])
    expect(savedIds(fullscreen)).toEqual(['new-a', 'new-b', 'new-c'])
    expect(docChanges).toBe(0)
    expect(savedIds(savedLayout())).toEqual(['old-a', 'old-b'])
  })

  // covers: T3
  it('when the rows arrive later, and when a row changes, it follows without writing', async () => {
    await mountBox(page())
    expect(savedIds(seen.at(-1))).toEqual(['old-a', 'old-b'])
    rows.value = [NEW]
    await settle()
    expect(savedIds(seen.at(-1))).toEqual(['new-a', 'new-b', 'new-c'])
    expect(savedIds(fullscreen)).toEqual(['new-a', 'new-b', 'new-c'])
    rows.value = [NEWER]
    await settle()
    expect(savedIds(seen.at(-1))).toEqual(['newer'])
    expect(savedIds(fullscreen)).toEqual(['newer'])
    expect(docChanges).toBe(0)
    expect(savedIds(savedLayout())).toEqual(['old-a', 'old-b'])
  })
})

describe('T4 — a drag stays one edit', () => {
  // covers: T4
  it('the next modelValue is the very tree the box emitted', async () => {
    rows.value = [NEW]
    await mountBox(page())
    const shown = seen.at(-1)!
    const root = shown.root as { children: LayoutNode[] }
    const edited: LayoutTree = { ...shown, root: { ...root, children: [{ ...root.children[0]!, defaultSize: 40 }, { ...root.children[1]!, defaultSize: 60 }] } as LayoutNode }
    emitTree!(edited)
    await settle()
    expect(docChanges).toBe(1)
    expect(savedIds(savedLayout())).toEqual(['new-a', 'new-b', 'new-c'])
    expect(toRaw(seen.at(-1))).toBe(edited)
  })
})
