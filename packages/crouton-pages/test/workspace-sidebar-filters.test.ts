// @vitest-environment happy-dom
/**
 * #5242 — the pages list Filters panel: per-option counts, the result line, kept pages
 * under a filtered-out parent, no moves while a filter is changed, and the filtered
 * empty state. Mounts the real Workspace/Sidebar.vue (with the real useReorderMode);
 * Nuxt UI / crouton-core components and the data composables are small stubs.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { Suspense, computed, defineComponent, h, nextTick, readonly, ref, toRaw, type Ref } from 'vue'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileScript, parse } from 'vue/compiler-sfc'
import { useReorderMode as realUseReorderMode } from '../app/composables/useReorderMode'

// vitest.config.ts stubs every .vue outside its MOUNTED_VUE list, so compile the real
// Sidebar.vue here (script + inline template) into a cached .ts module and import that.
async function loadRealSfc(rel: string) {
  const here = dirname(fileURLToPath(import.meta.url))
  const file = resolve(here, rel)
  const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: file })
  const { content } = compileScript(descriptor, { id: 'sidebar-5242', inlineTemplate: true })
  // relative imports point back at the source folder; .vue ones stay stubbed by the config
  const code = content.replace(/from '(\.{1,2}\/[^']+)'/g, (_m, p: string) => `from '${resolve(dirname(file), p)}'`)
  const out = resolve(here, '../node_modules/.cache/sfc-5242/Sidebar.ts')
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, code)
  return (await import(/* @vite-ignore */ out)).default
}

const Sidebar = await loadRealSfc('../app/components/Workspace/Sidebar.vue')

// ── data + composable stubs ─────────────────────────────────────────────
const pagesList = ref<any[]>([])
const moveNode = vi.fn(async () => {})
const reorderSiblings = vi.fn(async () => {})
const refresh = vi.fn(async () => {})
const notify = { warning: vi.fn(), add: vi.fn(), error: vi.fn(), success: vi.fn(), info: vi.fn() }
// #5891 usePagesUnsaved stub: `refreshUnsaved` is a different mock from the list's `refresh`
const refreshUnsaved = vi.fn(async () => {})
const unsavedList = ref<string[]>([])
const resetTick = ref(0)
const ghost = ref<any>(null)
const mounted: Array<{ unmount: () => void }> = []
let reorder: ReturnType<typeof realUseReorderMode>

const page = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  title: id,
  status: 'published',
  visibility: 'public',
  parentId: null,
  order: 0,
  translations: { nl: { title: id } },
  ...extra
})

beforeEach(() => {
  pagesList.value = []
  moveNode.mockClear()
  reorderSiblings.mockClear()
  refresh.mockClear()
  refreshUnsaved.mockClear()
  unsavedList.value = []
  resetTick.value = 0
  ghost.value = null
  Object.values(notify).forEach(fn => fn.mockClear())
  treeMounts = 0
  // the real useReorderMode leans on Nuxt's auto-imported vue helpers
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('readonly', readonly)
  vi.stubGlobal('toRaw', toRaw)
  vi.stubGlobal('useT', () => ({
    t: (key: string, params?: Record<string, unknown>) => params ? `${key} ${JSON.stringify(params)}` : key
  }))
  vi.stubGlobal('useI18n', () => ({ locale: ref('nl'), locales: ref([{ code: 'nl' }, { code: 'fr' }]) }))
  vi.stubGlobal('useLocalizedSlug', () => ({ getSlugForLocale: () => '' }))
  vi.stubGlobal('useGhostPage', () => ({ ghost }))
  vi.stubGlobal('usePagesUnsaved', () => ({
    unsavedIds: computed(() => new Set(unsavedList.value)),
    resetTick,
    refresh: refreshUnsaved
  }))
  vi.stubGlobal('useTreeDrag', () => ({ setExpanded: vi.fn() }))
  vi.stubGlobal('useCollectionQuery', async () => ({ items: pagesList, pending: ref(false), refresh }))
  vi.stubGlobal('useTreeMutation', () => ({ moveNode, reorderSiblings }))
  vi.stubGlobal('useReorderMode', () => (reorder = realUseReorderMode()))
  vi.stubGlobal('useNotify', () => notify)
})

