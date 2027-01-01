/**
 * #5014 — rule: every text the layout block shows (toolbar, palette, panes, drop
 * areas, screen-reader labels) comes from the locale files, in all three languages.
 *
 * Mounts the real `Layout.vue` in edit mode with a `useT` stub that reads the real
 * locale file (same `stubT` as LayoutBreakpointAuthor.test.ts). T1/T2 stub the pane
 * (as Layout.tree-extras.test.ts does); T5 mounts the real `LayoutEditorPane.vue`.
 * Nuxt UI stubs render their default slot, so the button/badge texts reach the HTML.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, inject, nextTick, ref } from 'vue'
import type { LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry, CroutonLayoutBlockDefinition } from '@fyit/crouton-core/app/types/layout-block'
import Layout from '../Layout.vue'
import LayoutWidthSlider from '../LayoutWidthSlider.vue'
import { editAtWidth } from '../../utils/layout-sizes'
import { applySizes } from '../../utils/layout-edit'
import LayoutEditorPane from '../LayoutEditorPane.vue'
import LayoutEditorDropZones from '../LayoutEditorDropZones.vue' // the pane's drop zones (#5338)
import LayoutSettingsSheet from '../LayoutSettingsSheet.vue'
import { LAYOUT_EDIT_KEY, type LayoutEditApi } from '../../composables/useCroutonLayoutEdit'
import en from '../../../i18n/locales/en.json'
import nl from '../../../i18n/locales/nl.json'
import fr from '../../../i18n/locales/fr.json'

// The settings sheet (#5546) on a laptop screen: the right slideover.
vi.mock('@vueuse/core', async (orig) => {
  const actual = await orig<typeof import('@vueuse/core')>()
  return { ...actual, useMediaQuery: () => ref(true) }
})
/** UDrawer / USlideover stand-in: inline while open — its title, its ✕ (the `close` label) and the body. */
const sheetStub = (kind: string) => defineComponent({
  props: { open: Boolean, title: { type: String, default: '' }, close: { type: [Boolean, Object], default: undefined } },
  emits: ['update:open'],
  setup: (p, { slots, emit }) => () => (p.open
    ? h('div', { 'data-stub': kind }, [
        h('span', { 'data-testid': 'sheet-title' }, p.title),
        h('button', { 'aria-label': (p.close as Record<string, string> | undefined)?.['aria-label'], 'onClick': () => emit('update:open', false) }),
        slots.body?.(),
      ])
    : null),
})
const sheetComponents = { CroutonLayoutSettingsSheet: LayoutSettingsSheet, UDrawer: sheetStub('drawer'), USlideover: sheetStub('slideover') }

type Messages = Record<string, unknown>
const lookup = (messages: Messages, key: string): string | undefined => {
  const v = key.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Messages)[k] : undefined), messages)
  return typeof v === 'string' ? v : undefined
}
/** Stub the auto-imported `useT` with a real locale file, filling in `{params}`. */
function stubT(messages: Messages) {
  vi.stubGlobal('useT', () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      lookup(messages, key)?.replace(/\{(\w+)\}/g, (_, k: string) => String(params?.[k] ?? '')) ?? `[${key}]`,
  }))
}
/** Every leaf key path under an object, e.g. `sizes.narrow`. */
const leafKeys = (o: Messages, prefix = ''): string[] =>
  Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? leafKeys(v as Messages, `${prefix}${k}.`) : [`${prefix}${k}`]))

const blocks: CroutonLayoutBlockRegistry = {
  a: { id: 'a', name: 'A', description: '', icon: '', component: 'TestBlock' },
}

function stubBlocks(opts: { list?: CroutonLayoutBlockDefinition[] } = {}) {
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(blocks),
    blocksList: ref(opts.list ?? Object.values(blocks)),
    getBlock: (id: string) => blocks[id],
    // Not viable: the box must still show no label (#5821 T7).
    checkViability: () => ({ viable: false, violations: [{}] }),
    resolveComponentName: (id: string) => blocks[id]?.component ?? null,
    sanitizeConfig: (_id: string, c?: Record<string, unknown>) => c ?? {},
  }))
}

beforeEach(() => {
  stubBlocks()
  stubT(fr)
  // Layout.vue reads the store registry for groups (#5264); none registered here.
  vi.stubGlobal('useCroutonLayoutStoreRegistry', () => ({ get: () => undefined, list: () => [] }))
  // …and the team's saved blocks (#5426); none here.
  vi.stubGlobal('useFetch', () => ({ data: ref([]), refresh: vi.fn() }))
  vi.stubGlobal('useTeamContext', () => ({ getTeamId: () => 'team-1' }))
})
afterEach(() => {
  vi.unstubAllGlobals()
})

