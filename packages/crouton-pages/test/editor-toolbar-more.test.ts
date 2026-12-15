// @vitest-environment happy-dom
/**
 * #5196 — the page editor's one bar: back · page name · language · ⋯ · Save.
 *
 * Rules:
 * - The bar holds only back, the title, language, ⋯ and Save — no status/visibility
 *   dropdowns, no preview eye, no History icon, no ×.
 * - Back replaces the ×: with `showClose` it shows at every width and emits `close`;
 *   with only `showBack` it is phone-only (@lg:hidden) and emits `back`.
 * - ⋯ is a bottom sheet below `lg` (status ×3, visibility ×5, Preview, History, Open,
 *   Generate, Delete-asks-first) that closes after each action, and a dropdown menu
 *   from `lg` (status + visibility sub-menus, then the actions, then delete).
 *
 * Mounts the real Toolbar.vue (compiled here with vue/compiler-sfc, like
 * save-menu-history.test.ts); Nuxt UI children are stubbed. `isPhone` stands in for
 * `useBreakpoints(breakpointsTailwind).smaller('lg')`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import * as Vue from 'vue'
import { computed, defineComponent, h, ref } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse, compileScript } from 'vue/compiler-sfc'
import { transformWithEsbuild } from 'vite'

const isPhone = ref(false)

async function loadSfc(rel: string) {
  const filename = resolve(__dirname, rel)
  const { descriptor } = parse(readFileSync(filename, 'utf8'), { filename })
  const script = compileScript(descriptor, { id: rel, inlineTemplate: true })
  const { code } = await transformWithEsbuild(script.content, filename, { loader: 'ts', format: 'cjs' })
  const module = { exports: {} as any }
  const load = new Function('require', 'module', 'exports', code)
  load((id: string) => {
    if (id === 'vue') return Vue
    if (id === '@vueuse/core') return { useBreakpoints: () => ({ smaller: () => isPhone }), breakpointsTailwind: {} }
    throw new Error(`unexpected import ${id} in ${rel}`)
  }, module, module.exports)
  return module.exports.default
}

const Toolbar = await loadSfc('../app/components/Editor/Toolbar.vue')

const UButton = defineComponent({
  name: 'UButton',
  props: { icon: { type: String, default: undefined }, disabled: { type: Boolean, default: false } },
  emits: ['click'],
  setup(p, { slots, emit, attrs }) {
    return () => h('button', {
      ...attrs,
      'data-icon': p.icon,
      'disabled': p.disabled || undefined,
      'onClick': () => { if (!p.disabled) emit('click') }
    }, slots.default?.())
  }
})
// Renders every item and its children; `data-group` is the group index, `data-parent`
// the parent's label for a sub-menu child.
const childrenOf = (item: any): any[] => item.children || []
const renderItem = (item: any, gi: number, parent: string): any[] => [
  h('a', {
    'data-menu-item': '',
    'data-group': String(gi),
    'data-parent': parent,
    'data-icon': item.icon,
    'data-checked': String(Boolean(item.checked)),
    'data-disabled': String(Boolean(item.disabled)),
    'onClick': () => item.onSelect()
  }, item.label),
  ...childrenOf(item).flatMap(c => renderItem(c, gi, item.label))
]
const UDropdownMenu = defineComponent({
  name: 'UDropdownMenu',
  props: { items: { type: Array as () => any[][], default: () => [] } },
  setup(p, { slots }) {
    return () => h('div', { 'data-dropdown': '' }, [
      slots.default?.(),
      ...p.items.flatMap((group, gi) => group.flatMap((item: any) => renderItem(item, gi, '')))
    ])
  }
})
const UChip = defineComponent({
  name: 'UChip',
  props: { show: { type: Boolean, default: true } },
  setup(p, { slots, attrs }) {
    return () => h('div', { ...attrs, 'data-chip': '', 'data-show': String(p.show) }, slots.default?.())
  }
})
const UDrawer = defineComponent({
  name: 'UDrawer',
  props: { open: { type: Boolean, default: false }, title: { type: String, default: '' } },
  emits: ['update:open'],
  setup(p, { slots }) {
    return () => h('div', { 'data-drawer': '', 'data-open': String(p.open) }, p.open ? slots.body?.() : [])
  }
})
const passthrough = (name: string, attr: string) => defineComponent({
  name,
  setup(_p, { slots }) {
    return () => h('div', { [attr]: '' }, slots.default?.())
  }
})

const components = {
  UButton,
  UDropdownMenu,
  UChip,
  UDrawer,
  UFieldGroup: passthrough('UFieldGroup', 'data-field-group'),
  UIcon: passthrough('UIcon', 'data-uicon'),
  CroutonPagesEditorSaveSplitButton: passthrough('SaveSplitButton', 'data-split-button')
}

beforeEach(() => {
  vi.stubGlobal('useT', () => ({ t: (key: string) => key }))
  vi.stubGlobal('useCroutonApps', () => ({ hasApp: (id: string) => ['events'].includes(id) }))
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
})

const base = {
  action: 'update',
  title: 'Over ons',
  status: 'draft',
  visibility: 'public',
  isRegularPage: true,
  hasAi: true,
  isSaving: false,
  pageId: 'p1',
  publicUrl: 'https://example.com/over-ons',
  localeOptions: [{ value: 'fr', label: 'Français' }, { value: 'nl', label: 'Nederlands' }],
  editingLocale: 'fr'
}
const mountToolbar = (extra: Record<string, unknown> = {}) =>
  mount(Toolbar, { props: { ...base, ...extra }, global: { components } })

const drawerOpen = (w: ReturnType<typeof mountToolbar>) => w.find('[data-drawer]').attributes('data-open')
const tapMore = async (w: ReturnType<typeof mountToolbar>) => {
  await w.find('button[data-review="editor-more"]').trigger('click')
}

describe('editor toolbar bar (#5196)', () => {
  // covers: T1
  it('at phone width the bar holds only back, the title, language, ⋯ and Save', () => {
    isPhone.value = true
    const w = mountToolbar({ showBack: true })

    const icons = w.findAll('button').map(b => b.attributes('data-icon'))
    expect(icons).toEqual(['i-lucide-arrow-left', 'i-lucide-languages', 'i-lucide-ellipsis-vertical', 'i-lucide-save'])
    expect(w.find('[data-review="editor-title"]').text()).toBe('Over ons')
    expect(w.find('[data-review="editor-title"]').classes()).toContain('truncate')
    // no status / visibility / eye / History / ×
    expect(w.find('[data-icon="i-lucide-eye"]').exists()).toBe(false)
    expect(w.find('[data-icon="i-lucide-history"]').exists()).toBe(false)
    expect(w.find('[data-icon="i-lucide-x"]').exists()).toBe(false)
    expect(w.find('[data-icon="i-lucide-globe"]').exists()).toBe(false)
    // the only dropdown is the language menu
    expect(w.findAll('[data-dropdown]')).toHaveLength(1)
  })

  // covers: T5
  it('back emits close at every width when the host can close, and back otherwise (phone only)', async () => {
    isPhone.value = false
    const inline = mountToolbar({ showClose: true })
    const back = inline.find('button[data-review="editor-back"]')
    expect(back.classes()).not.toContain('@lg:hidden')
    await back.trigger('click')
    expect(inline.emitted('close')).toHaveLength(1)
    expect(inline.emitted('back')).toBeUndefined()
    expect(inline.find('[data-icon="i-lucide-x"]').exists()).toBe(false)

    const workspace = mountToolbar({ showBack: true })
    const wsBack = workspace.find('button[data-review="editor-back"]')
    expect(wsBack.classes()).toContain('@lg:hidden')
    await wsBack.trigger('click')
    expect(workspace.emitted('back')).toHaveLength(1)
    expect(workspace.emitted('close')).toBeUndefined()

    expect(mountToolbar().find('button[data-review="editor-back"]').exists()).toBe(false)
  })
})

describe('⋯ on a phone is a bottom sheet (#5196)', () => {
  // covers: T2
  it('tapping ⋯ opens a sheet with status ×3, visibility ×5, the actions and Delete; a status tap emits it', async () => {
    isPhone.value = true
    const w = mountToolbar()
    expect(drawerOpen(w)).toBe('false')
    await tapMore(w)
    expect(drawerOpen(w)).toBe('true')

    for (const s of ['draft', 'published', 'archived']) {
      expect(w.find(`[data-review="editor-more-status-${s}"]`).exists()).toBe(true)
    }
    for (const v of ['public', 'members', 'admin', 'scoped', 'hidden']) {
      expect(w.find(`[data-review="editor-more-visibility-${v}"]`).exists()).toBe(true)
    }
    for (const k of ['preview', 'history', 'open', 'generate', 'delete']) {
      expect(w.find(`[data-review="editor-more-${k}"]`).exists(), k).toBe(true)
    }
    // Open is disabled unless published
    expect(w.find('[data-review="editor-more-open"]').attributes('disabled')).toBeDefined()

    await w.find('[data-review="editor-more-status-published"]').trigger('click')
    expect(w.emitted('update:status')).toEqual([['published']])
  })

  it('Generate only with AI on a regular page; Open enabled once published', async () => {
    isPhone.value = true
    const w = mountToolbar({ hasAi: false, status: 'published' })
    await tapMore(w)
    expect(w.find('[data-review="editor-more-generate"]').exists()).toBe(false)
    expect(w.find('[data-review="editor-more-open"]').attributes('disabled')).toBeUndefined()
  })

  // covers: T3
  it('Delete emits nothing on the first tap; only the confirm emits delete', async () => {
    isPhone.value = true
    const w = mountToolbar()
    await tapMore(w)
    expect(w.find('[data-review="editor-more-delete-confirm"]').exists()).toBe(false)
    await w.find('[data-review="editor-more-delete"]').trigger('click')
    expect(w.emitted('delete')).toBeUndefined()
    await w.find('[data-review="editor-more-delete-confirm"]').trigger('click')
    expect(w.emitted('delete')).toHaveLength(1)
  })

  // covers: T8
  it('the sheet closes after every action and stays open on the first Delete tap', async () => {
    isPhone.value = true
    const w = mountToolbar()

    await tapMore(w)
    await w.find('[data-review="editor-more-status-archived"]').trigger('click')
    expect(drawerOpen(w)).toBe('false')

    await tapMore(w)
    await w.find('[data-review="editor-more-visibility-scoped"]').trigger('click')
    expect(w.emitted('update:visibility')).toEqual([['scoped']])
    expect(drawerOpen(w)).toBe('false')

    await tapMore(w)
    await w.find('[data-review="editor-more-preview"]').trigger('click')
    expect(w.emitted('show-preview')).toHaveLength(1)
    expect(drawerOpen(w)).toBe('false')

    await tapMore(w)
    await w.find('[data-review="editor-more-delete"]').trigger('click')
    expect(drawerOpen(w)).toBe('true')
    await w.find('[data-review="editor-more-delete-confirm"]').trigger('click')
    expect(w.emitted('delete')).toHaveLength(1)
    expect(drawerOpen(w)).toBe('false')

    // the "sure?" step resets once the sheet closes
    await tapMore(w)
    expect(w.find('[data-review="editor-more-delete-confirm"]').exists()).toBe(false)
  })
})

describe('⋯ from lg is a dropdown menu (#5196)', () => {
  // covers: T4
  it('holds status + visibility sub-menus, then preview/history/open/generate, then delete; no drawer', async () => {
    isPhone.value = false
    const w = mountToolbar()
    expect(w.find('[data-drawer]').exists()).toBe(false)

    const menu = w.findAll('[data-dropdown]').find(d => d.find('button[data-review="editor-more"]').exists())!
    const items = menu.findAll('[data-menu-item]')
    const g0 = items.filter(i => i.attributes('data-group') === '0')
    const g1 = items.filter(i => i.attributes('data-group') === '1')
    const g2 = items.filter(i => i.attributes('data-group') === '2')

    // group 0: the two parents (current status, current visibility) and their children
    const parents = g0.filter(i => i.attributes('data-parent') === '')
    expect(parents.map(p => p.text())).toEqual(['pages.status.draft', 'pages.visibility.public'])
    expect(g0.filter(i => i.attributes('data-parent') === 'pages.status.draft').map(i => i.text()))
      .toEqual(['pages.status.draft', 'pages.status.published', 'pages.status.archived'])
    expect(g0.filter(i => i.attributes('data-parent') === 'pages.visibility.public')).toHaveLength(5)

    expect(g1.map(i => i.attributes('data-icon')))
      .toEqual(['i-lucide-eye', 'i-lucide-history', 'i-lucide-external-link', 'i-lucide-sparkles'])
    expect(g2.filter(i => i.attributes('data-parent') === '').map(i => i.text())).toEqual(['common.delete'])

    const published = g0.find(i => i.attributes('data-parent') === 'pages.status.draft' && i.text() === 'pages.status.published')!
    await published.trigger('click')
    expect(w.emitted('update:status')).toEqual([['published']])

    await g1[0]!.trigger('click')
    expect(w.emitted('show-preview')).toHaveLength(1)
  })
})

describe('Save carries the dot (#5196)', () => {
  // covers: T6
  it('with Activité and unsaved, the one editor-not-saved chip wraps the Save submit', () => {
    isPhone.value = true
    const w = mountToolbar({ unsaved: true })
    const dots = w.findAll('[data-review="editor-not-saved"]')
    expect(dots).toHaveLength(1)
    expect(dots[0]!.attributes('data-show')).toBe('true')
    expect(dots[0]!.find('button[type="submit"]').exists()).toBe(true)
  })
})
