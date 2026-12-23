/**
 * #5338 — « Save as block » in the real `CroutonLayout` editor.
 *
 * T4: the POST body's `tree` is the box (root + `sources`); after Save the box's
 *     root is `{ type:'nested', ref, label, layout:{ renderer:'panes', root:<old root> } }`
 *     with no `sources` inside, and the box keeps its `sources` / `foldedOpen`. A box
 *     holding an older nested block with its own settings gets them moved onto the
 *     box. A failed POST changes nothing. Save is off on an empty box, on a root that
 *     already is a saved block, and with size checkpoints.
 * T9: after Save the canvas is wrapped in a `CroutonLayoutStoreScope` built from the
 *     box's `sources`, and a probe leaf inside the nested preview reads that copy
 *     (not a fresh one with no options); changing the group setting rebuilds it;
 *     a box of plain leaves gets no scope.
 *
 * Mounts the real Layout.vue, LayoutEditorPane, LayoutRenderer, LayoutStoreScope and
 * LayoutSaveAsBlock; Nuxt UI is stubbed with small pass-through components, and the
 * Nuxt auto-imports (`useTeamContext`, `useToast`, `$fetch`, registries) are stubbed.
 * The store registry is a real `createLayoutStoreRegistry()`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import type { LayoutNested, LayoutNode, LayoutStoreContext, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { createLayoutStoreRegistry } from '@fyit/crouton-core/app/utils/layout-store-registry'
import Layout from '../Layout.vue'
import LayoutEditorPane from '../LayoutEditorPane.vue'
import LayoutEditorNestedPane from '../LayoutEditorNestedPane.vue'
import LayoutEditorDropZones from '../LayoutEditorDropZones.vue' // the panes' drop zones
import LayoutRenderer from '../LayoutRenderer.vue'
import LayoutStoreScope from '../LayoutStoreScope.vue'
import LayoutSaveAsBlock from '../LayoutSaveAsBlock.vue'
import { useActiveLayoutInserter } from '../../composables/useActiveLayoutInserter'
import type { SavedLayoutBlock } from '../../utils/layout-groups'
import LayoutSettingsSheet from '../LayoutSettingsSheet.vue'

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

const blocks: CroutonLayoutBlockRegistry = {
  'bookings-calendar': { id: 'bookings-calendar', name: 'Calendar', description: '', icon: '', component: 'TestProbe', source: 'bookings' },
  'bookings-list': { id: 'bookings-list', name: 'List', description: '', icon: '', component: 'TestProbe' },
}

let setups: LayoutStoreContext[] = []
let fetchMock: ReturnType<typeof vi.fn>
const toastAdd = vi.fn()
/** The team's saved-blocks list `Layout.vue` loads (#5426), and its refresh. */
let savedRows: SavedLayoutBlock[] = []
const refreshSaved = vi.fn()

beforeEach(() => {
  setups = []
  savedRows = []
  toastAdd.mockClear()
  refreshSaved.mockClear()
  vi.stubGlobal('useFetch', () => ({ data: ref(savedRows), refresh: refreshSaved }))
  const registry = createLayoutStoreRegistry()
  const feed = { props: (s: { label: string }) => ({ label: s.label }) }
  registry.register({
    id: 'bookings',
    setup(ctx) {
      setups.push(ctx)
      return { label: `${ctx.source}:${String(ctx.options.scope ?? 'none')}` }
    },
    feeds: { 'bookings-calendar': feed, 'bookings-list': feed },
    optionsSchema: [{
      name: 'scope',
      type: 'select',
      label: 'Bookings shown',
      default: 'team',
      options: [{ label: 'Team bookings', value: 'team' }, { label: 'My bookings', value: 'personal' }],
    }],
  })
  vi.stubGlobal('useCroutonLayoutStoreRegistry', () => ({ get: registry.get, list: registry.list }))
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(blocks),
    blocksList: ref(Object.values(blocks)),
    getBlock: (id: string) => blocks[id],
    checkViability: () => ({ viable: true, violations: [] }),
    resolveComponentName: (id: string) => blocks[id]?.component ?? null,
    sanitizeConfig: () => ({}),
  }))
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
  vi.stubGlobal('useTeamContext', () => ({ getTeamId: () => 'team-1' }))
  vi.stubGlobal('useToast', () => ({ add: toastAdd }))
  fetchMock = vi.fn(async (_url: string, opts: { body: { name: string } }) => ({ id: 'saved-block-1', name: opts.body.name, icon: 'i-lucide-layout-template' }))
  vi.stubGlobal('$fetch', fetchMock)
})
const mounted: VueWrapper[] = []
afterEach(() => {
  while (mounted.length) mounted.pop()!.unmount()
  vi.unstubAllGlobals()
})