// ── component stubs ─────────────────────────────────────────────────────
const passthrough = (name: string, tag = 'div') => defineComponent({
  name,
  setup: (_p, { slots }) => () => h(tag, slots.default?.())
})
const UIcon = defineComponent({ name: 'UIcon', props: { name: String }, setup: p => () => h('i', { 'data-icon': p.name }) })
const UButton = defineComponent({
  name: 'UButton',
  props: { label: String, disabled: Boolean },
  setup: (p, { slots }) => () => h('button', { disabled: p.disabled }, slots.default?.() ?? p.label)
})
const UInput = defineComponent({
  name: 'UInput',
  props: { modelValue: String },
  emits: ['update:modelValue'],
  setup: p => () => h('input', { value: p.modelValue })
})
const USelect = defineComponent({
  name: 'USelect',
  props: { modelValue: String, items: Array },
  emits: ['update:modelValue'],
  setup: () => () => h('select')
})
const UCheckboxGroup = defineComponent({
  name: 'UCheckboxGroup',
  props: { modelValue: { type: Array, default: () => [] }, items: { type: Array, default: () => [] }, legend: String },
  emits: ['update:modelValue'],
  setup(p, { emit, slots }) {
    return () => h('fieldset', (p.items as any[]).map(item => h('label', { 'data-option': item.value }, [
      h('input', {
        'type': 'checkbox',
        'checked': (p.modelValue as string[]).includes(item.value),
        'data-check': item.value,
        'onChange': () => {
          const cur = p.modelValue as string[]
          emit('update:modelValue', cur.includes(item.value) ? cur.filter(v => v !== item.value) : [...cur, item.value])
        }
      }),
      slots.label ? slots.label({ item }) : item.label
    ])))
  }
})
const CroutonFilterButton = defineComponent({
  name: 'CroutonFilterButton',
  props: { activeCount: Number },
  setup: (_p, { slots }) => () => h('div', { 'data-filters': '' }, [slots.default?.(), slots.actions?.()])
})
let treeMounts = 0
const renderNodes = (items: any[]): any[] => items.map(i =>
  h('div', { 'data-node': i.id, 'data-unsaved': i._unsavedText ? '' : undefined }, renderNodes(i.children ?? [])))
const CroutonTreeView = defineComponent({
  name: 'CroutonTreeView',
  props: { items: { type: Array, default: () => [] } },
  emits: ['move', 'select', 'create', 'create-sibling'],
  setup(p) {
    treeMounts++
    return () => h('div', { 'data-tree': '' }, renderNodes(p.items as any[]))
  }
})

// #5891: renders the archived section's body too (the plain stub shows only the default slot)
const UAccordionOpen = defineComponent({
  name: 'UAccordion',
  setup: (_p, { slots }) => () => h('div', { 'data-accordion': '' }, [slots.default?.(), slots['archived-body']?.()])
})

async function mountSidebar(selected?: Ref<string | null>, opts: { openAccordion?: boolean } = {}) {
  const Host = defineComponent({
    render: () => h(Suspense, null, { default: () => h(Sidebar, { modelValue: selected?.value ?? null }) })
  })
  const wrapper = mount(Host, {
    global: {
      components: {
        UIcon, UButton, UInput, USelect, UCheckboxGroup, CroutonFilterButton, CroutonTreeView,
        UTooltip: passthrough('UTooltip', 'span'),
        USkeleton: passthrough('USkeleton'),
        UAccordion: opts.openAccordion ? UAccordionOpen : passthrough('UAccordion'),
        UBadge: passthrough('UBadge', 'span')
      }
    }
  })
  mounted.push(wrapper)
  await flushPromises()
  return wrapper
}

const count = (w: any, group: 'status' | 'visibility', key: string) =>
  w.find(`[data-${group}-row="${key}"] [data-count]`).text()
const resultLine = (w: any) => w.find('[data-result-line]').text()
const roots = (w: any) => w.findAll('[data-tree] > [data-node]').map((n: any) => n.attributes('data-node'))
async function untick(w: any, key: string) {
  await w.find(`[data-check="${key}"]`).trigger('change')
  await flushPromises()
}

