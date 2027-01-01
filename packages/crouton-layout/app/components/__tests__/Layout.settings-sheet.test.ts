/**
 * #5546 — a layout block's settings open in `CroutonLayoutSettingsSheet`, outside the box:
 * a bottom `UDrawer` below 1024 px, a right `USlideover` from it.
 *
 * Rules: opening a block's settings never changes the size of the layout box or of a block
 * in it (T7, browser test). Working outside the sheet never loses the selected block (T9, T10).
 *
 * T1  narrow: the settings render in the drawer (teleported to body), not the slideover;
 *     non-modal, no overlay, snap points [0.5, 1] with the active snap point bound at 0.5.
 * T2  wide: the slideover (right, `sm:max-w-sm`, non-modal, no overlay), not the drawer.
 * T3  with the sheet open, tapping another block shows its name and settings; the sheet
 *     never closed in between.
 * T4  the sheet closing (its `update:open` false) clears the selection and removes nothing;
 *     « Retirer » removes the block and closes the sheet; the title stays the last name.
 * T5  narrow: opening and swapping blur the focused element and scroll the tapped pane
 *     into view; wide: neither.
 * T9  outside taps/focus are prevented, the selection stays, and an added block lands
 *     beside the selected one, in its group.
 * T10 a drag-in (or the preview) hides the sheet without losing the selection.
 *
 * Mounts the real Layout.vue + LayoutSettingsSheet.vue + editor panes (the
 * Layout.remove-in-settings.test.ts harness). `UDrawer` / `USlideover` are stubs that
 * teleport to body while open; `useMediaQuery` is mocked so each case picks the screen.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { Teleport, defineComponent, h, nextTick, ref, watch } from 'vue'
import type { LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { createLayoutStoreRegistry } from '@fyit/crouton-core/app/utils/layout-store-registry'
import Layout from '../Layout.vue'
import LayoutEditorPane from '../LayoutEditorPane.vue'
import LayoutEditorNestedPane from '../LayoutEditorNestedPane.vue'
import LayoutEditorDropZones from '../LayoutEditorDropZones.vue'
import LayoutRenderer from '../LayoutRenderer.vue'
import LayoutStoreScope from '../LayoutStoreScope.vue'
import LayoutSettingsSheet from '../LayoutSettingsSheet.vue'
import { useActiveLayoutInserter } from '../../composables/useActiveLayoutInserter'

// The screen each case runs on: false = a phone (below 1024 px), true = a laptop.
const screen = vi.hoisted(() => ({ wide: false }))
vi.mock('@vueuse/core', async (orig) => {
  const actual = await orig<typeof import('@vueuse/core')>()
  return { ...actual, useMediaQuery: () => ref(screen.wide) }
})

const blocks: CroutonLayoutBlockRegistry = {
  'bookings-calendar': { id: 'bookings-calendar', name: 'Calendar', description: '', icon: '', component: 'TestProbe', source: 'bookings', configSchema: [{ name: 'view', type: 'text', label: 'View' }] },
  'bookings-agenda': { id: 'bookings-agenda', name: 'Agenda', description: '', icon: '', component: 'TestProbe', source: 'bookings', configSchema: [{ name: 'days', type: 'number', label: 'Days' }] },
  'bookings-list': { id: 'bookings-list', name: 'List', description: '', icon: '', component: 'TestProbe' },
}

beforeEach(() => {
  screen.wide = false
  const registry = createLayoutStoreRegistry()
  const feed = { props: (s: { label: string }) => ({ label: s.label }) }
  registry.register({
    id: 'bookings',
    setup: ctx => ({ label: `${ctx.source}` }),
    feeds: { 'bookings-calendar': feed, 'bookings-agenda': feed, 'bookings-list': feed },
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
  vi.stubGlobal('useT', () => ({ t: (k: string, p?: Record<string, unknown>) => (p ? `${k}:${Object.values(p).join(',')}` : k) }))
  vi.stubGlobal('useTeamContext', () => ({ getTeamId: () => 'team-1' }))
  vi.stubGlobal('useFetch', () => ({ data: ref([]), refresh: vi.fn() }))
  vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
  vi.stubGlobal('$fetch', vi.fn())
})
const mounted: VueWrapper[] = []
afterEach(() => {
  while (mounted.length) mounted.pop()!.unmount()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

/** Every `open` value a sheet stub was given, in order (T3: never false in between). */
let openHistory: boolean[] = []