const Pass = defineComponent({ setup: (_, { slots }) => () => h('div', slots.default?.()) })
const Btn = defineComponent({
  props: { disabled: Boolean, type: { type: String, default: 'button' } },
  emits: ['click'],
  setup: (p, { slots, emit }) => () => h('button', { type: p.type, disabled: p.disabled, onClick: () => emit('click') }, slots.default?.()),
})
const Input = defineComponent({
  props: { modelValue: { type: null, default: undefined }, items: { type: Array, default: () => [] } },
  emits: ['update:modelValue'],
  setup: (p, { emit }) => () => h('input', { value: String(p.modelValue ?? ''), onInput: (e: Event) => emit('update:modelValue', (e.target as HTMLInputElement).value) }),
})
const Modal = defineComponent({
  props: { open: Boolean },
  emits: ['update:open'],
  setup: (p, { slots, emit }) => () => (p.open ? h('div', { 'data-testid': 'modal' }, slots.content?.({ close: () => emit('update:open', false) })) : null),
})
const Splitter = defineComponent({
  props: { items: { type: Array, default: () => [] } },
  setup: (p, { slots }) => () => h('div', p.items.map((_, index) => slots.pane?.({ index }))),
})
const Probe = defineComponent({
  props: { label: { type: String, default: 'none' } },
  setup: p => () => h('div', { 'class': 'probe', 'data-label': p.label }, p.label),
})

const leaf = (blockId: string, source?: string): LayoutNode => ({ type: 'leaf', blockId, ...(source ? { source } : {}) })
const split = (...children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'horizontal', children })
const personal = { options: { scope: 'personal' } }

function mountLayout(model: LayoutTree | null, inserterActive = false) {
  const w = mount(Layout, {
    props: { modelValue: model, inserterActive },
    global: {
      components: {
        CroutonLayoutEditorPane: LayoutEditorPane,
        CroutonLayoutEditorNestedPane: LayoutEditorNestedPane,
        CroutonLayoutEditorDropZones: LayoutEditorDropZones,
        CroutonLayoutRenderer: LayoutRenderer,
        CroutonLayoutStoreScope: LayoutStoreScope,
        CroutonLayoutSaveAsBlock: LayoutSaveAsBlock,
        CroutonLayoutCollapseHandle: defineComponent({ render: () => null }),
        CroutonLayoutSettingsSheet: LayoutSettingsSheet,
        UDrawer: sheetStub('drawer'),
        USlideover: sheetStub('slideover'),
        TestProbe: Probe,
      },
      stubs: {
        UBadge: true, UIcon: true, UButton: Btn, UFormField: Pass, UTooltip: Pass, UModal: Modal,
        USwitch: Input, UInputNumber: Input, USelect: Input, UInput: Input, USplitter: Splitter,
        Transition: false, Teleport: true,
      },
    },
  })
  mounted.push(w)
  const emitted = () => (w.emitted('update:modelValue') ?? []).map(e => e[0] as LayoutTree)
  return { w, emitted, last: () => emitted().at(-1)! }
}

/** Open the modal, type a name, submit, and wait for the POST. */
async function saveAs(w: VueWrapper, name: string) {
  await w.find('[data-testid="save-as-block"]').trigger('click')
  await nextTick()
  await w.find('[data-testid="save-block-name"]').setValue(name)
  await w.find('[data-testid="save-block-form"]').trigger('submit')
  await flushPromises()
}

/** No `sources` key on any nested layout inside `node`. */
function noInnerSources(node: LayoutNode): boolean {
  if (node.type === 'split') return node.children.every(noInnerSources)
  if (node.type !== 'nested') return true
  return !('sources' in node.layout) && noInnerSources(node.layout.root)
}

