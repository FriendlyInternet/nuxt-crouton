/**
 * A PUBLISHED layout (`interactive=false`, no `width`) is drawn once, by the server,
 * for every size at once (#4866, part 2 of #4772): sizes / stacking / rows as inline
 * `--g/--s/--r-<t>` vars switched by the id-scoped classes of the host's one band `<style>`
 * (#5576), block buttons hidden per tier. Nothing is measured first. A saved fold is drawn
 * as a button there (#6004), so the published path never draws a side tab or the
 * « Every pane is tucked » message — these trees are written with `buttons`.
 *
 * Read the server HTML with `shownAt(el, t)`: an element is shown at tier `t` when
 * neither it nor any ancestor carries `t`'s hide class (`h-<id>-<t>`).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createSSRApp, defineComponent, h, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import type { LayoutLeaf, LayoutNode, LayoutSplit, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import LayoutRenderer from '../LayoutRenderer.vue'
import LayoutResponsiveRenderer from '../LayoutResponsiveRenderer.vue'
import { ALL_TIERS, isLeafButton, partitionCollapsed, prepareTiers, resolveLayoutAtWidth, type LayoutTier } from '../../utils/layout-responsive'
import { pageRowTracks } from '../../utils/layout-viability'

const registry: CroutonLayoutBlockRegistry = {
  a: { id: 'a', name: 'A', description: '', icon: '', component: 'TestA', minWidth: 300, minHeight: 100 },
  b: { id: 'b', name: 'B', description: '', icon: '', component: 'TestB', minWidth: 200, minHeight: 120 },
  c: { id: 'c', name: 'C', description: '', icon: '', component: 'TestC', minWidth: 250, minHeight: 80 },
  d: { id: 'd', name: 'D', description: '', icon: '', component: 'TestD', minWidth: 100 },
}

beforeEach(() => {
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(registry),
    resolveComponentName: (id: string) => registry[id]?.component ?? null,
    sanitizeConfig: (_id: string, c?: Record<string, unknown>) => c ?? {},
  }))
  // The renderer reads the panel stack and texts (#5015); this suite never opens a panel.
  vi.stubGlobal('useCrouton', () => ({ croutonStates: ref([]), openBlockPanel: () => null, close: () => {}, removeState: () => {} }))
  vi.stubGlobal('useT', () => ({ t: (k: string, p?: Record<string, unknown>) => (p?.name ? `${k}:${p.name}` : k) }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const block = (tag: string) => defineComponent({
  props: { v: { type: String, default: '' } },
  setup: p => () => h('div', { 'data-tag': tag, 'data-v': p.v }, tag),
})

function app(tree: LayoutTree) {
  const a = createSSRApp(defineComponent({ render: () => h(LayoutResponsiveRenderer, { tree, interactive: false }) }))
  a.component('CroutonLayoutRenderer', LayoutRenderer)
  a.component('CroutonLayoutCollapseHandle', defineComponent({ render: () => null }))
  a.component('UIcon', defineComponent({ render: () => null }))
  // The label inside, like the real UButton (a block button is labelled with the block name).
  a.component('UButton', defineComponent({ props: { label: { type: String, default: '' } }, setup: p => () => h('button', { class: 'u-button' }, p.label) }))
  for (const t of ['a', 'b', 'c', 'd']) a.component(`Test${t.toUpperCase()}`, block(t))
  return a
}

/** The host's container name, read from its inline `container: <id> / inline-size`. */
function containerId(el: Element): string {
  const m = (el.firstElementChild?.getAttribute('style') ?? '').match(/container:\s*([A-Za-z0-9-]+)\s*\/\s*inline-size/)
  return m ? m[1]! : ''
}

// The container id of the last server render (every class name carries it).
let hostId = ''

async function ssr(tree: LayoutTree): Promise<{ html: string, el: HTMLElement }> {
  const html = await renderToString(app(tree))
  const el = document.createElement('div')
  el.innerHTML = html
  hostId = containerId(el)
  return { html, el }
}

