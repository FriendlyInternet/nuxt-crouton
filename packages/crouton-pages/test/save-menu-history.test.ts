// @vitest-environment happy-dom
/**
 * #5025 (was #4935), #5196 — the editor toolbar's History and Save.
 *
 * Rule: "not saved yet" shows in exactly one place in the top bar. With Activité
 * (crouton-events) that is a dot on one plain Save (no arrow), and History is an item in
 * the ⋯ menu (#5196). Without Activité there is no History; Save keeps the dot and an arrow whose menu
 * holds only "Reset to last save". A new page shows a plain Create button.
 *
 * Mounts the real SaveSplitButton.vue and Toolbar.vue: vitest.config.ts stubs every .vue it
 * does not list, so this file compiles the two SFCs itself with vue/compiler-sfc (no edit to
 * the shared test config). Their Nuxt UI children are stubbed. The UChip stub renders
 * `data-show` from its `show` prop, so the test can tell a visible dot from a hidden one.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import * as Vue from 'vue'
import { computed, defineComponent, h, ref } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse, compileScript } from 'vue/compiler-sfc'
import { transformWithEsbuild } from 'vite'

// Toolbar reads the viewport via @vueuse/core (#5196); laptop width here (⋯ is a menu).
const isPhone = ref(false)

// Compile a real SFC (script setup + inlined template) into a component, resolving its
// `vue` imports to the runtime this test uses. Auto-imports (useT, …) come from globals.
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

const SaveSplitButton = await loadSfc('../app/components/Editor/SaveSplitButton.vue')
const Toolbar = await loadSfc('../app/components/Editor/Toolbar.vue')

const UButton = defineComponent({
  name: 'UButton',
  props: { icon: { type: String, default: undefined } },
  emits: ['click'],
  setup(p, { slots, emit, attrs }) {
    return () => h('button', { ...attrs, 'data-icon': p.icon, 'onClick': () => emit('click') }, slots.default?.())
  }
})
const UDropdownMenu = defineComponent({
  name: 'UDropdownMenu',
  props: { items: { type: Array as () => any[][], default: () => [] } },
  setup(p, { slots }) {
    return () => h('div', { 'data-dropdown': '' }, [
      slots.default?.(),
      ...p.items.flatMap((group, gi) => group.map((item: any) => h('a', {
        'data-menu-item': '',
        'data-group': String(gi),
        'data-icon': item.icon,
        'data-disabled': item.disabled ? 'true' : 'false',
        'onClick': () => item.onSelect?.()
      }, item.label)))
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
  UFieldGroup: passthrough('UFieldGroup', 'data-split-button'),
  UIcon: passthrough('UIcon', 'data-uicon'),
  CroutonPagesEditorSaveSplitButton: SaveSplitButton
}

let eventsInstalled = true

beforeEach(() => {
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('useT', () => ({ t: (key: string) => key }))
  vi.stubGlobal('useCroutonApps', () => ({ hasApp: (id: string) => id === 'events' && eventsInstalled }))
})

const toolbarProps = { status: 'draft', visibility: 'public', isRegularPage: true, isSaving: false }
const mountToolbar = (extra: Record<string, unknown>) =>
  mount(Toolbar, { props: { ...toolbarProps, action: 'update', pageId: 'p1', ...extra }, global: { components } })

describe('Toolbar History icon and Save (#5025 T2)', () => {
  // covers: T2, #5196 T6
  it('with Activité and unsaved: the one dot wraps Save, there is no History icon in the bar, and no Save menu', () => {
    eventsInstalled = true
    const wrapper = mountToolbar({ unsaved: true })

    const dots = wrapper.findAll('[data-review="editor-not-saved"]')
    expect(dots).toHaveLength(1)
    expect(dots[0]!.attributes('data-show')).toBe('true')
    expect(dots[0]!.find('button[type="submit"]').exists()).toBe(true)

    const save = wrapper.findAll('button[type="submit"]')
    expect(save).toHaveLength(1)
    expect(save[0]!.attributes('data-icon')).toBe('i-lucide-save')

    expect(wrapper.find('button[data-icon="i-lucide-history"]').exists()).toBe(false)
    expect(wrapper.find('[data-review="editor-save-menu"]').exists()).toBe(false)
    expect(wrapper.find('[data-split-button]').exists()).toBe(false)
  })

  // covers: T2, #5196 T6
  it('with Activité and nothing unsaved: no visible dot anywhere in the toolbar; History is a ⋯ item', () => {
    eventsInstalled = true
    const wrapper = mountToolbar({ unsaved: false })

    expect(wrapper.find('[data-menu-item][data-icon="i-lucide-history"]').exists()).toBe(true)
    // the ⋯ button's status mark (#5416) is a chip too, but it is not the "not saved" dot
    expect(wrapper.findAll('[data-review="editor-not-saved"]').filter(c => c.attributes('data-show') === 'true')).toHaveLength(0)
  })

  // covers: T2, #5196 T6
  it('with Activité: picking History in ⋯ makes the toolbar emit show-history', async () => {
    eventsInstalled = true
    const wrapper = mountToolbar({ unsaved: false })

    await wrapper.find('[data-menu-item][data-icon="i-lucide-history"]').trigger('click')
    expect(wrapper.emitted('show-history')).toHaveLength(1)
  })

  // covers: T2
  it('without Activité: no History icon; Save keeps the dot and an arrow with only Reset to last save', async () => {
    eventsInstalled = false
    const wrapper = mountToolbar({ unsaved: true })

    expect(wrapper.find('[data-icon="i-lucide-history"]').exists()).toBe(false)
    const dot = wrapper.find('[data-review="editor-not-saved"]')
    expect(dot.attributes('data-show')).toBe('true')
    expect(dot.find('button[type="submit"]').exists()).toBe(true)
    expect(wrapper.find('[data-review="editor-save-menu"]').exists()).toBe(true)

    const items = wrapper.findAll('[data-menu-item]').filter(i => i.element.closest('[data-split-button]'))
    expect(items).toHaveLength(1)
    expect(items[0]!.text()).toBe('pages.editor.resetToLastSave')
    expect(items[0]!.attributes('data-disabled')).toBe('false')

    await items[0]!.trigger('click')
    expect(wrapper.emitted('reset-to-save')).toHaveLength(1)
  })

  // covers: T2
  it('without Activité and nothing unsaved: Reset to last save is disabled', () => {
    eventsInstalled = false
    const wrapper = mount(SaveSplitButton, { props: { isSaving: false, unsaved: false }, global: { components } })

    const items = wrapper.findAll('[data-menu-item]')
    expect(items).toHaveLength(1)
    expect(items[0]!.attributes('data-disabled')).toBe('true')
  })

  // covers: T2
  it('a new page (create mode): one Create submit, no split button and no History', () => {
    eventsInstalled = true
    const wrapper = mount(Toolbar, { props: { ...toolbarProps, action: 'create' }, global: { components } })

    const create = wrapper.findAll('button[type="submit"]')
    expect(create).toHaveLength(1)
    expect(create[0]!.text()).toBe('common.create')
    expect(wrapper.find('[data-split-button]').exists()).toBe(false)
    expect(wrapper.find('[data-icon="i-lucide-history"]').exists()).toBe(false)
  })
})