describe('T4 — Save as block', () => {
  // covers: T4
  it('posts the box and turns it into one nested node; the box keeps sources and foldedOpen', async () => {
    const root = split(leaf('bookings-calendar', 'bookings'), leaf('bookings-list', 'bookings'))
    const { w, last } = mountLayout({ renderer: 'panes', root, sources: { bookings: personal }, foldedOpen: 'page' })
    await saveAs(w, 'Planning')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, opts] = fetchMock.mock.calls[0]!
    expect(url).toBe('/api/teams/team-1/crouton-layouts')
    expect(opts).toMatchObject({ method: 'POST', credentials: 'include' })
    expect(opts.body).toEqual({ name: 'Planning', icon: 'i-lucide-layout-template', tree: { renderer: 'panes', root, sources: { bookings: personal } } })
    expect(last()).toEqual({
      renderer: 'panes',
      root: { type: 'nested', ref: 'saved-block-1', label: 'Planning', layout: { renderer: 'panes', root } },
      sources: { bookings: personal },
      foldedOpen: 'page',
    })
  })

  // covers: T4
  it('moves an older nested block\'s settings onto the box and leaves none inside the copy', async () => {
    const older: LayoutNested = { type: 'nested', layout: { renderer: 'panes', root: leaf('bookings-list', 'bookings'), sources: { bookings: personal } } }
    const { w, last } = mountLayout({ renderer: 'panes', root: split(older, leaf('bookings-calendar', 'bookings')) })
    await saveAs(w, 'P')
    const posted = fetchMock.mock.calls[0]![1].body.tree as LayoutTree
    expect(posted.sources).toEqual({ bookings: personal })
    expect(noInnerSources(posted.root)).toBe(true)
    expect(last().sources?.bookings?.options?.scope).toBe('personal')
    expect(last().root.type).toBe('nested')
    expect(noInnerSources((last().root as LayoutNested).layout.root)).toBe(true)
    expect('sources' in (last().root as LayoutNested).layout).toBe(false)
  })

  // covers: T4
  it('a failed POST changes nothing and shows a toast', async () => {
    fetchMock.mockRejectedValueOnce(new Error('500'))
    const { w, emitted } = mountLayout({ renderer: 'panes', root: leaf('bookings-calendar', 'bookings') })
    await saveAs(w, 'P')
    expect(emitted()).toHaveLength(0)
    expect(toastAdd).toHaveBeenCalledWith(expect.objectContaining({ title: 'layout.saveBlock.error', color: 'error' }))
    expect(w.find('[data-testid="editor-pane"]').exists()).toBe(true)
  })

  // covers: T4
  it('is off on an empty box, on a root that already is a saved block, and while a size has its own setting', () => {
    const off = (model: LayoutTree | null) =>
      mountLayout(model).w.find('[data-testid="save-as-block"]').attributes('disabled')
    expect(off(null)).toBeDefined()
    expect(off({ renderer: 'panes', root: { type: 'nested', ref: 'saved-block-1', layout: { renderer: 'panes', root: leaf('bookings-list') } } })).toBeDefined()
    // A checkpoint that changes nothing no longer blocks saving (#5560 T9)…
    expect(off({ renderer: 'panes', root: leaf('bookings-list'), breakpoints: [{ minWidth: 600, collapsed: [] }] })).toBeUndefined()
    // …but a size with its own widths or folds does.
    const two = split(leaf('bookings-list'), leaf('bookings-calendar', 'bookings'))
    const ownWidths = split({ ...leaf('bookings-list'), defaultSize: 70 }, { ...leaf('bookings-calendar', 'bookings'), defaultSize: 30 })
    expect(off({ renderer: 'panes', root: two, breakpoints: [{ minWidth: 960, root: ownWidths }] })).toBeDefined()
    expect(off({ renderer: 'panes', root: two, breakpoints: [{ minWidth: 0, collapsed: ['bookings-list'] }] })).toBeDefined()
    expect(off({ renderer: 'panes', root: leaf('bookings-list') })).toBeUndefined()
    // The exact-widths mark is passed in (#5602): 500 folds, 700 unfolds. As four sizes both
    // land on 480 and cancel out; at exact widths 500–699 really folds, so Save is off.
    const foldThenUnfold = [{ minWidth: 500, collapsed: ['bookings-list'] }, { minWidth: 700, collapsed: [] }]
    expect(off({ renderer: 'panes', root: two, breakpoints: foldThenUnfold })).toBeUndefined()
    expect(off({ renderer: 'panes', root: two, breakpoints: foldThenUnfold, exactBreakpoints: true })).toBeDefined()
    // A nested node without `ref` (not a saved block) can still be saved.
    expect(off({ renderer: 'panes', root: { type: 'nested', layout: { renderer: 'panes', root: leaf('bookings-list') } } })).toBeUndefined()
  })
})

