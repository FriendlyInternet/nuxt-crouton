// @vitest-environment happy-dom
/**
 * #5832 T5–T7 — on pages a saved fold is read as a button wherever a layout is read, and
 * nothing is written until somebody edits.
 *
 * T5: the real PaneBlock.vue (published render) hands the renderer `buttons`, no `collapsed`
 *     / `foldedOpen`, for a saved fold. (The server HTML of that converted tree — a button,
 *     no side tab — is crouton-layout's `LayoutResponsiveRenderer.folds-as-buttons.ssr.test.ts`.)
 * T6: the real PaneBlockView.vue in a TipTap host: the box's `CroutonLayout` gets `buttons`
 *     on mount and the doc is not written; an emitted tree is written as is, and the next
 *     `modelValue` is that same object (so one drag stays one edit, #5575).
 * T7: the real PaneLayoutFullscreen.vue: the author gets `buttons`; « Terminé » without a
 *     change emits no `save`.
 *
 * PaneBlock.vue and PaneLayoutFullscreen.vue are stubbed by the package's vitest config, so
 * — like pane-block-render-bounded.test.ts — this test compiles the real files itself into
 * temporary modules next to them. PaneBlockView.vue is already mounted for real.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from 'vitest'
import { readFileSync, writeFileSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse, compileScript } from 'vue/compiler-sfc'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref, toRaw, type Component } from 'vue'
import { Node } from '@tiptap/core'
import type { Editor } from '@tiptap/core'
import { EditorContent, useEditor } from '@tiptap/vue-3'
import type { LayoutTree } from '../../crouton-core/app/types/layout'
import { sanitizeLayoutTree } from '../../crouton-core/app/utils/layout-tree'

vi.mock('@fyit/crouton-layout/app/composables/useActiveLayoutInserter', () => ({
  useActiveLayoutInserter: () => ({ panelPresent: ref(false) })
}))

/** A saved page layout with a fold: the chart folded below 480 (the old side tab). */
const savedFold = (): LayoutTree => ({
  renderer: 'panes',
  root: {
    type: 'split',
    direction: 'horizontal',
    children: [
      { type: 'leaf', blockId: 'bookings-list', defaultSize: 50 },
      { type: 'leaf', blockId: 'bookings-chart', defaultSize: 50 },
    ],
  },
  breakpoints: [{ minWidth: 0, collapsed: ['bookings-chart'] }, { minWidth: 480, collapsed: [] }],
  foldedOpen: 'page',
})
const CONVERTED = [{ minWidth: 0, buttons: ['bookings-chart'] }, { minWidth: 480, buttons: [] }]

/** Compile a real .vue into a temporary module next to it (relative imports keep working). */
function compileNextTo(rel: string, id: string): { path: string, load: () => Promise<Component> } {
  const file = resolve(__dirname, rel)
  const path = file.replace(/\.vue$/, `.${id}.${process.pid}.ts`)
  return {
    path,
    load: async () => {
      const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: file })
      const { content } = compileScript(descriptor, { id, inlineTemplate: true })
      writeFileSync(path, content)
      return (await import(/* @vite-ignore */ path)).default
    },
  }
}
const paneBlockSrc = compileNextTo('../app/components/Blocks/Render/PaneBlock.vue', 'pane-block-folds')
const fullscreenSrc = compileNextTo('../app/components/Blocks/Views/PaneLayoutFullscreen.vue', 'pane-fullscreen-folds')
let PaneBlock: Component
let PaneLayoutFullscreen: Component
beforeAll(async () => {
  PaneBlock = await paneBlockSrc.load()
  PaneLayoutFullscreen = await fullscreenSrc.load()
})
afterAll(() => {
  rmSync(paneBlockSrc.path, { force: true })
  rmSync(fullscreenSrc.path, { force: true })
})

beforeEach(() => {
  vi.stubGlobal('useT', () => ({ t: (key: string, fallback?: string) => fallback ?? key }))
  vi.stubGlobal('sanitizeLayoutTree', sanitizeLayoutTree)
  vi.stubGlobal('useAppConfig', () => ({ croutonLayoutBlocks: {} }))
  // The pane view loads the team's saved blocks (#6081): none here.
  vi.stubGlobal('useTeamContext', () => ({ getTeamId: () => 'team-1' }))
  vi.stubGlobal('useFetch', () => ({ data: ref([]), refresh: () => {} }))
})
afterEach(() => vi.unstubAllGlobals())

const passThrough = (name: string) => defineComponent({ name, setup: (_p, { slots }) => () => h('div', {}, slots.default?.()) })

describe('PaneBlock.vue reads a saved fold as a button (#5832 T5)', () => {
  it('the renderer gets `buttons` and no `collapsed` / `foldedOpen`', () => {
    let tree: LayoutTree | null = null
    const Renderer = defineComponent({
      name: 'CroutonLayoutResponsiveRenderer',
      props: { tree: { type: Object, default: null } },
      setup(p) {
        tree = p.tree as LayoutTree
        return () => h('div', { 'data-renderer': '' })
      },
    })
    const layout = savedFold()
    const w = mount(PaneBlock, {
      props: { attrs: { layout, height: 480 } },
      global: { components: { CroutonLayoutStoreScope: passThrough('CroutonLayoutStoreScope'), CroutonLayoutResponsiveRenderer: Renderer } },
    })
    expect(w.find('[data-renderer]').exists()).toBe(true)
    expect(tree!.breakpoints).toEqual(CONVERTED)
    expect('foldedOpen' in tree!).toBe(false)
    // The page content itself is not touched.
    expect(layout).toEqual(savedFold())
  })
})

