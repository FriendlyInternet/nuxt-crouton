// @vitest-environment happy-dom
/**
 * #5286 — a layout box's height is px (160–2000, default 480) or `'screen'`
 * (`max(320px, 90svh)`). H1 tests the shared helper; H2/H4 mount the real compiled
 * PaneBlock.vue (the published box), with the same compileScript pattern as
 * pane-block-render-bounded.test.ts. happy-dom drops `svh` styles, so the screen case
 * is read from the box's `data-pane-height` attribute.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from 'vitest'
import { readFileSync, writeFileSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse, compileScript } from 'vue/compiler-sfc'
import { mount } from '@vue/test-utils'
import { defineComponent, h, type Component } from 'vue'
import { paneBlockHeightStyle, paneBlockPx, PANE_HEIGHT_SCREEN } from '../app/utils/pane-block-height'

describe('H1 paneBlockHeightStyle (#5286)', () => {
  // covers: T1
  it.each([
    [480, '480px'],
    [600, '600px'],
    ['600', '600px'],
    [100, '480px'],
    [2500, '480px'],
    ['screen', 'max(320px, 90svh)'],
    [undefined, '480px'],
    ['foo', '480px'],
    [null, '480px'],
    ['', '480px'],
    [true, '480px']
  ])('%j → %s', (input, expected) => {
    expect(paneBlockHeightStyle(input)).toBe(expected)
  })

  // covers: T1
  it('content (Grow with content) → no fixed height', () => {
    expect(paneBlockHeightStyle('content')).toBeUndefined()
    expect(paneBlockPx('content')).toBeNull()
  })

  // covers: T1
  it('paneBlockPx gives null for screen and invalid values', () => {
    expect(paneBlockPx('screen')).toBeNull()
    expect(paneBlockPx(null)).toBeNull()
    expect(paneBlockPx(160)).toBe(160)
    expect(paneBlockPx(2000)).toBe(2000)
  })
})

const file = resolve(__dirname, '../app/components/Blocks/Render/PaneBlock.vue')
const compiled = resolve(__dirname, `../app/components/Blocks/Render/.PaneBlock.height.${process.pid}.ts`)
let PaneBlock: Component

beforeAll(async () => {
  const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: file })
  const { content } = compileScript(descriptor, { id: 'pane-block-height', inlineTemplate: true })
  writeFileSync(compiled, content)
  PaneBlock = (await import(/* @vite-ignore */ compiled)).default
})
afterAll(() => rmSync(compiled, { force: true }))

const Renderer = defineComponent({
  name: 'CroutonLayoutResponsiveRenderer',
  props: { tree: { type: Object, default: null }, interactive: Boolean, bounded: Boolean },
  setup: props => () => h('div', { 'data-renderer': '', 'data-bounded': String(props.bounded) })
})
const StoreScope = defineComponent({
  name: 'CroutonLayoutStoreScope',
  props: { stores: { type: Array, default: () => [] } },
  setup: (_p, { slots }) => () => h('div', {}, slots.default?.())
})

beforeEach(() => {
  vi.stubGlobal('sanitizeLayoutTree', (t: unknown) => t)
  vi.stubGlobal('useAppConfig', () => ({ croutonLayoutBlocks: {} }))
})
afterEach(() => vi.unstubAllGlobals())

const layout = { renderer: 'panes', root: { type: 'leaf', blockId: 'cal' } }
function box(height?: unknown) {
  const w = mount(PaneBlock, {
    props: { attrs: height === undefined ? { layout } : { layout, height } },
    global: { components: { CroutonLayoutStoreScope: StoreScope, CroutonLayoutResponsiveRenderer: Renderer } }
  })
  return w.find('.pane-block')
}

describe('H2/H4 the published layout box height (#5286)', () => {
  // covers: T1
  it('screen → the box follows the screen height', () => {
    expect(box('screen').attributes('data-pane-height')).toBe(PANE_HEIGHT_SCREEN)
  })

  // covers: T1
  it('no height and 480 → 480px (pages saved before stay the same)', () => {
    expect(box().attributes('style')).toContain('height: 480px')
    expect(box(480).attributes('style')).toContain('height: 480px')
    expect(box(480).attributes('data-pane-height')).toBe('480px')
  })

  // covers: T1
  it('a saved custom px height keeps its value', () => {
    expect(box(600).attributes('style')).toContain('height: 600px')
  })

  // covers: T1
  it('content → no fixed height, no overflow-hidden, renderer not bounded', () => {
    const el = box('content')
    expect(el.attributes('style') ?? '').not.toContain('height')
    expect(el.classes()).not.toContain('overflow-hidden')
    expect(el.attributes('data-pane-height')).toBe('content')
    expect(el.find('[data-renderer]').attributes('data-bounded')).toBe('false')
  })

  // covers: T1
  it('standard and screen stay bounded with overflow-hidden', () => {
    for (const h of [480, 'screen']) {
      const el = box(h)
      expect(el.classes()).toContain('overflow-hidden')
      expect(el.find('[data-renderer]').attributes('data-bounded')).toBe('true')
    }
  })
})
