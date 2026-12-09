// @vitest-environment happy-dom
/**
 * #4935 — the Save menu offers History only when Activité (crouton-events) is installed;
 * a new page has no Save menu at all (the toolbar shows a plain Create button).
 * Mounts the real SaveSplitButton.vue and Toolbar.vue: vitest.config.ts stubs every .vue it
 * does not list, so this file compiles the two SFCs itself with vue/compiler-sfc (no edit to
 * the shared test config). Their Nuxt UI children are stubbed. The dropdown stub renders every item of every group
 * as a button, with a `data-group` index, so the test can see which group History sits in.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import * as Vue from 'vue'
import { computed, defineComponent, h, ref } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse, compileScript } from 'vue/compiler-sfc'
import { transformWithEsbuild } from 'vite'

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
        'onClick': () => item.onSelect?.()
      }, item.label)))
    ])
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
  UChip: passthrough('UChip', 'data-chip'),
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

describe('Save menu History item (#4935)', () => {
  // covers: T1
  it('with Activité installed, the last menu group is exactly one History item, and clicking it emits show-history', async () => {
    eventsInstalled = true
    const wrapper = mount(SaveSplitButton, { props: { isSaving: false }, global: { components } })

    const items = wrapper.findAll('[data-menu-item]')
    const lastGroup = items.at(-1)!.attributes('data-group')
    const inLastGroup = items.filter(i => i.attributes('data-group') === lastGroup)
    expect(lastGroup).not.toBe('0')
    expect(inLastGroup).toHaveLength(1)
    expect(inLastGroup[0]!.attributes('data-icon')).toBe('i-lucide-history')
    expect(inLastGroup[0]!.text()).toBe('pages.editor.history')

    await inLastGroup[0]!.trigger('click')
    expect(wrapper.emitted('show-history')).toHaveLength(1)
  })

  // covers: T1
  it('without Activité, the menu has no History item', () => {
    eventsInstalled = false
    const wrapper = mount(SaveSplitButton, { props: { isSaving: false }, global: { components } })

    expect(wrapper.findAll('[data-menu-item]').length).toBeGreaterThan(0)
    expect(wrapper.find('[data-menu-item][data-icon="i-lucide-history"]').exists()).toBe(false)
  })

  // covers: T1
  it('a new page (create mode): the toolbar shows the Create button and no split button, so no History', () => {
    eventsInstalled = true
    const wrapper = mount(Toolbar, { props: { ...toolbarProps, action: 'create' }, global: { components } })

    const create = wrapper.findAll('button[type="submit"]')
    expect(create).toHaveLength(1)
    expect(create[0]!.text()).toBe('common.create')
    expect(wrapper.find('[data-split-button]').exists()).toBe(false)
    expect(wrapper.find('[data-icon="i-lucide-history"]').exists()).toBe(false)
  })

  // covers: T1
  it('a saved page (update mode): clicking History in the Save menu makes the toolbar emit show-history', async () => {
    eventsInstalled = true
    const wrapper = mount(Toolbar, { props: { ...toolbarProps, action: 'update', pageId: 'p1' }, global: { components } })

    const split = wrapper.find('[data-split-button]')
    expect(split.exists()).toBe(true)
    await split.find('[data-menu-item][data-icon="i-lucide-history"]').trigger('click')
    expect(wrapper.emitted('show-history')).toHaveLength(1)
  })
})
