// @vitest-environment happy-dom
/**
 * #6081 T5 — the real PaneBlock.vue (page render) applies an injected
 * `PANE_LAYOUT_FOLLOW_KEY` function before the shape gate, so the editor's preview draws
 * the current saved blocks. Without one (a published page, already followed by the server)
 * it draws the stored layout and never loads anything itself.
 *
 * PaneBlock.vue is stubbed by the package's vitest config, so — like pane-block-sources.test.ts —
 * this compiles the real file into a temporary module next to it.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from 'vitest'
import { readFileSync, writeFileSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse, compileScript } from 'vue/compiler-sfc'
import { mount } from '@vue/test-utils'
import { defineComponent, h, provide, type Component } from 'vue'
import type { LayoutNode, LayoutTree } from '../../crouton-core/app/types/layout'
import { sanitizeLayoutTree } from '../../crouton-core/app/utils/layout-tree'
import { savedBlockCopy, type SavedLayoutBlock } from '../../crouton-layout/app/utils/layout-groups'
import { followPaneLayout } from '../app/utils/pane-layout-edit'
import { PANE_LAYOUT_FOLLOW_KEY } from '../app/utils/pane-layout-follow-key'

const file = resolve(__dirname, '../app/components/Blocks/Render/PaneBlock.vue')
const compiled = resolve(__dirname, `../app/components/Blocks/Render/.PaneBlock.follow.${process.pid}.ts`)
let PaneBlock: Component
beforeAll(async () => {
  const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: file })
  const { content } = compileScript(descriptor, { id: 'pane-block-follow', inlineTemplate: true })
  writeFileSync(compiled, content)
  PaneBlock = (await import(/* @vite-ignore */ compiled)).default
})
afterAll(() => rmSync(compiled, { force: true }))

const leaf = (blockId: string): LayoutNode => ({ type: 'leaf', blockId })
const row = (root: LayoutNode): SavedLayoutBlock =>
  ({ id: 'saved-block-a', name: 'Bloc', icon: 'i-lucide-layout-template', tree: { renderer: 'panes', root } })
const OLD = row(leaf('old'))
const NEW = row({ type: 'split', direction: 'horizontal', children: [leaf('new-a'), leaf('new-b')] })
const page = (): LayoutTree => ({
  renderer: 'panes',
  root: { type: 'split', direction: 'vertical', children: [leaf('top'), savedBlockCopy(OLD).copy] },
})
const ids = (n: LayoutNode): string[] =>
  n.type === 'leaf' ? [n.blockId] : n.type === 'split' ? n.children.flatMap(ids) : ids(n.layout.root)

const fetchSpy = vi.fn()
beforeEach(() => {
  fetchSpy.mockReset()
  vi.stubGlobal('sanitizeLayoutTree', sanitizeLayoutTree)
  vi.stubGlobal('useAppConfig', () => ({ croutonLayoutBlocks: {} }))
  vi.stubGlobal('useFetch', fetchSpy)
})
afterEach(() => vi.unstubAllGlobals())

function draw(follow?: (l: unknown) => unknown): LayoutTree | null {
  let tree: LayoutTree | null = null
  const Renderer = defineComponent({
    name: 'CroutonLayoutResponsiveRenderer',
    props: { tree: { type: Object, default: null } },
    setup(p) {
      tree = p.tree as LayoutTree
      return () => h('div')
    },
  })
  const Pass = defineComponent({ setup: (_p, { slots }) => () => h('div', {}, slots.default?.()) })
  const Host = defineComponent({
    setup() {
      if (follow) provide(PANE_LAYOUT_FOLLOW_KEY, follow)
      return () => h(PaneBlock, { attrs: { layout: page(), height: 480 } })
    },
  })
  mount(Host, { global: { components: { CroutonLayoutStoreScope: Pass, CroutonLayoutResponsiveRenderer: Renderer } } })
  return tree
}

describe('T5 — PaneBlock draws the followed tree only when a follow function is provided', () => {
  // covers: T5
  it('with a provided follow function, the renderer gets the current saved block', () => {
    const tree = draw(l => followPaneLayout(l, [NEW], {}))
    expect(ids(tree!.root)).toEqual(['top', 'new-a', 'new-b'])
  })

  // covers: T5
  it('without one, it draws the stored layout and loads nothing', () => {
    const tree = draw()
    expect(ids(tree!.root)).toEqual(['top', 'old'])
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