describe('T11 — Save refreshes the saved-blocks list (#5426)', () => {
  // covers: T11
  it('refreshes once after a successful Save', async () => {
    const { w } = mountLayout({ renderer: 'panes', root: leaf('bookings-calendar', 'bookings') })
    await saveAs(w, 'P')
    expect(refreshSaved).toHaveBeenCalledTimes(1)
  })

  // covers: T11
  it('does not refresh after a failed POST', async () => {
    fetchMock.mockRejectedValueOnce(new Error('500'))
    const { w } = mountLayout({ renderer: 'panes', root: leaf('bookings-calendar', 'bookings') })
    await saveAs(w, 'P')
    expect(refreshSaved).not.toHaveBeenCalled()
  })
})

describe('T9 — the editor previews a saved block with the box\'s data', () => {
  // covers: T9
  it('after Save the canvas sits in a scope built from the box sources, read by the nested preview', async () => {
    const root = split(leaf('bookings-calendar', 'bookings'), leaf('bookings-list', 'bookings'))
    const { w } = mountLayout({ renderer: 'panes', root, sources: { bookings: personal } })
    expect(w.findComponent(LayoutStoreScope).exists()).toBe(false)
    await saveAs(w, 'Planning')
    await nextTick()
    const scope = w.findComponent(LayoutStoreScope)
    expect(scope.exists()).toBe(true)
    expect(scope.props('stores')).toEqual([{ source: 'bookings', options: { scope: 'personal' } }])
    // Every copy was made by the editor's scope, with the box's options — no fresh copy with none.
    expect(setups.map(s => s.options)).toEqual([{ scope: 'personal' }])
    const probes = w.findAll('[data-testid="editor-pane-nested"] .probe')
    expect(probes).toHaveLength(2)
    expect(probes.map(p => p.attributes('data-label'))).toEqual(['bookings:personal', 'bookings:personal'])
  })

  // covers: T9
  it('changing the group setting rebuilds the scope with the new option', async () => {
    const saved: LayoutNested = { type: 'nested', ref: 'saved-block-1', label: 'P', layout: { renderer: 'panes', root: leaf('bookings-list', 'bookings') } }
    const { w, last } = mountLayout({ renderer: 'panes', root: split(saved, leaf('bookings-calendar', 'bookings')), sources: { bookings: personal } })
    expect(w.find('[data-testid="editor-pane-nested"] .probe').attributes('data-label')).toBe('bookings:personal')
    await w.findAll('[data-testid="editor-pane"]')[0]!.trigger('click')
    await nextTick()
    w.findComponent<typeof Input>('[data-testid="group-field-scope"]').vm.$emit('update:modelValue', 'team')
    await nextTick()
    expect(last().sources).toEqual({ bookings: { options: { scope: 'team' } } })
    expect(w.findComponent(LayoutStoreScope).props('stores')).toEqual([{ source: 'bookings', options: { scope: 'team' } }])
    expect(w.find('[data-testid="editor-pane-nested"] .probe').attributes('data-label')).toBe('bookings:team')
  })

  // covers: T9
  it('after placing saved block P (scope personal) in an empty box, the preview reads bookings:personal (#5426)', async () => {
    savedRows = [{
      id: 'saved-block-p',
      name: 'P',
      icon: 'i-lucide-layout-template',
      tree: { renderer: 'panes', root: split(leaf('bookings-calendar', 'bookings'), leaf('bookings-list', 'bookings')), sources: { bookings: personal } },
    }]
    const { w, last } = mountLayout(null, true)
    useActiveLayoutInserter().add('saved-block-p')
    await nextTick()
    expect(last().sources).toEqual({ bookings: personal })
    expect(noInnerSources(last().root)).toBe(true)
    const scope = w.findComponent(LayoutStoreScope)
    expect(scope.exists()).toBe(true)
    expect(scope.props('stores')).toEqual([{ source: 'bookings', options: { scope: 'personal' } }])
    const probes = w.findAll('[data-testid="editor-pane-nested"] .probe')
    expect(probes.map(p => p.attributes('data-label'))).toEqual(['bookings:personal', 'bookings:personal'])
  })

  // covers: T9
  it('a box of plain leaves gets no scope', () => {
    const { w } = mountLayout({ renderer: 'panes', root: split(leaf('bookings-calendar', 'bookings'), leaf('bookings-list', 'bookings')), sources: { bookings: personal } })
    expect(w.findComponent(LayoutStoreScope).exists()).toBe(false)
    expect(setups).toHaveLength(0)
  })
})