/** Shown at tier `t`: neither it nor an ancestor carries `t`'s hide class. */
function shownAt(el: Element, t: LayoutTier): boolean {
  for (let e: Element | null = el; e; e = e.parentElement) {
    if (e.classList.contains(`h-${hostId}-${t}`)) return false
  }
  return true
}
/** An inline custom property from the raw `style` attribute. */
function cssVar(el: Element, name: string): string | null {
  const m = (el.getAttribute('style') ?? '').match(new RegExp(`(?:^|;)\\s*${name}:\\s*([^;]+)`))
  return m ? m[1]!.trim() : null
}
const leaf = (blockId: string, extra: Partial<LayoutLeaf> = {}): LayoutLeaf => ({ type: 'leaf', blockId, config: { v: 'main' }, ...extra })
const tabs = (el: Element) => Array.from(el.querySelectorAll('button')).filter(b => (b.getAttribute('title') ?? '').startsWith('layout.editor.expandBlock:'))
/** Block buttons (`[data-crouton-button]`), by the block id behind their label (the registry name). */
const blockButtons = (el: Element) => Array.from(el.querySelectorAll('[data-crouton-button]'))
const buttonBlock = (b: Element) => Object.values(registry).find(r => r.name === b.textContent?.trim())?.id ?? '?'
const message = (el: Element) => Array.from(el.querySelectorAll('div')).find(d => d.children.length === 0 && (d.textContent ?? '').includes('Every pane is tucked')) ?? null

// --- expected (the editor's view) --------------------------------------------

function leafIds(n: LayoutNode): string[] {
  if (n.type === 'leaf') return [n.blockId]
  if (n.type === 'nested') return leafIds(n.layout.root)
  return n.children.flatMap(leafIds)
}
function splitsOf(n: LayoutNode | null): LayoutSplit[] {
  if (!n || n.type === 'leaf') return []
  if (n.type === 'nested') return splitsOf(n.layout.root)
  return [n, ...n.children.flatMap(splitsOf)]
}
function expectedAt(tree: LayoutTree, t: LayoutTier) {
  const r = resolveLayoutAtWidth(prepareTiers(tree), t)
  const c = new Set(r.collapsed)
  const b = new Set(r.buttons)
  const buttonIds = leafNodes(r.root).filter(l => isLeafButton(l, b, c)).map(l => l.blockId)
  return { ...partitionCollapsed(r.root, r.collapsed), buttonIds }
}

// --- actual (the server HTML at tier t) ---------------------------------------

const shownPanes = (el: Element, t: LayoutTier) => Array.from(el.querySelectorAll('[data-tag]')).filter(e => shownAt(e, t))
const leafSet = (e: Element, t: LayoutTier) => Array.from(e.querySelectorAll('[data-tag]')).filter(x => shownAt(x, t)).map(x => x.getAttribute('data-tag')!).sort().join(',')
const isVertical = (g: Element) => /display:\s*grid/.test(g.getAttribute('style') ?? '')
const shownChildren = (g: Element, t: LayoutTier) => Array.from(g.children).filter(c => c.hasAttribute('data-crouton-pane') && shownAt(c, t))
const trackCount = (tracks: string) => (tracks.match(/minmax\([^)]*\)|\bauto\b/g) ?? []).length

/** The blocks drawn as buttons at the tier being checked (no `data-tag` pane of their own). */
let away: string[] = []
const sortedIds = (n: LayoutNode) => leafIds(n).filter(id => !away.includes(id)).sort().join(',')

/** Shown panes = the expected visible leaves, each with the expected leaf's config. */
function checkPanes(el: Element, t: LayoutTier, expLeaves: LayoutLeaf[]) {
  const panes = shownPanes(el, t)
  expect(panes.map(p => p.getAttribute('data-tag')).sort(), `panes @${t}`).toEqual(expLeaves.map(l => l.blockId).sort())
  for (const l of expLeaves) {
    const p = panes.find(x => x.getAttribute('data-tag') === l.blockId)!
    expect(p.getAttribute('data-v'), `config of ${l.blockId} @${t}`).toBe(String(l.config?.v ?? ''))
  }
}

/** The HTML split showing the same leaf set (and direction) as expected split `s`. */
function matchGrid(grids: Element[], s: LayoutSplit, t: LayoutTier): Element {
  const want = sortedIds(s)
  const matches = grids.filter(g => leafSet(g, t) === want && isVertical(g) === (s.direction === 'vertical'))
  expect(matches.length, `split {${want}} @${t}`).toBeGreaterThan(0)
  return matches[matches.length - 1]!
}

/** Horizontal: each shown child's `--g-<t>` = the expected child's size (matched by leaves). */
function checkGrow(g: Element, s: LayoutSplit, t: LayoutTier) {
  for (const child of shownChildren(g, t)) {
    const expChild = s.children.find(c => sortedIds(c) === leafSet(child, t))
    expect(expChild, `child {${leafSet(child, t)}} @${t}`).toBeTruthy()
    expect(cssVar(child, `--g-${t}`), `--g-${t} of {${leafSet(child, t)}}`).toBe(String(expChild!.defaultSize ?? 100 / s.children.length))
  }
}