// Passes on every attribute: a list row is a UButton now (#6122), with its drag listeners.
const slotStub = (tag: string) => defineComponent({
  inheritAttrs: false,
  setup: (_, { slots, attrs }) => () => h(tag, { ...attrs }, slots.default?.()),
})
const uiStubs = {
  // The pane label is a UBadge (#5454); keep its data-testid so the test can find it.
  UBadge: defineComponent({
    inheritAttrs: false,
    setup: (_, { slots, attrs }) => () => h('span', { 'data-testid': attrs['data-testid'] }, slots.default?.()),
  }),
  UButton: slotStub('button'),
  UIcon: true,
  UFormField: true,
  USwitch: true,
  UInputNumber: true,
  USelect: true,
  UInput: true,
}
const leaf = (blockId: string): LayoutNode => ({ type: 'leaf', blockId })
const tree = (root: LayoutNode): LayoutTree => ({ renderer: 'panes', root })

function mountStubbedPane(modelValue: LayoutTree | null) {
  let api: LayoutEditApi | undefined
  const EditorPane = defineComponent({ setup() { api = inject(LAYOUT_EDIT_KEY); return () => h('div') } })
  const wrapper = mount(Layout, {
    props: { modelValue },
    global: { components: sheetComponents, stubs: { CroutonLayoutEditorPane: EditorPane, ...uiStubs } },
  })
  return { wrapper, api: () => api! }
}

const TestBlock = defineComponent({ setup: () => () => h('div', { class: 'test-block' }, 'block') })
function mountRealPane(modelValue: LayoutTree) {
  return mount(Layout, {
    props: { modelValue },
    global: {
      components: { CroutonLayoutEditorPane: LayoutEditorPane, CroutonLayoutEditorDropZones: LayoutEditorDropZones, TestBlock, ...sheetComponents },
      stubs: uiStubs,
    },
  })
}

const stripComments = (html: string) => html.replace(/<!--[\s\S]*?-->/g, '')
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The rule's checks (a) + (b) over one rendered HTML. */
function expectNoEnglish(html: string) {
  const enBlock = (en as { layout: { block: Record<string, string> } }).layout.block
  const frBlock = (fr as { layout: { block: Record<string, string> } }).layout.block
  for (const [key, value] of Object.entries(enBlock)) {
    if (value === frBlock[key]) continue
    const fixed = value.split('{')[0]!.trim()
    if (!fixed) continue
    expect(html, `en layout.block.${key} ("${fixed}") leaked`).not.toMatch(new RegExp(`\\b${escapeRe(fixed)}\\b`))
  }
  expect(html).not.toMatch(/\b(replace|unknown block|configure|remove)\b/i)
}