describe('#5242 Filters panel — counts and result line', () => {
  // covers: T2
  it('unticking Concept changes neither the Gepubliceerd nor the Openbaar count', async () => {
    pagesList.value = [page('d', { status: 'draft' }), page('p')]
    const w = await mountSidebar()
    expect(count(w, 'status', 'draft')).toBe('1')
    expect(count(w, 'status', 'published')).toBe('1')
    expect(count(w, 'visibility', 'public')).toBe('2')
    expect(w.find('[data-visibility-row="scoped"] [data-icon]').attributes('data-icon')).toBe('i-lucide-key-round')

    await untick(w, 'draft')
    expect(count(w, 'status', 'published')).toBe('1')
    expect(count(w, 'status', 'draft')).toBe('1')
    expect(count(w, 'visibility', 'public')).toBe('2')
    expect(w.find('[data-status-row="draft"]').classes()).toContain('line-through')
    expect(w.find('[data-status-row="published"]').classes()).not.toContain('line-through')
  })

  // covers: T2
  it('the result line reads 1 of 2 with one page filtered out, and ignores the search', async () => {
    pagesList.value = [page('d', { status: 'draft' }), page('p'), page('a', { status: 'archived' })]
    const w = await mountSidebar()
    expect(resultLine(w)).toBe('pages.sidebar.resultLine {"shown":2,"total":2}')

    await untick(w, 'draft')
    expect(resultLine(w)).toBe('pages.sidebar.resultLine {"shown":1,"total":2}')

    w.findComponent(UInput).vm.$emit('update:modelValue', 'zzz-no-match')
    await flushPromises()
    expect(resultLine(w)).toBe('pages.sidebar.resultLine {"shown":1,"total":2}')
  })
})

describe('#5242 a kept page under a filtered-out parent', () => {
  // covers: T3
  it('an nl child under an fr-only parent shows at the top level with Language = nl', async () => {
    pagesList.value = [
      page('par', { translations: { fr: { title: 'asdfasdfasdf' } } }),
      page('c', { parentId: 'par', translations: { nl: { title: 'Orchestrator test' } } })
    ]
    const w = await mountSidebar()
    // no filter changed: nested exactly as before
    expect(roots(w)).toEqual(['par'])
    expect(w.find('[data-node="par"] > [data-node="c"]').exists()).toBe(true)

    w.findComponent(USelect).vm.$emit('update:modelValue', 'nl')
    await flushPromises()
    expect(roots(w)).toEqual(['c'])
  })
})

describe('#5242 no moving pages while a filter is changed', () => {
  // covers: T4
  it('with a filter changed a drop never calls moveNode, warns once and redraws from the page data', async () => {
    pagesList.value = [page('p1', { order: 0 }), page('p2', { order: 1 }), page('d', { status: 'draft', order: 2 })]
    const w = await mountSidebar()
    await untick(w, 'draft')
    const before = treeMounts
    expect(roots(w)).toEqual(['p1', 'p2'])

    w.findComponent(CroutonTreeView).vm.$emit('move', 'p2', null, 0)
    await flushPromises()

    expect(moveNode).not.toHaveBeenCalled()
    expect(notify.warning).toHaveBeenCalledTimes(1)
    expect(notify.warning).toHaveBeenCalledWith('pages.sidebar.clearFiltersToMove')
    expect(treeMounts).toBe(before + 1)
    expect(roots(w)).toEqual(['p1', 'p2'])
  })

  // covers: T4
  it('with no filter changed a drop calls moveNode as today', async () => {
    pagesList.value = [page('p1', { order: 0 }), page('p2', { order: 1 })]
    const w = await mountSidebar()
    w.findComponent(CroutonTreeView).vm.$emit('move', 'p2', null, 0)
    await flushPromises()
    expect(moveNode).toHaveBeenCalledWith('p2', null, 0)
    expect(notify.warning).not.toHaveBeenCalled()
  })

  // covers: T5
  it('reorder mode on + a filter changed: a drop leaves changeCount at 0', async () => {
    pagesList.value = [page('p1', { order: 0 }), page('p2', { order: 1 }), page('d', { status: 'draft', order: 2 })]
    const w = await mountSidebar()
    await w.find('[data-reorder-toggle]').trigger('click')
    await flushPromises()
    expect(reorder.isActive.value).toBe(true)

    await untick(w, 'draft')
    // already in reorder mode: the toggle stays usable so it can be switched off
    expect(w.find('[data-reorder-toggle]').attributes('disabled')).toBeUndefined()
    w.findComponent(CroutonTreeView).vm.$emit('move', 'p2', null, 0)
    await flushPromises()
    expect(reorder.changeCount.value).toBe(0)
    expect(moveNode).not.toHaveBeenCalled()
  })

  // covers: T5
  it('reorder off + a filter changed: the reorder button is disabled', async () => {
    pagesList.value = [page('p1'), page('d', { status: 'draft' })]
    const w = await mountSidebar()
    expect(w.find('[data-reorder-toggle]').attributes('disabled')).toBeUndefined()
    await untick(w, 'draft')
    expect(w.find('[data-reorder-toggle]').attributes('disabled')).toBeDefined()
  })
})