/** Every expected split's sizes / rows, and one row track per shown child everywhere. */
function checkSplits(el: Element, t: LayoutTier, visible: LayoutNode | null) {
  const grids = Array.from(el.querySelectorAll('.croutonviewgrid')).filter(g => shownAt(g, t))
  // A split whose every leaf is a button is drawn as buttons only (no grid to match).
  splitsOf(visible).filter(s => sortedIds(s) !== '').forEach(s => checkSplit(matchGrid(grids, s, t), s, t))
  grids.filter(isVertical).forEach(g => checkTracks(g, t))
}

/** One expected split: horizontal → per-child `--g-<t>`; vertical → `--r-<t>` = its row tracks. */
function checkSplit(g: Element, s: LayoutSplit, t: LayoutTier) {
  if (s.direction === 'horizontal') return checkGrow(g, s, t)
  expect(cssVar(g, `--r-${t}`), `--r-${t} of {${sortedIds(s)}}`).toBe(pageRowTracks(s.children, registry))
}

/** A grid child that takes a row: a pane, or a block button drawn in its place (#5687). */
const isTrackChild = (c: Element) => c.hasAttribute('data-crouton-pane') || c.hasAttribute('data-crouton-button') || c.hasAttribute('data-crouton-button-group')
/** A vertical grid has exactly one row track per shown child (pane or button). */
function checkTracks(g: Element, t: LayoutTier) {
  expect(trackCount(cssVar(g, `--r-${t}`) ?? ''), `tracks @${t}`).toBe(Array.from(g.children).filter(c => isTrackChild(c) && shownAt(c, t)).length)
}

/** T10's check at one tier: panes, configs, buttons (no tabs), horizontal sizes and vertical row tracks. */
function checkTier(tree: LayoutTree, el: Element, t: LayoutTier) {
  const exp = expectedAt(tree, t)
  away = exp.buttonIds
  checkPanes(el, t, exp.visible ? leafNodes(exp.visible).filter(l => !exp.buttonIds.includes(l.blockId)) : [])
  expect(tabs(el).filter(b => shownAt(b, t)), `tabs @${t}`).toHaveLength(0)
  expect(blockButtons(el).filter(b => shownAt(b, t)).map(buttonBlock).sort(), `buttons @${t}`).toEqual([...exp.buttonIds].sort())
  checkSplits(el, t, exp.visible)
}
function leafNodes(n: LayoutNode): LayoutLeaf[] {
  if (n.type === 'leaf') return [n]
  if (n.type === 'nested') return leafNodes(n.layout.root)
  return n.children.flatMap(leafNodes)
}

// --- trees --------------------------------------------------------------------

const T2_TREE: LayoutTree = {
  renderer: 'panes',
  root: { type: 'split', direction: 'horizontal', children: [leaf('a', { defaultSize: 60 }), leaf('b', { defaultSize: 40 })] },
  breakpoints: [{
    minWidth: 960,
    root: { type: 'split', direction: 'horizontal', children: [leaf('a', { defaultSize: 30 }), leaf('b', { defaultSize: 70 })] },
  }],
}

/** `a` a button at 0, `b` a button at 720 (#6004: the published path draws saved folds this way). */
const BUTTONS_TREE: LayoutTree = {
  renderer: 'panes',
  root: { type: 'split', direction: 'horizontal', children: [leaf('a'), leaf('b'), leaf('c')] },
  breakpoints: [
    { minWidth: 0, buttons: ['a'] },
    { minWidth: 480, buttons: [] },
    { minWidth: 720, buttons: ['b'] },
    { minWidth: 960, buttons: [] },
  ],
}

const nestedMain = (): LayoutSplit => ({
  type: 'split',
  direction: 'horizontal',
  children: [
    leaf('a', { defaultSize: 40 }),
    { type: 'split', direction: 'vertical', defaultSize: 60, children: [leaf('b'), leaf('c')] },
  ],
})
const T10_TREE: LayoutTree = {
  renderer: 'panes',
  root: nestedMain(),
  breakpoints: [
    { minWidth: 0, buttons: ['a'] },
    // a different shape (an extra leaf) → ignored for sizes
    {
      minWidth: 480,
      buttons: [],
      root: { type: 'split', direction: 'horizontal', children: [leaf('a', { defaultSize: 10 }), leaf('d', { defaultSize: 10 }), { type: 'split', direction: 'vertical', defaultSize: 80, children: [leaf('b'), leaf('c')] }] },
    },
    { minWidth: 720, buttons: ['b'] },
    // same shape, new horizontal sizes, an OLDER config on c
    {
      minWidth: 960,
      buttons: [],
      root: {
        type: 'split',
        direction: 'horizontal',
        children: [
          leaf('a', { defaultSize: 25 }),
          { type: 'split', direction: 'vertical', defaultSize: 75, children: [leaf('b'), leaf('c', { config: { v: 'old' } })] },
        ],
      },
    },
  ],
}
const SINGLE_TREE: LayoutTree = {
  renderer: 'panes',
  root: leaf('a'),
  breakpoints: [{ minWidth: 0, buttons: ['a'] }, { minWidth: 480, buttons: [] }],
}
const BOTH_TREE: LayoutTree = {
  renderer: 'panes',
  root: { type: 'split', direction: 'horizontal', children: [leaf('a'), leaf('b')] },
  breakpoints: [{ minWidth: 720, buttons: ['a', 'b'] }, { minWidth: 960, buttons: [] }],
}

