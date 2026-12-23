// @vitest-environment happy-dom
/**
 * #5607 T8 — Reset to last save on a collection item page. Mounts the real
 * ContentItemPicker.vue (compiled below, same pattern as binder-filter-setting.test.ts)
 * on a page state, picks another item (which autofills the empty og-image), then runs
 * the real `restorePageSettings`: the saved item comes back and the picker must NOT
 * autofill again from it, or the page reads as unsaved right after Reset.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { computed, defineComponent, h, reactive, ref, watch } from 'vue'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileScript, parse } from 'vue/compiler-sfc'
import { isPageSettingsUnsaved, pickPageSettings, restorePageSettings } from '../app/utils/page-unsaved'
import { slugify } from '../../crouton-core/shared/utils/slugify'

// vitest.config.ts stubs every .vue outside its MOUNTED_VUE list, so compile the real SFC
async function loadRealSfc(rel: string) {
  const here = dirname(fileURLToPath(import.meta.url))
  const file = resolve(here, rel)
  const name = basename(file, '.vue')
  const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: file })
  const { content } = compileScript(descriptor, { id: `item-picker-5607-${name}`, inlineTemplate: true })
  const code = content.replace(/from '(\.{1,2}\/[^']+)'/g, (_m, p: string) => `from '${resolve(dirname(file), p)}'`)
  const out = resolve(here, `../node_modules/.cache/sfc-5607/${name}.ts`)
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, code)
  return (await import(/* @vite-ignore */ out)).default
}

const ContentItemPicker = await loadRealSfc('../app/components/Editor/ContentItemPicker.vue')

const CroutonFormReferenceSelect = defineComponent({
  name: 'CroutonFormReferenceSelect',
  props: { collection: String, modelValue: { type: String, default: null }, label: String, labelKey: String },
  emits: ['update:modelValue'],
  setup: p => () => h('div', { 'data-picker-value': p.modelValue ?? 'null' }),
})
const UFormField = defineComponent({
  name: 'UFormField',
  props: { label: String, name: String },
  setup: (_p, { slots }) => () => h('div', slots.default?.()),
})

const items: Record<string, Record<string, string>> = {
  a: { id: 'a', title: 'Item A', image: 'a.jpg' },
  b: { id: 'b', title: 'Item B', image: 'b.jpg' },
}

beforeEach(() => {
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('watch', watch)
  vi.stubGlobal('slugify', slugify)
  vi.stubGlobal('useT', () => ({ t: (key: string, fallback?: string) => (typeof fallback === 'string' ? fallback : key) }))
  vi.stubGlobal('useI18n', () => ({ locale: ref('en') }))
  vi.stubGlobal('useTeamContext', () => ({ getTeamId: () => 'team-1' }))
  vi.stubGlobal('useCollections', () => ({ getConfig: () => ({ apiPath: 'things', display: { title: 'title', image: 'image' } }) }))
  vi.stubGlobal('$fetch', async (_url: string, opts: { query: { ids: string } }) => ({ items: [items[opts.query.ids]] }))
})

async function mountPicker(state: Record<string, any>) {
  const Host = defineComponent({
    setup() {
      return () => h(ContentItemPicker, {
        'collectionName': 'things',
        'config': state.config,
        'translations': state.translations,
        'ogImage': state.ogImage,
        'onUpdate:config': (v: Record<string, any>) => { state.config = v },
        'onUpdate:translations': (v: Record<string, any>) => { state.translations = v },
        'onUpdate:ogImage': (v: string) => { state.ogImage = v },
      })
    },
  })
  const w = mount(Host, { global: { components: { CroutonFormReferenceSelect, UFormField } } })
  await flushPromises()
  return w
}

describe('T8 (#5607) — Reset on an item page puts the item back without autofilling', () => {
  it('itemId and the empty og-image come back, and the page reads as saved', async () => {
    const state = reactive<Record<string, any>>({
      pageType: 'things:detail',
      config: { itemId: 'a' },
      ogImage: '',
      translations: { en: { title: 'X' } },
    })
    const saved = pickPageSettings(state)
    const w = await mountPicker(state)
    // opening the page fetches item a but fills nothing
    expect(state.ogImage).toBe('')

    w.findComponent(CroutonFormReferenceSelect).vm.$emit('update:modelValue', 'b')
    await flushPromises()
    expect(state.config.itemId).toBe('b')
    expect(state.ogImage).toBe('b.jpg')
    expect(isPageSettingsUnsaved(state, saved)).toBe(true)

    restorePageSettings(state, saved)
    await flushPromises()

    expect(state.config.itemId).toBe('a')
    expect(state.ogImage).toBe('')
    expect(isPageSettingsUnsaved(state, saved)).toBe(false)
  })
})