describe('#5242 empty states', () => {
  // covers: T6
  it('pages exist and every status is unticked → filtered empty state; Filters wissen brings both back', async () => {
    pagesList.value = [page('d', { status: 'draft' }), page('p')]
    const w = await mountSidebar()
    await untick(w, 'draft')
    await untick(w, 'published')

    expect(w.find('[data-filter-empty]').text()).toContain('pages.sidebar.noFilterMatch')
    expect(w.find('[data-pages-empty]').exists()).toBe(false)
    expect(w.find('[data-create-first]').exists()).toBe(false)

    await w.find('[data-clear-filters]').trigger('click')
    await flushPromises()
    expect(w.find('[data-filter-empty]').exists()).toBe(false)
    expect(roots(w).sort()).toEqual(['d', 'p'])
  })

  // covers: T6
  it('no pages at all → the old empty state with the create button', async () => {
    pagesList.value = []
    const w = await mountSidebar()
    expect(w.find('[data-pages-empty]').text()).toContain('pages.empty')
    expect(w.find('[data-create-first]').exists()).toBe(true)
    expect(w.find('[data-filter-empty]').exists()).toBe(false)
  })
})

describe('#5891 pages with unsaved live text', () => {
  // earlier tests leave their Sidebars mounted on the same shared refs; start from none
  beforeEach(() => { mounted.splice(0).forEach(w => w.unmount()) })
  afterEach(() => { vi.useRealTimers() })

  // covers: T8
  it('asks once on mount, then once per 1.5 s burst of page/selection/reset changes, never reloading the list', async () => {
    pagesList.value = [page('a'), page('b')]
    const selected = ref<string | null>(null)
    await mountSidebar(selected)
    expect(refreshUnsaved).toHaveBeenCalledTimes(1)
    expect(refresh).not.toHaveBeenCalled()

    // timers faked after mount: the debounce timer starts only on a change
    vi.useFakeTimers()
    pagesList.value = [...pagesList.value, page('c')]
    await nextTick()
    vi.advanceTimersByTime(500)
    selected.value = 'a'
    await nextTick()
    vi.advanceTimersByTime(500)
    resetTick.value++
    await nextTick()

    vi.advanceTimersByTime(1499)
    expect(refreshUnsaved).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(refreshUnsaved).toHaveBeenCalledTimes(2)
    expect(refresh).not.toHaveBeenCalled()
  })

  // covers: T8
  it('flags exactly the named rows, live and archived, also in search results — never the ghost, never the page data', async () => {
    pagesList.value = [page('a'), page('b'), page('x', { status: 'archived' })]
    ghost.value = { id: '__ghost__', parentId: null, title: 'New', slug: '', status: 'draft', order: Infinity, _ghost: true }
    unsavedList.value = ['a', 'x', '__ghost__']
    const w = await mountSidebar(undefined, { openAccordion: true })

    expect(w.find('[data-node="a"][data-unsaved]').exists()).toBe(true)
    expect(w.find('[data-node="x"][data-unsaved]').exists()).toBe(true)
    expect(w.find('[data-node="b"][data-unsaved]').exists()).toBe(false)
    expect(w.find('[data-node="__ghost__"]').exists()).toBe(true)
    expect(w.find('[data-node="__ghost__"][data-unsaved]').exists()).toBe(false)

    w.findComponent(UInput).vm.$emit('update:modelValue', 'a')
    await flushPromises()
    expect(w.find('[data-node="a"][data-unsaved]').exists()).toBe(true)

    expect(pagesList.value[0]._unsavedText).toBeUndefined()
    expect(pagesList.value[2]._unsavedText).toBeUndefined()
  })
})
