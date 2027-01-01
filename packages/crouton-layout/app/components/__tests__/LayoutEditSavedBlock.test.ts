/**
 * #6122 T7, T8 — `LayoutEditSavedBlock`, a saved block's own full-screen editor.
 *
 * T7: « Enregistrer » sends one PUT with the edited tree, refreshes the saved list and
 *     closes; a failed PUT shows the toast and keeps the editor open with the edits;
 *     « Enregistrer » is off with no change and with an empty box.
 * T8: « Annuler » with no change closes and sends nothing; with a change it asks: « stay »
 *     keeps it open, « discard » closes and sends nothing, and the next open starts from the
 *     saved block again; nothing counts as changed after a discard or a save; « save and
 *     continue » in the question sends one PUT and closes.
 *
 * Mounts the real component with crouton-core's real `useLeaveGuard` (auto-import, given with
 * `vi.stubGlobal` as crouton-assets' picker-upload-guard.test.ts does) and the real
 * `useSavedLayoutBlocks` over a stubbed `useFetch`. `useOverlay` answers from a script.
 * Stubbed: `UModal` (its content while open), `UButton`, `UAlert`, and the inner
 * `CroutonLayout` (it records its props; the test sends its `update:modelValue`).
 *
 * Run: pnpm --filter @fyit/crouton-layout exec vitest run app/components/__tests__/LayoutEditSavedBlock.test.ts
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'
import type { LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { useLeaveGuard } from '../../../../crouton-core/app/composables/useLeaveGuard'
import type { SavedLayoutBlock } from '../../utils/layout-groups'
import LayoutEditSavedBlock from '../LayoutEditSavedBlock.vue'

type LeaveAnswer = 'save' | 'discard' | 'stay'

const leaf = (blockId: string): LayoutNode => ({ type: 'leaf', blockId })
const split = (...children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'horizontal', children })
const savedTree: LayoutTree = { renderer: 'panes', root: split(leaf('map'), leaf('list')) }
const edited: LayoutTree = { renderer: 'panes', root: split(leaf('map'), leaf('list'), leaf('calendar')) }
const rows = ref<SavedLayoutBlock[]>([])

const fetchMock = vi.fn()
const refresh = vi.fn(async () => {})
const toastAdd = vi.fn()
let answers: LeaveAnswer[] = []
let asks = 0

beforeEach(() => {
  rows.value = [{ id: 'saved-block-1', name: 'Planning', icon: '', tree: savedTree }]
  fetchMock.mockReset()
  fetchMock.mockResolvedValue({ ok: true })
  refresh.mockClear()
  toastAdd.mockClear()
  answers = []
  asks = 0
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
  vi.stubGlobal('useTeamContext', () => ({ getTeamId: () => 'team-1' }))
  vi.stubGlobal('useFetch', () => ({ data: rows, refresh, status: ref('success') }))
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({ blocks: ref({}) }))
  vi.stubGlobal('useToast', () => ({ add: toastAdd }))
  vi.stubGlobal('$fetch', fetchMock)
  vi.stubGlobal('useLeaveGuard', useLeaveGuard)
  vi.stubGlobal('useOverlay', () => ({
    create: () => ({
      open: () => {
        asks++
        return Promise.resolve(answers.shift())
      },
    }),
  }))
})

const mounted: VueWrapper[] = []
afterEach(() => {
  while (mounted.length) mounted.pop()!.unmount()
  vi.unstubAllGlobals()
})

const UModal = defineComponent({
  name: 'UModal',
  props: { open: Boolean, title: { type: String, default: '' } },
  emits: ['update:open'],
  setup: (p, { slots }) => () => h('div', { 'data-modal': p.title }, p.open ? slots.content?.({ close: () => {} }) : []),
})
const UButton = defineComponent({
  name: 'UButton',
  inheritAttrs: false,
  props: { disabled: Boolean, loading: Boolean },
  emits: ['click'],
  setup: (p, { slots, emit, attrs }) => () => h('button', { ...attrs, disabled: p.disabled, onClick: () => emit('click') }, slots.default?.()),
})
const LayoutStub = defineComponent({
  name: 'CroutonLayout',
  props: { modelValue: { type: Object, default: null }, savedBlockId: { type: String, default: undefined } },
  emits: ['update:modelValue'],
  setup: () => () => h('div', { 'data-testid': 'inner-layout' }),
})

function mountEditor(open = true) {
  const w = mount(LayoutEditSavedBlock, {
    props: { 'blockId': 'saved-block-1', open, 'onUpdate:open': (v: boolean) => w.setProps({ open: v }) },
    global: { components: { UModal, UButton, CroutonLayout: LayoutStub }, stubs: { UAlert: true } },
  })
  mounted.push(w)
  return w
}
const inner = (w: VueWrapper) => w.findComponent(LayoutStub)
const saveBtn = (w: VueWrapper) => w.find('[data-testid="edit-saved-block-save"]')
const cancelBtn = (w: VueWrapper) => w.find('[data-testid="edit-saved-block-cancel"]')
const closes = (w: VueWrapper) => (w.emitted('update:open') ?? []).filter(e => e[0] === false).length
async function edit(w: VueWrapper, tree: LayoutTree | null) {
  inner(w).vm.$emit('update:modelValue', tree)
  await flushPromises()
}

describe('T7 — « Enregistrer »', () => {
  // covers: T7
  it('opens on the saved block, in its own editor, with its name', () => {
    const w = mountEditor()
    expect(inner(w).props('savedBlockId')).toBe('saved-block-1')
    expect(inner(w).props('modelValue')).toEqual(savedTree)
    expect(w.find('[data-testid="edit-saved-block-name"]').text()).toBe('Planning')
    expect(w.find('[data-modal]').attributes('data-modal')).toBe('Planning')
  })

  // covers: T7
  it('sends one PUT with the edited tree, refreshes the list and closes', async () => {
    const w = mountEditor()
    await edit(w, edited)
    expect(saveBtn(w).attributes('disabled')).toBeUndefined()
    await saveBtn(w).trigger('click')
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, opts] = fetchMock.mock.calls[0]!
    expect(url).toBe('/api/teams/team-1/crouton-layouts/saved-block-1')
    expect(opts.method).toBe('PUT')
    expect(opts.body.tree).toEqual(edited)
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(closes(w)).toBe(1)
    expect(toastAdd).not.toHaveBeenCalled()
  })

  // covers: T7
  it('a failed PUT shows the toast and keeps the editor open with the edits', async () => {
    fetchMock.mockRejectedValueOnce(new Error('403'))
    const w = mountEditor()
    await edit(w, edited)
    await saveBtn(w).trigger('click')
    await flushPromises()
    expect(toastAdd).toHaveBeenCalledWith(expect.objectContaining({ title: 'layout.saveBlock.error', color: 'error' }))
    expect(refresh).not.toHaveBeenCalled()
    expect(closes(w)).toBe(0)
    expect(inner(w).exists()).toBe(true)
    expect(inner(w).props('modelValue')).toEqual(edited)
    expect(saveBtn(w).attributes('disabled')).toBeUndefined()
  })

  // covers: T7
  it('is off with no change and with an empty box', async () => {
    const w = mountEditor()
    expect(saveBtn(w).attributes('disabled')).toBeDefined()
    await edit(w, null)
    expect(saveBtn(w).attributes('disabled')).toBeDefined()
    await saveBtn(w).trigger('click')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('T8 — « Annuler » asks before dropping a change', () => {
  // covers: T8
  it('with no change: closes at once and sends nothing', async () => {
    const w = mountEditor()
    await cancelBtn(w).trigger('click')
    await flushPromises()
    expect(asks).toBe(0)
    expect(closes(w)).toBe(1)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  // covers: T8
  it('Esc (the modal closing itself) asks the same way', async () => {
    const w = mountEditor()
    await edit(w, edited)
    answers = ['stay']
    w.findComponent(UModal).vm.$emit('update:open', false)
    await flushPromises()
    expect(asks).toBe(1)
    expect(closes(w)).toBe(0)
  })

  // covers: T8
  it('with a change: stay keeps it open; discard closes, sends nothing, and the next open starts from the saved block', async () => {
    const w = mountEditor()
    await edit(w, edited)

    answers = ['stay']
    await cancelBtn(w).trigger('click')
    await flushPromises()
    expect(asks).toBe(1)
    expect(closes(w)).toBe(0)
    expect(inner(w).props('modelValue')).toEqual(edited)

    answers = ['discard']
    await cancelBtn(w).trigger('click')
    await flushPromises()
    expect(asks).toBe(2)
    expect(closes(w)).toBe(1)
    expect(fetchMock).not.toHaveBeenCalled()

    // Open again: the saved block, not the discarded edit; nothing counts as changed.
    await w.setProps({ open: true })
    await flushPromises()
    expect(inner(w).props('modelValue')).toEqual(savedTree)
    expect(saveBtn(w).attributes('disabled')).toBeDefined()
    await cancelBtn(w).trigger('click')
    await flushPromises()
    expect(asks).toBe(2)
    expect(closes(w)).toBe(2)
  })

  // covers: T8
  it('after a discard and after a save nothing counts as changed (the page guard is off)', async () => {
    const add = vi.spyOn(window, 'addEventListener')
    const w = mountEditor()
    await edit(w, edited)
    expect(add.mock.calls.some(c => String(c[0]) === 'beforeunload')).toBe(true)
    // Discard while still open (the parent has not closed it yet): back to the start value.
    answers = ['discard']
    w.setProps({ 'onUpdate:open': () => {} })
    await cancelBtn(w).trigger('click')
    await flushPromises()
    expect(saveBtn(w).attributes('disabled')).toBeDefined()

    // A save: its tree becomes the start value.
    await edit(w, edited)
    await saveBtn(w).trigger('click')
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(saveBtn(w).attributes('disabled')).toBeDefined()
    add.mockRestore()
  })

  // covers: T8
  it('« save and continue » sends one PUT and closes', async () => {
    const w = mountEditor()
    await edit(w, edited)
    answers = ['save']
    await cancelBtn(w).trigger('click')
    await flushPromises()
    expect(asks).toBe(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]![1].body.tree).toEqual(edited)
    expect(w.props('open')).toBe(false)
  })
})
