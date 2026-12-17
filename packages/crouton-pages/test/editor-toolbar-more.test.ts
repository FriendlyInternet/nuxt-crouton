// @vitest-environment happy-dom
/**
 * #5196, #5416 — the page editor's one bar:
 *   back · page name · language · Ouvrir · ⋯ (status + visibility marks) · Save.
 *
 * Rules:
 * - The bar holds back, the title, language, « Ouvrir », ⋯ and Save — no status/visibility
 *   dropdowns, no preview eye, no History icon, no ×.
 * - The ⋯ button always shows the page's current status (below @md the pages list's own
 *   mark, CroutonPagesStatusMark; a word from @md) and visibility icon, and its aria-label reads `More · <status> · <visibility>`
 *   (#5416, owner option B, 17 Dec).
 * - « Ouvrir » is its own button (not in create mode, disabled for archived pages), no
 *   longer an item inside ⋯ (#5416).
 * - Back replaces the ×: with `showClose` it shows at every width and emits `close`;
 *   with only `showBack` it is phone-only (@lg:hidden) and emits `back`.
 * - ⋯ is a bottom sheet below `lg` (status ×3, visibility ×5, Preview, History,
 *   Generate, Delete-asks-first), and a dropdown menu from `lg` (status + visibility
 *   sub-menus, then the actions, then delete).
 * - In the sheet, status and visibility update in place (the sheet stays open), with a
 *   status line that follows the choice and a grey line under each visibility option;
 *   History and Preview open inside it as a second screen with ← back to the menu;
 *   Generate / Delete close it.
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
// The sheet's menu screen is its own component (fallow template complexity); mount the real one.
const MoreSheetMenu = await loadSfc('../app/components/Editor/MoreSheetMenu.vue')
// The ⋯ button's status mark below @md is the pages list's own mark (#5416); mount the real one.
const StatusMark = await loadSfc('../app/components/StatusMark.vue')

const UButton = defineComponent({
  name: 'UButton',
  props: {
    icon: { type: String, default: undefined },
    trailingIcon: { type: String, default: undefined },
    disabled: { type: Boolean, default: false }
  },
  emits: ['click'],
  setup(p, { slots, emit, attrs }) {
    return () => h('button', {
      ...attrs,
      'data-icon': p.icon,
      'data-trailing-icon': p.trailingIcon,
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
const UBadge = defineComponent({
  name: 'UBadge',
  setup(_p, { slots, attrs }) {
    return () => h('span', { ...attrs, 'data-badge': '' }, slots.default?.())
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
  UBadge,
  UDrawer,
  UFieldGroup: passthrough('UFieldGroup', 'data-field-group'),
  UIcon: passthrough('UIcon', 'data-uicon'),
  CroutonPagesEditorSaveSplitButton: passthrough('SaveSplitButton', 'data-split-button'),
  CroutonPagesEditorMoreSheetMenu: MoreSheetMenu,
  CroutonPagesStatusMark: StatusMark,
  UTooltip: passthrough('UTooltip', 'data-tooltip')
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
const mountToolbar = (extra: Record<string, unknown> = {}, slots: Record<string, () => any> = {}) =>
  mount(Toolbar, { props: { ...base, ...extra }, slots, global: { components } })
// The editor's #history / #preview fills, as Workspace/Editor.vue passes them
const panelSlots = {
  history: () => h('div', { 'data-test-history': '' }, 'history list'),
  preview: () => h('div', { 'data-test-preview': '' }, 'preview frame')
}

const drawerOpen = (w: ReturnType<typeof mountToolbar>) => w.find('[data-drawer]').attributes('data-open')
const tapMore = async (w: ReturnType<typeof mountToolbar>) => {
  await w.find('button[data-review="editor-more"]').trigger('click')
}

const moreButton = (w: ReturnType<typeof mountToolbar>) => w.find('button[data-review="editor-more"]')
const statusChip = (w: ReturnType<typeof mountToolbar>) => moreButton(w).find('[data-review="editor-status-mark"] [data-status-dot]')
const statusBadge = (w: ReturnType<typeof mountToolbar>) => moreButton(w).find('[data-review="editor-status-mark"] [data-badge]')
const visibilityMark = (w: ReturnType<typeof mountToolbar>) => moreButton(w).find('[data-review="editor-visibility-mark"]')
const markVisibility = (w: ReturnType<typeof mountToolbar>) => moreButton(w).find('[data-review="editor-status-mark"] [data-visibility-mark]')

describe('⋯ shows the current status and visibility (#5416)', () => {
  // covers: T1
  it.each([true, false])('draft/public: the list\'s warning dot + badge, the globe, ⋯ trailing and the full aria-label (phone=%s)', (phone) => {
    isPhone.value = phone
    const w = mountToolbar()
    const more = moreButton(w)
    expect(more.exists()).toBe(true)
    expect(more.find('[data-review="editor-status-mark"]').exists()).toBe(true)

    // below @md: the pages list's own mark (8px dot + visibility icon), no tooltips
    const mark = more.find('[data-review="editor-status-mark"] > span')
    expect(mark.classes()).toContain('@md:hidden')
    expect(mark.find('[data-tooltip]').exists()).toBe(false)
    const chip = statusChip(w)
    expect(chip.element.tagName).toBe('SPAN')
    expect(chip.attributes('data-status')).toBe('draft')
    expect(chip.classes()).toEqual(expect.arrayContaining(['rounded-full', 'size-2', 'bg-warning']))
    expect(markVisibility(w).attributes('name')).toBe('i-lucide-globe')
    expect(markVisibility(w).classes()).toEqual(expect.arrayContaining(['size-3.5', 'text-muted']))
    const badge = statusBadge(w)
    expect(badge.attributes('color')).toBe('warning')
    expect(badge.classes()).toEqual(expect.arrayContaining(['hidden', '@md:inline-flex']))
    expect(badge.text()).toBe('pages.status.draft')

    // from @md: the badge word + the visibility icon
    expect(visibilityMark(w).attributes('name')).toBe('i-lucide-globe')
    expect(visibilityMark(w).classes()).toEqual(expect.arrayContaining(['hidden', '@md:inline-block']))
    expect(more.attributes('data-trailing-icon')).toBe('i-lucide-ellipsis-vertical')
    expect(more.attributes('data-icon')).toBeUndefined()
    expect(more.attributes('aria-label')).toBe('common.more · pages.status.draft · pages.visibility.public')
  })

  // covers: T2
  it('at phone width, tapping the marked ⋯ opens the same sheet', async () => {
    isPhone.value = true
    const w = mountToolbar()
    expect(moreButton(w).find('[data-review="editor-status-mark"]').exists()).toBe(true)
    await moreButton(w).trigger('click')
    expect(drawerOpen(w)).toBe('true')
    for (const s of ['draft', 'published', 'archived']) {
      expect(w.find(`[data-review="editor-more-status-${s}"]`).exists()).toBe(true)
    }
    for (const v of ['public', 'members', 'admin', 'scoped', 'hidden']) {
      expect(w.find(`[data-review="editor-more-visibility-${v}"]`).exists()).toBe(true)
    }
    expect(w.find('[data-review="editor-more-preview"]').exists()).toBe(true)
    expect(w.find('[data-review="editor-more-history"]').exists()).toBe(true)
  })

  // covers: T3
  it('« Ouvrir » is its own bar button: opens the page, disabled when archived, gone from ⋯', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    try {
      isPhone.value = true
      const w = mountToolbar()
      const btn = w.find('button[data-review="editor-open"]')
      expect(btn.exists()).toBe(true)
      expect(btn.attributes('data-icon')).toBe('i-lucide-external-link')
      expect(btn.attributes('aria-label')).toBe('pages.editor.open')
      expect(w.find('[data-drawer] [data-review="editor-open"]').exists()).toBe(false)
      await btn.trigger('click')
      expect(open).toHaveBeenCalledWith('https://example.com/over-ons', '_blank', 'noopener')

      await tapMore(w)
      expect(w.find('[data-review="editor-more-open"]').exists()).toBe(false)

      const archived = mountToolbar({ status: 'archived' })
      expect(archived.find('button[data-review="editor-open"]').attributes('disabled')).toBeDefined()

      isPhone.value = false
      const laptop = mountToolbar()
      const menu = laptop.findAll('[data-dropdown]').find(d => d.find('button[data-review="editor-more"]').exists())!
      expect(menu.find('[data-review="editor-open"]').exists()).toBe(false)
      const g1 = menu.findAll('[data-menu-item]').filter(i => i.attributes('data-group') === '1')
      expect(g1.map(i => i.attributes('data-icon'))).not.toContain('i-lucide-external-link')
      expect(laptop.find('button[data-review="editor-open"]').exists()).toBe(true)
    } finally {
      open.mockRestore()
    }
  })

  // covers: T4
  it('create mode shows the draft mark and no « Ouvrir »', () => {
    isPhone.value = true
    const w = mountToolbar({ action: 'create', status: 'draft', publicUrl: null, pageId: null })
    expect(statusChip(w).attributes('data-status')).toBe('draft')
    expect(w.find('[data-review="editor-open"]').exists()).toBe(false)
  })

  // covers: T5
  it('the marks follow the status and visibility props as they change', async () => {
    isPhone.value = true
    const w = mountToolbar({
      status: 'published',
      visibility: 'members',
      'onUpdate:status': (s: string) => w.setProps({ status: s })
    })
    expect(statusChip(w).attributes('data-status')).toBe('published')
    expect(statusBadge(w).attributes('color')).toBe('success')
    expect(statusBadge(w).text()).toBe('pages.status.published')
    expect(visibilityMark(w).attributes('name')).toBe('i-lucide-users')
    expect(markVisibility(w).attributes('name')).toBe('i-lucide-users')
    expect(moreButton(w).attributes('aria-label')).toBe('common.more · pages.status.published · pages.visibility.members')

    await w.setProps({ status: 'archived', visibility: 'hidden' })
    expect(statusChip(w).attributes('data-status')).toBe('archived')
    expect(statusBadge(w).attributes('color')).toBe('error')
    expect(statusBadge(w).text()).toBe('pages.status.archived')
    expect(visibilityMark(w).attributes('name')).toBe('i-lucide-eye-off')
    expect(markVisibility(w).attributes('name')).toBe('i-lucide-eye-off')
    expect(moreButton(w).attributes('aria-label')).toBe('common.more · pages.status.archived · pages.visibility.hidden')

    await tapMore(w)
    await w.find('[data-review="editor-more-status-draft"]').trigger('click')
    expect(statusChip(w).attributes('data-status')).toBe('draft')
  })
})

describe('editor toolbar bar (#5196)', () => {
  it('at phone width the bar holds back, the title, language, Ouvrir, ⋯ (with its marks) and Save', () => {
    isPhone.value = true
    const w = mountToolbar({ showBack: true })

    const icons = w.findAll('button').map(b => b.attributes('data-icon'))
    // ⋯ has no leading icon: its marks come first, then the trailing ⋯
    expect(icons).toEqual(['i-lucide-arrow-left', 'i-lucide-languages', 'i-lucide-external-link', undefined, 'i-lucide-save'])
    expect(moreButton(w).attributes('data-trailing-icon')).toBe('i-lucide-ellipsis-vertical')
    expect(w.find('[data-review="editor-title"]').text()).toBe('Over ons')
    expect(w.find('[data-review="editor-title"]').classes()).toContain('truncate')
    // no status / visibility / eye / History / ×
    expect(w.find('[data-icon="i-lucide-eye"]').exists()).toBe(false)
    expect(w.find('[data-icon="i-lucide-history"]').exists()).toBe(false)
    expect(w.find('[data-icon="i-lucide-x"]').exists()).toBe(false)
    // status and visibility show only as marks inside ⋯ (#5416)
    expect(moreButton(w).find('[data-review="editor-status-mark"]').exists()).toBe(true)
    expect(moreButton(w).find('[name="i-lucide-globe"]').exists()).toBe(true)
    // the only dropdown is the language menu
    expect(w.findAll('[data-dropdown]')).toHaveLength(1)
  })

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
    for (const k of ['preview', 'history', 'generate', 'delete']) {
      expect(w.find(`[data-review="editor-more-${k}"]`).exists(), k).toBe(true)
    }

    await w.find('[data-review="editor-more-status-published"]').trigger('click')
    expect(w.emitted('update:status')).toEqual([['published']])
  })

  it('Generate only with AI on a regular page; Open enabled once published', async () => {
    isPhone.value = true
    const w = mountToolbar({ hasAi: false, status: 'published' })
    await tapMore(w)
    expect(w.find('[data-review="editor-more-generate"]').exists()).toBe(false)
    // Open (now its own bar button, #5416) is enabled on a draft and once published
    expect(w.find('button[data-review="editor-open"]').attributes('disabled')).toBeUndefined()
    expect(mountToolbar({ status: 'draft' }).find('button[data-review="editor-open"]').attributes('disabled')).toBeUndefined()
  })

  it('Open is disabled on an archived page (#5383)', () => {
    isPhone.value = true
    const w = mountToolbar({ status: 'archived' })
    expect(w.find('button[data-review="editor-open"]').attributes('disabled')).toBeDefined()
  })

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

  it('the sheet closes after every action and stays open on the first Delete tap', async () => {
    isPhone.value = true
    const w = mountToolbar({ status: 'published' })

    await tapMore(w)
    await w.find('[data-review="editor-more-generate"]').trigger('click')
    expect(w.emitted('show-ai-generator')).toHaveLength(1)
    expect(drawerOpen(w)).toBe('false')

    // no #preview slot from the host: Preview falls back to the emit and closes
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

describe('the phone sheet explains and stays put (#5196 revision)', () => {
  it('choosing a status or a visibility leaves the sheet open', async () => {
    isPhone.value = true
    const w = mountToolbar()
    await tapMore(w)

    await w.find('[data-review="editor-more-status-archived"]').trigger('click')
    expect(w.emitted('update:status')).toEqual([['archived']])
    expect(drawerOpen(w)).toBe('true')

    await w.find('[data-review="editor-more-visibility-scoped"]').trigger('click')
    expect(w.emitted('update:visibility')).toEqual([['scoped']])
    expect(drawerOpen(w)).toBe('true')
  })

  it('the status line follows the choice', async () => {
    isPhone.value = true
    const w = mountToolbar({
      'onUpdate:status': (s: string) => w.setProps({ status: s })
    })
    await tapMore(w)
    const hint = () => w.find('[data-review="editor-more-status-hint"]').text()
    expect(hint()).toBe('pages.statusHint.draft')

    await w.find('[data-review="editor-more-status-published"]').trigger('click')
    expect(hint()).toBe('pages.statusHint.published')
    await w.find('[data-review="editor-more-status-archived"]').trigger('click')
    expect(hint()).toBe('pages.statusHint.archived')
  })

  it('every visibility option has its description, and the sheet has its three headings', async () => {
    isPhone.value = true
    const w = mountToolbar()
    await tapMore(w)
    for (const v of ['public', 'members', 'admin', 'scoped', 'hidden']) {
      expect(w.find(`[data-review="editor-more-visibility-${v}-hint"]`).text()).toBe(`pages.visibilityHint.${v}`)
    }
    const text = w.find('[data-drawer]').text()
    for (const heading of ['pages.moreSheet.status', 'pages.moreSheet.visibility', 'pages.moreSheet.actions']) {
      expect(text).toContain(heading)
    }
  })

  it('History and Preview open inside the sheet with a back button that returns to the menu', async () => {
    isPhone.value = true
    const w = mountToolbar({}, panelSlots)
    await tapMore(w)

    await w.find('[data-review="editor-more-history"]').trigger('click')
    expect(w.emitted('show-history')).toBeUndefined()
    expect(drawerOpen(w)).toBe('true')
    expect(w.find('[data-review="editor-more-panel-history"] [data-test-history]').exists()).toBe(true)
    expect(w.find('[data-review="editor-more-status-draft"]').exists()).toBe(false)
    const back = w.find('button[data-review="editor-more-back"]')
    expect(back.text()).toBe('pages.editor.history')
    expect(w.emitted('update:sheet')!.at(-1)).toEqual(['history'])

    await back.trigger('click')
    expect(drawerOpen(w)).toBe('true')
    expect(w.find('[data-test-history]').exists()).toBe(false)
    expect(w.find('[data-review="editor-more-status-draft"]').exists()).toBe(true)

    await w.find('[data-review="editor-more-preview"]').trigger('click')
    expect(w.emitted('show-preview')).toBeUndefined()
    expect(w.find('[data-review="editor-more-panel-preview"] [data-test-preview]').exists()).toBe(true)
    expect(w.find('button[data-review="editor-more-back"]').text()).toBe('pages.editor.draftPreview')

    await w.find('button[data-review="editor-more-back"]').trigger('click')
    expect(w.find('[data-test-preview]').exists()).toBe(false)
    expect(drawerOpen(w)).toBe('true')
  })

  it('the Preview screen of a published page says Aperçu de la page', async () => {
    isPhone.value = true
    const w = mountToolbar({ status: 'published' }, panelSlots)
    await tapMore(w)
    await w.find('[data-review="editor-more-preview"]').trigger('click')
    expect(w.find('button[data-review="editor-more-back"]').text()).toBe('pages.editor.pagePreview')
  })
})

describe('⋯ from lg is a dropdown menu (#5196)', () => {
  it('holds status + visibility sub-menus, then preview/history/generate, then delete; no drawer', async () => {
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
      .toEqual(['i-lucide-eye', 'i-lucide-history', 'i-lucide-sparkles'])
    expect(g2.filter(i => i.attributes('data-parent') === '').map(i => i.text())).toEqual(['common.delete'])

    const published = g0.find(i => i.attributes('data-parent') === 'pages.status.draft' && i.text() === 'pages.status.published')!
    await published.trigger('click')
    expect(w.emitted('update:status')).toEqual([['published']])

    await g1[0]!.trigger('click')
    expect(w.emitted('show-preview')).toHaveLength(1)
  })
})

describe('Save carries the dot (#5196)', () => {
  it('with Activité and unsaved, the one editor-not-saved chip wraps the Save submit', () => {
    isPhone.value = true
    const w = mountToolbar({ unsaved: true })
    const dots = w.findAll('[data-review="editor-not-saved"]')
    expect(dots).toHaveLength(1)
    expect(dots[0]!.attributes('data-show')).toBe('true')
    expect(dots[0]!.find('button[type="submit"]').exists()).toBe(true)
  })
})

describe('CroutonPagesStatusMark — the pages list row mark (#5416)', () => {
  it('by default shows the 8px status dot and the visibility icon, each in a tooltip naming it', () => {
    const w = mount(StatusMark, { props: { status: 'published', visibility: 'members' }, global: { components } })
    const tips = w.findAll('[data-tooltip]')
    expect(tips).toHaveLength(2)
    const dot = w.find('[data-status-dot]')
    expect(dot.classes()).toEqual(['block', 'size-2', 'rounded-full', 'bg-success'])
    expect(w.find('[data-visibility-mark]').attributes('name')).toBe('i-lucide-users')
  })

  it('falls back to draft / public for an unknown or missing value', () => {
    const w = mount(StatusMark, { props: { status: null, visibility: 'nope' }, global: { components } })
    expect(w.find('[data-status-dot]').attributes('data-status')).toBe('draft')
    expect(w.find('[data-status-dot]').classes()).toContain('bg-warning')
    expect(w.find('[data-visibility-mark]').attributes('name')).toBe('i-lucide-globe')
  })
})