/** UDrawer / USlideover stand-in: teleports to body while open — title, ✕ and the body. */
const sheetStub = (kind: 'drawer' | 'slideover') => defineComponent({
  name: kind === 'drawer' ? 'UDrawerStub' : 'USlideoverStub',
  props: {
    open: Boolean,
    title: { type: String, default: '' },
    close: { type: [Boolean, Object], default: undefined },
    modal: { type: Boolean, default: true },
    overlay: { type: Boolean, default: true },
    content: { type: Object, default: undefined },
    ui: { type: Object, default: undefined },
    side: { type: String, default: undefined },
    direction: { type: String, default: undefined },
    handle: { type: Boolean, default: false },
    snapPoints: { type: Array, default: undefined },
    activeSnapPoint: { type: [Number, String], default: undefined },
  },
  emits: ['update:open', 'update:activeSnapPoint'],
  setup(p, { slots, emit }) {
    watch(() => p.open, v => openHistory.push(v), { immediate: true })
    return () => (p.open
      ? h(Teleport, { to: 'body' }, [
          h('div', { 'data-stub': kind }, [
            h('span', { 'data-testid': 'sheet-title' }, p.title),
            h('button', { 'data-testid': 'sheet-close', 'aria-label': (p.close as Record<string, string> | undefined)?.['aria-label'], 'onClick': () => emit('update:open', false) }),
            slots.body?.(),
          ]),
        ])
      : null)
  },
})
const DrawerStub = sheetStub('drawer')
const SlideoverStub = sheetStub('slideover')

const Pass = defineComponent({ setup: (_, { slots }) => () => h('div', slots.default?.()) })
// Passes on every attribute: a list row is a UButton now (#6122), with its drag listeners.
const Btn = defineComponent({
  inheritAttrs: false,
  props: { disabled: Boolean, type: { type: String, default: 'button' } },
  emits: ['click'],
  setup: (p, { slots, emit, attrs }) => () => h('button', {
    ...attrs,
    'type': p.type,
    'disabled': p.disabled,
    'onClick': () => emit('click'),
  }, slots.default?.()),
})
const Input = defineComponent({
  inheritAttrs: false,
  props: { modelValue: { type: null, default: undefined }, items: { type: Array, default: () => [] } },
  emits: ['update:modelValue'],
  setup: p => () => h('input', { value: String(p.modelValue ?? '') }),
})
const Field = defineComponent({
  props: { label: { type: String, default: '' } },
  setup: (p, { slots }) => () => h('label', { 'data-field': p.label }, slots.default?.()),
})
const Splitter = defineComponent({
  props: { items: { type: Array, default: () => [] } },
  setup: (p, { slots }) => () => h('div', p.items.map((_, index) => slots.pane?.({ index }))),
})
const Probe = defineComponent({
  props: { label: { type: String, default: 'none' } },
  setup: p => () => h('div', { class: 'probe' }, p.label),
})

const leaf = (blockId: string, source?: string): LayoutNode => ({ type: 'leaf', blockId, ...(source ? { source } : {}) })
const split = (...children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'horizontal', children })
/** Block 1 (Calendar, group 1) beside block 2 (Agenda, group 2). */
const twoGroups = (): LayoutTree => ({ renderer: 'panes', root: split(leaf('bookings-calendar', 'bookings'), leaf('bookings-agenda', 'bookings#2')) })

const childrenOf = (n: LayoutNode): LayoutNode[] => (n.type === 'split' ? n.children : [])
/** Leaves in document order: `blockId@source`. */
function leaves(n: LayoutNode): string[] {
  return n.type === 'leaf' ? [`${n.blockId}@${n.source}`] : childrenOf(n).flatMap(leaves)
}