// --- T6: the page editor's box -------------------------------------------------------------
const { PaneBlock: PaneBlockExt } = await import('../app/editor/extensions/pane-block')
const Doc = Node.create({ name: 'doc', topNode: true, content: 'block+' })
const Paragraph = Node.create({ name: 'paragraph', group: 'block', content: 'inline*', parseHTML: () => [{ tag: 'p' }], renderHTML: () => ['p', 0] })
const Text = Node.create({ name: 'text', group: 'inline' })

let editorRef: Editor | undefined
const seen: LayoutTree[] = []
let emitTree: ((t: LayoutTree) => void) | null = null
/** The box's `CroutonLayout`: records each `modelValue`, and can emit like a drag. */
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
const wrappers: VueWrapper[] = []
afterEach(() => {
  wrappers.splice(0).forEach(w => w.unmount())
  editorRef = undefined
  seen.length = 0
  emitTree = null
})
async function mountBox(layout: LayoutTree) {
  const Host = defineComponent({
    setup() {
      const editor = useEditor({ extensions: [Doc, Paragraph, Text, PaneBlockExt], content: { type: 'doc', content: [{ type: 'paneBlock', attrs: { layout } }] } })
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
        USelect: passThrough('USelect'),
        UIcon: passThrough('UIcon'),
        UButton: passThrough('UButton'),
        UTooltip: passThrough('UTooltip'),
        CroutonPagesBlocksViewsPaneLayoutFullscreen: passThrough('CroutonPagesBlocksViewsPaneLayoutFullscreen'),
      },
    },
  })
  wrappers.push(w)
  await flushPromises()
  await nextTick()
  return w
}
const savedLayout = () => (editorRef!.getJSON().content![0]!.attrs as { layout: LayoutTree }).layout

describe('PaneBlockView.vue reads a saved fold as a button and writes nothing until an edit (#5832 T6)', () => {
  it('on mount the box gets `buttons`; the doc keeps its saved fold', async () => {
    await mountBox(savedFold())
    const shown = seen.at(-1)!
    expect(shown.breakpoints).toEqual(CONVERTED)
    expect('foldedOpen' in shown).toBe(false)
    expect(savedLayout()).toEqual(savedFold())
  })

  it('an edit writes `buttons` and no `collapsed`, and the next modelValue is the emitted object', async () => {
    await mountBox(savedFold())
    const shown = seen.at(-1)!
    const edited: LayoutTree = { ...shown, root: { ...shown.root, defaultSize: 40 } as LayoutTree['root'] }
    emitTree!(edited)
    await flushPromises()
    await nextTick()
    const written = savedLayout()
    expect(written.breakpoints).toEqual(CONVERTED)
    expect(JSON.stringify(written)).not.toContain('collapsed')
    // One drag stays one edit: the box gets back its own emit, not a new object (compared
    // through `toRaw`, as `useLayoutWidthEdit` does — the node view's props are reactive).
    expect(toRaw(seen.at(-1))).toBe(edited)
  })
})

// --- T7: the full-screen editor --------------------------------------------------------------
describe('PaneLayoutFullscreen.vue reads a saved fold as a button; « Terminé » writes nothing (#5832 T7)', () => {
  it('the author gets `buttons`, and Done without a change emits no save', async () => {
    let authorTree: LayoutTree | null = null
    const Author = defineComponent({
      name: 'CroutonLayoutBreakpointAuthor',
      props: { modelValue: { type: Object, default: null } },
      setup(p) {
        return () => {
          authorTree = p.modelValue as LayoutTree
          return h('div', { 'data-author': '' })
        }
      },
    })
    const closed = vi.fn()
    const UModal = defineComponent({
      name: 'UModal',
      setup: (_p, { slots }) => () => h('div', { 'data-modal': '' }, slots.content?.({ close: closed })),
    })
    const UButton = defineComponent({
      name: 'UButton',
      emits: ['click'],
      setup: (_p, { slots, emit }) => () => h('button', { onClick: () => emit('click') }, slots.default?.()),
    })
    const w = mount(PaneLayoutFullscreen, {
      props: { layout: savedFold(), open: true },
      global: { components: { UModal, UButton, CroutonLayoutStoreScope: passThrough('CroutonLayoutStoreScope'), CroutonLayoutBreakpointAuthor: Author } },
    })
    await nextTick()
    expect(w.find('[data-author]').exists()).toBe(true)
    expect(authorTree!.breakpoints).toEqual(CONVERTED)
    expect('foldedOpen' in authorTree!).toBe(false)

    await w.findAll('button')[0]!.trigger('click') // « Terminé »
    expect(closed).toHaveBeenCalled()
    expect(w.emitted('save')).toBeUndefined()
  })
})