describe('published layout is drawn by the server at every size (#4866)', () => {
  it('(T5) draws each block once, sizes as per-tier vars + container classes, no measuring', async () => {
    const { html, el } = await ssr(T2_TREE)
    expect(html.match(/data-tag="a"/g)).toHaveLength(1)
    expect(html.match(/data-tag="b"/g)).toHaveLength(1)
    const pane = el.querySelector('[data-tag="a"]')!.closest('[data-crouton-pane]')!
    expect(cssVar(pane, '--g-0')).toBe('60')
    expect(cssVar(pane, '--g-960')).toBe('30')
    expect(hostId).toMatch(/^cl[A-Za-z0-9-]+$/)
    expect((pane.getAttribute('class') ?? '').split(/\s+/)).toContain(`g-${hostId}`)
    expect(el.firstElementChild!.getAttribute('style')).toMatch(new RegExp(`container:\\s*${hostId}\\s*/\\s*inline-size`))
    expect(html).not.toContain('@container/layout')
    // No inline grow: it comes from the one band `<style>` (#5576).
    for (const s of Array.from(el.querySelectorAll('[style]'))) expect(s.getAttribute('style')).not.toMatch(/flex-grow:/)
    expect(html.match(/<style/g)).toHaveLength(1)
  })

  it('(T8) hydrates without a mismatch', async () => {
    const { html } = await ssr(BUTTONS_TREE)
    const el = document.createElement('div')
    el.innerHTML = html
    document.body.appendChild(el)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const client = app(BUTTONS_TREE)
    const warnings: string[] = []
    client.config.warnHandler = msg => { warnings.push(msg) }
    client.mount(el)
    const all = [...warnings, ...warn.mock.calls.flat(), ...error.mock.calls.flat()].map(String)
    expect(all.filter(m => /hydrat|mismatch/i.test(m))).toEqual([])
    client.unmount(); el.remove()
  })

  describe('(T10) matches the editor at every size', () => {
    it('nested split with buttons, a same-shape 960 root (older config) and a different-shape 480 root', async () => {
      const { el } = await ssr(T10_TREE)
      for (const t of ALL_TIERS) checkTier(T10_TREE, el, t)
      expect(message(el)).toBeNull()
    })

    it('single leaf a button at 0: the button at 0, the pane elsewhere, no message', async () => {
      const { el } = await ssr(SINGLE_TREE)
      for (const t of ALL_TIERS) checkTier(SINGLE_TREE, el, t)
      expect(message(el)).toBeNull()
      expect(tabs(el)).toHaveLength(0)
      const pane = el.querySelector('[data-tag="a"]')!
      for (const t of ALL_TIERS) {
        expect(blockButtons(el).filter(b => shownAt(b, t)), `button @${t}`).toHaveLength(t === 0 ? 1 : 0)
        expect(shownAt(pane, t), `pane @${t}`).toBe(t !== 0)
      }
    })

    it('[a, b] both buttons at 720: the content wrapper hides there, both buttons show, no message', async () => {
      const { el } = await ssr(BOTH_TREE)
      for (const t of ALL_TIERS) checkTier(BOTH_TREE, el, t)
      expect(message(el)).toBeNull()
      expect(tabs(el)).toHaveLength(0)
      const wrapper = el.querySelector('.croutonviewgrid')!.closest('.h-full.w-full')!
      expect(wrapper.querySelector('.croutonviewgrid')).not.toBeNull()
      for (const t of ALL_TIERS) {
        expect(shownAt(wrapper, t), `content @${t}`).toBe(t !== 720)
        expect(blockButtons(el).filter(b => shownAt(b, t)).map(buttonBlock).sort(), `buttons @${t}`).toEqual(t === 720 ? ['a', 'b'] : [])
      }
    })
  })
})