function mountLayout(model: LayoutTree | null) {
  openHistory = []
  const w = mount(Layout, {
    props: {
      'modelValue': model,
      'inserterActive': true,
      'onUpdate:modelValue': (next: LayoutTree | null) => w.setProps({ modelValue: next }),
    },
    attachTo: document.body,
    global: {
      components: {
        CroutonLayoutEditorPane: LayoutEditorPane,
        CroutonLayoutEditorNestedPane: LayoutEditorNestedPane,
        CroutonLayoutEditorDropZones: LayoutEditorDropZones,
        CroutonLayoutRenderer: LayoutRenderer,
        CroutonLayoutStoreScope: LayoutStoreScope,
        CroutonLayoutSaveAsBlock: defineComponent({ render: () => null }),
        CroutonLayoutCollapseHandle: defineComponent({ render: () => null }),
        CroutonLayoutSettingsSheet: LayoutSettingsSheet,
        UDrawer: DrawerStub,
        USlideover: SlideoverStub,
        TestProbe: Probe,
      },
      stubs: {
        UBadge: true, UIcon: true, UButton: Btn, UFormField: Field, UTooltip: Pass, UModal: true,
        USwitch: Input, UInputNumber: Input, USelect: Input, UInput: Input, USplitter: Splitter,
        USeparator: defineComponent({ render: () => h('hr') }),
      },
    },
  })
  mounted.push(w)
  const emitted = () => (w.emitted('update:modelValue') ?? []).map(e => e[0] as LayoutTree)
  return { w, emitted, last: () => emitted().at(-1)! }
}

async function settle() {
  for (let i = 0; i < 3; i++) {
    await flushPromises()
    await nextTick()
  }
}
const pane = (w: VueWrapper, path: string) => w.find(`[data-testid="editor-pane"][data-path="${path}"]`)
const inBody = (sel: string) => document.body.querySelector(sel) as HTMLElement | null
const sheetTitle = () => inBody('[data-testid="sheet-title"]')?.textContent
const sheet = (w: VueWrapper) => w.findComponent(screen.wide ? SlideoverStub : DrawerStub)

describe('the settings sheet picks its side by screen (#5546)', () => {
  // covers: T1
  it('narrow: the settings are in the bottom drawer, teleported to body — non-modal, no overlay, snap points bound', async () => {
    const { w } = mountLayout(twoGroups())
    await pane(w, '0').trigger('click')
    await settle()
    const panel = inBody('[data-stub="drawer"] [data-testid="config-panel"]')
    expect(panel).not.toBeNull()
    // Teleported: not inside the layout box.
    expect(w.element.contains(panel)).toBe(false)
    expect(w.findComponent(SlideoverStub).exists()).toBe(false)
    expect(inBody('[data-stub="slideover"]')).toBeNull()
    const d = w.findComponent(DrawerStub)
    expect(d.props('direction')).toBe('bottom')
    expect(d.props('modal')).toBe(false)
    expect(d.props('overlay')).toBe(false)
    expect(d.props('handle')).toBe(true)
    expect(d.props('snapPoints')).toEqual([0.5, 1])
    expect(d.props('activeSnapPoint')).toBe(0.5)
    expect(typeof d.vm.$.vnode.props?.['onUpdate:activeSnapPoint']).toBe('function')
    expect((d.props('ui') as { content?: string }).content).toBe('pb-(--crouton-pill-space)')
    expect((d.props('close') as Record<string, string>)['aria-label']).toBe('layout.block.closeConfig')
  })

  // covers: T2
  it('wide: the settings are in the right slideover, not the drawer', async () => {
    screen.wide = true
    const { w } = mountLayout(twoGroups())
    await pane(w, '0').trigger('click')
    await settle()
    const panel = inBody('[data-stub="slideover"] [data-testid="config-panel"]')
    expect(panel).not.toBeNull()
    expect(w.element.contains(panel)).toBe(false)
    expect(w.findComponent(DrawerStub).exists()).toBe(false)
    expect(inBody('[data-stub="drawer"]')).toBeNull()
    const s = w.findComponent(SlideoverStub)
    expect(s.props('side')).toBe('right')
    expect(s.props('modal')).toBe(false)
    expect(s.props('overlay')).toBe(false)
    expect((s.props('ui') as { content?: string }).content).toBe('sm:max-w-sm')
  })
})