describe('CroutonLayout texts come from the locale files (#5014)', () => {
  it('T1 — toolbar, palette heading, empty palette and empty tree are French', async () => {
    const { wrapper } = mountStubbedPane(tree(leaf('a')))
    const text = wrapper.text()
    expect(text).toContain('Aperçu')
    expect(text).toContain('Effacer')
    expect(text).toContain('Blocs')
    wrapper.unmount()

    stubBlocks({ list: [] })
    const empty = mountStubbedPane(null).wrapper
    expect(empty.text()).toContain('Aucun bloc disponible.')
    expect(empty.text()).toContain('Glissez un bloc ici pour commencer')
    empty.unmount()
  })

  it('T7 (#5821) — the toolbar shows no « Valide » / « Trop étroit » label, even for a row that does not fit; its buttons stay', async () => {
    const row: LayoutNode = { type: 'split', direction: 'horizontal', children: [leaf('a'), leaf('a'), leaf('a')] }
    for (const model of [tree(leaf('a')), tree(row), null]) {
      const { wrapper } = mountStubbedPane(model)
      const text = wrapper.text()
      expect(text).not.toContain('Valide')
      expect(text).not.toContain('Trop étroit')
      expect(text).toContain('Aperçu')
      // « Tailles » sits on the width line, drawn once the box holds a layout.
      if (model) expect(text).toContain('Tailles')
      wrapper.unmount()
    }
    for (const messages of [en, nl, fr] as Messages[]) {
      expect(lookup(messages, 'layout.block.viable')).toBeUndefined()
      expect(lookup(messages, 'layout.block.tooNarrow')).toBeUndefined()
    }
  })

  it('T2 — the no-settings panel is French', async () => {
    const { wrapper, api } = mountStubbedPane(tree(leaf('a')))
    api().select([])
    await nextTick()
    expect(wrapper.find('[data-testid="config-panel"]').exists()).toBe(true)
    // #5735: every leaf has « À cette taille » now, so the no-settings line is gone.
    expect(wrapper.text()).toContain('À cette taille')
    expect(wrapper.text()).toContain('Le bloc est affiché dans la mise en page.')
    expect(wrapper.text()).not.toContain('Ce bloc n\'a pas de réglages.')
    // The sheet's own ✕ carries the label (#5546).
    expect(wrapper.find('[data-stub="slideover"] button[aria-label="Fermer les réglages"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('T3 — en, nl and fr carry the same layout.block keys; fr makePoint names the width', () => {
    const expected = [
      'edit', 'preview', 'clear', 'blocks', 'noBlocks', 'dropHere',
      'closeConfig', 'empty', 'replace', 'unknownBlock', 'remove', 'unlink', 'unlinkHint',
      // edit a saved block (#6122)
      'editBlock', 'editBlockHint', 'editBlockLine',
      // groups (#5264)
      'group', 'groupName', 'startNewGroup', 'joinGroup', 'groupSettings',
      // saved blocks (#5338)
      'saveAsBlock', 'savedBlock',
      // one width at a time (#5628)
      'widthOwn', 'widthBase', 'widthShown', 'widthScaled', 'widthBaseTag', 'widthPoints', 'sizes', 'makePointLine', 'folded',
      // block or button at this size (#5735)
      'shownAt', 'shownBlock', 'shownButton', 'shownBlockLine', 'shownButtonLine', 'shownFoldedLine',
      'shownRangeTo', 'shownRangeFromTo', 'shownRangeBase',
      // « Largeur » and one / no point (#5763)
      'width', 'widthLeast', 'widthPointsOne', 'widthPointsNone',
    ].sort()
    for (const messages of [en, nl, fr] as Messages[]) {
      const block = (messages.layout as Messages).block as Messages
      expect(leafKeys(block).sort()).toEqual(expected)
    }
    expect(lookup(fr as Messages, 'layout.editor.makePoint')).toBe('Déplacez la ligne ou choisissez « Bouton » pour créer un point d\'arrêt à {width} px')
    expect(lookup(fr as Messages, 'layout.block.widthOwn')).toBe('Votre écran · compte jusqu\'à {width} px')
    // T9 (#6122): the ticket's exact strings
    const editTexts: [Messages, string, string, string][] = [
      [en, 'Edit block', 'The change shows on every page that uses this block.', 'The change shows on every page that uses this block, as soon as you save.'],
      [nl, 'Blok bewerken', 'De wijziging is te zien op elke pagina die dit blok gebruikt.', 'De wijziging is te zien op elke pagina die dit blok gebruikt, zodra je opslaat.'],
      [fr, 'Modifier le bloc', 'Le changement se voit sur toutes les pages qui utilisent ce bloc.', 'Le changement se voit sur toutes les pages qui utilisent ce bloc, dès que vous enregistrez.'],
    ]
    for (const [messages, edit, hint, line] of editTexts) {
      expect(lookup(messages, 'layout.block.editBlock')).toBe(edit)
      expect(lookup(messages, 'layout.block.editBlockHint')).toBe(hint)
      expect(lookup(messages, 'layout.block.editBlockLine')).toBe(line)
    }
    expect(lookup(fr as Messages, 'layout.block.makePointLine')).toBe('Déplacez la ligne ou choisissez « Bouton » pour créer un point d\'arrêt à {width} px')
  })

  it('T6 (#5763) — the width line says no point, one point or two points in fr, nl and en', async () => {
    const pair = (): LayoutNode => ({ type: 'split', direction: 'horizontal', children: [{ type: 'leaf', blockId: 'a', defaultSize: 50 }, { type: 'leaf', blockId: 'a', defaultSize: 50 }] })
    const atPoint = (t: LayoutTree, w: number, sizes: number[]) => editAtWidth(t, w, v => ({ ...v, root: applySizes(v.root, [], sizes) }))
    const zero = tree(pair())
    const one = atPoint(zero, 479, [30, 70])
    const two = atPoint(one, 719, [40, 60])
    const cases: [Messages, string[]][] = [
      [fr, ['aucun point d\'arrêt', '1 point d\'arrêt', '2 points d\'arrêt']],
      [nl, ['geen breekpunten', '1 breekpunt', '2 breekpunten']],
      [en, ['no breakpoints', '1 breakpoint', '2 breakpoints']],
    ]
    // A button that keeps its click and test id, so « Tailles » opens the slider.
    const Button = defineComponent({ setup: (_, { slots, attrs }) => () => h('button', { ...attrs }, slots.default?.()) })
    for (const [messages, texts] of cases) {
      stubT(messages)
      for (const [i, model] of [zero, one, two].entries()) {
        const wrapper = mount(Layout, {
          props: { modelValue: model },
          global: { components: sheetComponents, stubs: { CroutonLayoutEditorPane: true, ...uiStubs, UButton: Button } },
        })
        await wrapper.find('[data-testid="layout-sizes-toggle"]').trigger('click')
        wrapper.findComponent(LayoutWidthSlider).vm.$emit('update:width', 600)
        await nextTick()
        expect(wrapper.find('[data-testid="layout-width-text"]').text()).toBe(`600 px · ${texts[i]}`)
        wrapper.unmount()
      }
    }
  })

  it('T5 — with the real pane, during a drag and for an unknown block, no English shows', async () => {
    const wrapper = mountRealPane(tree(leaf('a')))
    await wrapper.find('[data-testid="palette-item"]').trigger('dragstart')
    await nextTick()
    const html = stripComments(wrapper.html())
    expectNoEnglish(html)
    expect(html).toContain('Remplacer')
    const pane = wrapper.find('[data-testid="editor-pane"]')
    expect(pane.find('[data-testid="pane-label"]').text()).toBe('A')
    expect(pane.findAll('button')).toHaveLength(0)
    wrapper.unmount()

    const unknown = mountRealPane(tree(leaf('zzz')))
    const html2 = stripComments(unknown.html())
    expectNoEnglish(html2)
    expect(html2).toContain('Bloc inconnu')
    unknown.unmount()
  })
})