describe('the sheet swaps and closes (#5546)', () => {
  // covers: T3
  it('tapping another block shows its name and settings without closing the sheet', async () => {
    const { w } = mountLayout(twoGroups())
    await pane(w, '0').trigger('click')
    await settle()
    expect(sheetTitle()).toBe('Calendar')
    expect(inBody('[data-testid="config-panel"] [data-field="View"]')).not.toBeNull()
    const firstOpen = openHistory.indexOf(true)
    await pane(w, '1').trigger('click')
    await settle()
    expect(sheetTitle()).toBe('Agenda')
    expect(inBody('[data-testid="config-panel"] [data-field="Days"]')).not.toBeNull()
    expect(inBody('[data-testid="config-panel"] [data-field="View"]')).toBeNull()
    // Never closed between the two taps.
    expect(openHistory.slice(firstOpen)).not.toContain(false)
    expect(w.emitted('update:modelValue')).toBeUndefined()
  })

  // covers: T4
  it('closing the sheet clears the selection and removes nothing; the title stays', async () => {
    const { w, last } = mountLayout(twoGroups())
    await pane(w, '1').trigger('click')
    await settle()
    inBody('[data-testid="sheet-close"]')!.click()
    await settle()
    expect(inBody('[data-testid="config-panel"]')).toBeNull()
    expect(sheet(w).props('open')).toBe(false)
    expect(sheet(w).props('title')).toBe('Agenda')
    expect(w.emitted('update:modelValue')).toBeUndefined()
    // The selection is gone: an added block goes at the end, in the first group that reads it.
    useActiveLayoutInserter().add('bookings-list')
    await settle()
    expect(leaves(last().root)).toEqual(['bookings-calendar@bookings', 'bookings-agenda@bookings#2', 'bookings-list@bookings'])
  })

  // covers: T4
  it('« Retirer » removes the block and closes the sheet; the title stays the last name', async () => {
    const { w, last } = mountLayout(twoGroups())
    await pane(w, '0').trigger('click')
    await settle()
    inBody('[data-testid="block-remove"]')!.click()
    await settle()
    expect(leaves(last().root)).toEqual(['bookings-agenda@bookings#2'])
    expect(inBody('[data-testid="config-panel"]')).toBeNull()
    expect(sheet(w).props('open')).toBe(false)
    expect(sheet(w).props('title')).toBe('Calendar')
  })
})

describe('on a phone a tap drops the focus and scrolls the block into view (#5546)', () => {
  function track() {
    const input = document.createElement('input')
    document.body.appendChild(input)
    const blur = vi.spyOn(input, 'blur')
    const scrolled: { path: string | null, testid: string | null, opts: unknown }[] = []
    const proto = HTMLElement.prototype as unknown as { scrollIntoView?: (o?: unknown) => void }
    const had = Object.prototype.hasOwnProperty.call(proto, 'scrollIntoView')
    const orig = proto.scrollIntoView
    proto.scrollIntoView = function (this: HTMLElement, opts?: unknown) {
      scrolled.push({ path: this.getAttribute('data-path'), testid: this.getAttribute('data-testid'), opts })
    }
    const restore = () => {
      if (had) proto.scrollIntoView = orig
      else delete proto.scrollIntoView
    }
    return { input, blur, scrolled, restore }
  }

  // covers: T5
  it('narrow: opening and swapping each blur the focused input and scroll that pane', async () => {
    const t = track()
    try {
      const { w } = mountLayout(twoGroups())
      t.input.focus()
      await pane(w, '0').trigger('click')
      await settle()
      expect(t.blur).toHaveBeenCalledTimes(1)
      expect(t.scrolled).toEqual([{ path: '0', testid: 'editor-pane', opts: { block: 'start', inline: 'nearest' } }])
      t.input.focus()
      await pane(w, '1').trigger('click')
      await settle()
      expect(t.blur).toHaveBeenCalledTimes(2)
      expect(t.scrolled.at(-1)).toEqual({ path: '1', testid: 'editor-pane', opts: { block: 'start', inline: 'nearest' } })
    }
    finally { t.restore() }
  })

  // covers: T5
  it('wide: neither blur nor scroll', async () => {
    screen.wide = true
    const t = track()
    try {
      const { w } = mountLayout(twoGroups())
      t.input.focus()
      await pane(w, '0').trigger('click')
      await pane(w, '1').trigger('click')
      await settle()
      expect(t.blur).not.toHaveBeenCalled()
      expect(t.scrolled).toEqual([])
      expect(sheetTitle()).toBe('Agenda')
    }
    finally { t.restore() }
  })
})

describe('working outside the sheet keeps the selected block (#5546)', () => {
  // covers: T9
  it.each([false, true])('wide=%s: outside taps and focus are prevented; an added block lands beside block 2, in its group', async (wide) => {
    screen.wide = wide
    const { w, last } = mountLayout(twoGroups())
    await pane(w, '1').trigger('click')
    await settle()
    const content = sheet(w).props('content') as { onInteractOutside: (e: Event) => void }
    const pointer = new Event('pointerdown', { cancelable: true })
    const focus = new Event('focusin', { cancelable: true })
    content.onInteractOutside(pointer)
    content.onInteractOutside(focus)
    expect(pointer.defaultPrevented).toBe(true)
    expect(focus.defaultPrevented).toBe(true)
    await settle()
    expect(sheet(w).props('open')).toBe(true)
    expect(sheetTitle()).toBe('Agenda')
    useActiveLayoutInserter().add('bookings-list')
    await settle()
    expect(leaves(last().root)).toEqual(['bookings-calendar@bookings', 'bookings-agenda@bookings#2', 'bookings-list@bookings#2'])
  })

  type Hide = { title: string, start: (w: VueWrapper) => Promise<void>, end: (w: VueWrapper) => Promise<void> }
  const previewBtn = (w: VueWrapper) => w.findAll('button').find(b => /layout\.block\.(preview|edit)$/.test(b.text()))!
  const hides: Hide[] = [
    {
      title: 'an outside drag (inserter setDragging)',
      start: async () => { useActiveLayoutInserter().setDragging(true) },
      end: async () => { useActiveLayoutInserter().setDragging(false) },
    },
    {
      title: 'a palette drag (dragstart / dragend)',
      start: async w => { await w.find('[data-testid="palette-item"]').trigger('dragstart') },
      end: async w => { await w.find('[data-testid="palette-item"]').trigger('dragend') },
    },
    {
      title: 'the preview on, then off',
      start: async w => { await previewBtn(w).trigger('click') },
      end: async w => { await previewBtn(w).trigger('click') },
    },
  ]

  // covers: T10
  it.each(hides)('$title hides the sheet but keeps the selection', async ({ start, end }) => {
    const { w, last } = mountLayout(twoGroups())
    await pane(w, '1').trigger('click')
    await settle()
    expect(sheet(w).props('open')).toBe(true)
    await start(w)
    await settle()
    expect(sheet(w).props('open')).toBe(false)
    // The sheet reports its close (the stub renders nothing while closed, so emit on it)…
    sheet(w).vm.$emit('update:open', false)
    await settle()
    // …and the wrapper passes one up even so: Layout's own guard must keep the selection.
    w.findComponent(LayoutSettingsSheet).vm.$emit('update:open', false)
    await settle()
    await end(w)
    await settle()
    expect(sheet(w).props('open')).toBe(true)
    expect(sheetTitle()).toBe('Agenda')
    useActiveLayoutInserter().add('bookings-list')
    await settle()
    expect(leaves(last().root)).toEqual(['bookings-calendar@bookings', 'bookings-agenda@bookings#2', 'bookings-list@bookings#2'])
  })
})
