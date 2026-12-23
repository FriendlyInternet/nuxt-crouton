// @vitest-environment happy-dom
/**
 * #5574 — editors set a binder page's filter in the Content tab. Mounts the real
 * ContentBinderConfig.vue and ContentBinderFilterValue.vue (compiled below, as
 * collection-block-server-load.test.ts does, so vitest.config.ts stays untouched);
 * their Nuxt UI / crouton-core children and auto-imports are stubbed here (T1–T5 of the plan).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { computed, defineComponent, h, ref, Suspense, watch } from 'vue'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileScript, parse } from 'vue/compiler-sfc'
import { ALL_ITEMS, binderFilterFields, withBinderCollection, withBinderFilter } from '../app/utils/binder-filter'

// vitest.config.ts stubs every .vue outside its MOUNTED_VUE list, so compile the real
// SFC here (script + inline template) into a cached .ts module and import that.
async function loadRealSfc(rel: string) {
  const here = dirname(fileURLToPath(import.meta.url))
  const file = resolve(here, rel)
  const name = basename(file, '.vue')
  const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: file })
  const { content } = compileScript(descriptor, { id: `binder-filter-5574-${name}`, inlineTemplate: true })
  // relative imports point back at the source folder; .vue ones stay stubbed by the config
  const code = content.replace(/from '(\.{1,2}\/[^']+)'/g, (_m, p: string) => `from '${resolve(dirname(file), p)}'`)
  const out = resolve(here, `../node_modules/.cache/sfc-5574/${name}.ts`)
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, code)
  return (await import(/* @vite-ignore */ out)).default
}

const ContentBinderConfig = await loadRealSfc('../app/components/Editor/ContentBinderConfig.vue')
const ContentBinderFilterValue = await loadRealSfc('../app/components/Editor/ContentBinderFilterValue.vue')

const USelect = defineComponent({
  name: 'USelect',
  props: { modelValue: { type: String, default: undefined }, items: { type: Array, default: () => [] } },
  emits: ['update:modelValue'],
  setup(p) {
    return () => h('div', { 'data-select': '', 'data-value': p.modelValue ?? '' },
      (p.items as Array<{ value: string, label: string }>).map(i => h('span', { 'data-option': i.value }, i.label)))
  }
})
const UFormField = defineComponent({
  name: 'UFormField',
  props: { label: String, name: String, help: String, error: String },
  setup(p, { slots }) {
    return () => h('div', { 'data-field': p.name }, [
      h('label', p.label),
      slots.default?.(),
      p.help ? h('p', { 'data-help': '' }, p.help) : null,
      p.error ? h('p', { 'data-error': '' }, p.error) : null
    ])
  }
})
const CroutonFormReferenceSelect = defineComponent({
  name: 'CroutonFormReferenceSelect',
  props: { collection: String, modelValue: { type: String, default: null }, labelKey: String, filterFields: Array, hideCreate: Boolean },
  emits: ['update:modelValue'],
  setup(p) {
    return () => h('div', { 'data-picker': p.collection, 'data-picker-value': p.modelValue ?? 'null' })
  }
})
const UInput = defineComponent({ name: 'UInput', setup: () => () => h('input') })

const configs: Record<string, any> = {
  articles: {
    fields: [
      { name: 'title', type: 'string', label: 'Title' },
      { name: 'topic', type: 'string', label: 'Topic' },
      { name: 'author', type: 'string' },
      { name: 'tags', type: 'array', label: 'Tags' },
      { name: 'ghost', type: 'string', label: 'Ghost' }
    ],
    references: { topic: 'topics', author: 'people', tags: 'topics', ghost: 'unregistered' }
  },
  plain: { fields: [{ name: 'title', type: 'string' }] },
  topics: { fields: [{ name: 'title', type: 'string' }] },
  people: { fields: [{ name: 'name', type: 'string' }] }
}
const getConfig = (name: string) => configs[name]
let topicItems: Array<{ id: string }> = [{ id: 'nature' }, { id: 'city' }]

beforeEach(() => {
  topicItems = [{ id: 'nature' }, { id: 'city' }]
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('watch', watch)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('useT', () => ({ t: (key: string, p?: Record<string, string>) => p?.label ? `${key}:${p.label}` : key }))
  vi.stubGlobal('useCollections', () => ({ getConfig }))
  vi.stubGlobal('useDisplayConfig', () => ({ title: 'title' }))
  vi.stubGlobal('useCollectionQuery', async (collection: string) => ({
    items: ref(collection === 'topics' ? topicItems : []),
    pending: ref(false),
    error: ref(null)
  }))
})

const components = {
  USelect,
  UFormField,
  UInput,
  CroutonFormReferenceSelect,
  CroutonPagesEditorContentBinderFilterValue: ContentBinderFilterValue
}

async function mountConfig(config: Record<string, any>) {
  const Host = defineComponent({
    setup() {
      const model = ref<Record<string, any>>(config)
      const updates: Array<Record<string, any>> = []
      return { model, updates }
    },
    render() {
      return h(Suspense, null, {
        default: () => h(ContentBinderConfig, {
          'config': this.model,
          'collectionOptions': [{ value: 'articles', label: 'Articles' }, { value: 'plain', label: 'Plain' }],
          'onUpdate:config': (v: Record<string, any>) => { this.updates.push(v); this.model = v }
        })
      })
    }
  })
  const wrapper = mount(Host, { global: { components } })
  await flushPromises()
  return wrapper
}

const selects = (w: any) => w.findAllComponents(USelect)
const showSelect = (w: any) => selects(w).find((s: any) => s.props('items').some((i: any) => i.value === ALL_ITEMS))
const collectionSelect = (w: any) => selects(w)[0]

describe('T1 — which fields can filter', () => {
  it('lists one option per single-value reference with a registered target', () => {
    expect(binderFilterFields(configs.articles, getConfig)).toEqual([
      { field: 'topic', label: 'Topic', target: 'topics' },
      { field: 'author', label: 'author', target: 'people' }
    ])
  })
  it('no references → no options', () => {
    expect(binderFilterFields(configs.plain, getConfig)).toEqual([])
    expect(binderFilterFields(undefined, getConfig)).toEqual([])
  })
  it('the Show select offers All items plus each field', async () => {
    const w = await mountConfig({ collection: 'articles' })
    const items = showSelect(w).props('items').map((i: any) => i.label)
    expect(items).toEqual(['pages.editor.binder.filterAll', 'pages.editor.binder.filterOnly:Topic', 'pages.editor.binder.filterOnly:author'])
    expect(showSelect(w).props('modelValue')).toBe(ALL_ITEMS)
  })
  it('a collection with no references shows no Show field', async () => {
    const w = await mountConfig({ collection: 'plain' })
    expect(showSelect(w)).toBeUndefined()
    expect(w.find('[data-field="config.filter.field"]').exists()).toBe(false)
  })
})

describe('T2 — choosing a field, then a value', () => {
  it('a field without a value stores no filter and shows the hint; a value stores it', async () => {
    const w = await mountConfig({ collection: 'articles', sortField: 'order' })
    showSelect(w).vm.$emit('update:modelValue', 'topic')
    await flushPromises()
    const last = w.vm.updates.at(-1)!
    expect('filter' in last).toBe(false)
    expect(w.find('[data-field="config.filter.value"] [data-help]').text()).toBe('pages.editor.binder.filterPending')
    expect(w.find('[data-picker]').attributes('data-picker')).toBe('topics')
    expect(w.find('[data-picker]').attributes('data-picker-value')).toBe('null')

    w.findComponent(CroutonFormReferenceSelect).vm.$emit('update:modelValue', 'nature')
    await flushPromises()
    expect(w.vm.updates.at(-1)).toEqual({ collection: 'articles', sortField: 'order', filter: { field: 'topic', value: 'nature' } })
    expect(w.find('[data-field="config.filter.value"] [data-help]').exists()).toBe(false)
  })
})

describe('T3 — removing the filter', () => {
  const stored = { collection: 'articles', sortField: 'order', groupBy: 'topic', filter: { field: 'topic', value: 'nature' } }

  it('back to All items removes the filter key', async () => {
    const w = await mountConfig({ ...stored })
    showSelect(w).vm.$emit('update:modelValue', ALL_ITEMS)
    await flushPromises()
    const last = w.vm.updates.at(-1)!
    expect('filter' in last).toBe(false)
    expect(last).toMatchObject({ sortField: 'order', groupBy: 'topic' })
    expect(w.find('[data-picker]').exists()).toBe(false)
  })
  it('a different field removes the filter key', async () => {
    const w = await mountConfig({ ...stored })
    showSelect(w).vm.$emit('update:modelValue', 'author')
    await flushPromises()
    expect('filter' in w.vm.updates.at(-1)!).toBe(false)
    expect(w.find('[data-picker]').attributes('data-picker')).toBe('people')
  })
  it('a different collection removes the filter in one update', async () => {
    const w = await mountConfig({ ...stored })
    collectionSelect(w).vm.$emit('update:modelValue', 'plain')
    await flushPromises()
    expect(w.vm.updates).toHaveLength(1)
    expect(w.vm.updates[0]).toEqual({ collection: 'plain', sortField: 'order', groupBy: 'topic' })
    expect('filter' in w.vm.updates[0]!).toBe(false)
  })
  it('the write rules keep other keys', () => {
    expect(withBinderCollection(stored, 'plain')).toEqual({ collection: 'plain', sortField: 'order', groupBy: 'topic' })
    expect('filter' in withBinderFilter(stored, null)).toBe(false)
    expect(withBinderFilter({ collection: 'articles' }, { field: 'topic', value: 'city' })).toEqual({ collection: 'articles', filter: { field: 'topic', value: 'city' } })
  })
})

describe('T4 — a stored filter', () => {
  it('shows the field and passes the value to the picker', async () => {
    const w = await mountConfig({ collection: 'articles', filter: { field: 'topic', value: 'nature' } })
    expect(showSelect(w).props('modelValue')).toBe('topic')
    expect(w.find('[data-picker]').attributes('data-picker-value')).toBe('nature')
    expect(w.find('[data-error]').exists()).toBe(false)
    expect(w.vm.updates).toHaveLength(0)
  })
})

describe('T5 — a stored item that no longer exists', () => {
  async function mountValue(props: Record<string, any>) {
    const updates: string[] = []
    const w = mount(defineComponent({
      render: () => h(Suspense, null, {
        default: () => h(ContentBinderFilterValue, { collection: 'topics', ...props, 'onUpdate:modelValue': (v: string) => updates.push(v) })
      })
    }), { global: { components } })
    await flushPromises()
    return { w, updates }
  }

  it('shows the error, gives the picker null and writes nothing back', async () => {
    const { w, updates } = await mountValue({ modelValue: 'gone' })
    expect(w.find('[data-error]').text()).toBe('pages.editor.binder.filterMissing')
    expect(w.find('[data-picker]').attributes('data-picker-value')).toBe('null')
    expect(updates).toEqual([])
  })
  it('while pending there is no error', async () => {
    const { w } = await mountValue({ modelValue: null, pending: true })
    expect(w.find('[data-error]').exists()).toBe(false)
    expect(w.find('[data-field="config.filter.value"] [data-help]').text()).toBe('pages.editor.binder.filterPending')
  })
  it('the missing item stays stored in the page config', async () => {
    const w = await mountConfig({ collection: 'articles', filter: { field: 'topic', value: 'gone' } })
    expect(w.find('[data-error]').exists()).toBe(true)
    expect(w.vm.updates).toHaveLength(0)
  })
})

describe('T7 (#5607) — Reset clears a half-made Show choice', () => {
  it('the host replacing the config with the saved one shows the saved filter again', async () => {
    const saved = { collection: 'articles', filter: { field: 'topic', value: 'nature' } }
    const w = await mountConfig(JSON.parse(JSON.stringify(saved)))
    showSelect(w).vm.$emit('update:modelValue', 'author')
    await flushPromises()
    expect(showSelect(w).props('modelValue')).toBe('author')

    // what restorePageSettings does: a fresh copy of the saved config
    w.vm.model = JSON.parse(JSON.stringify(saved))
    await flushPromises()
    expect(showSelect(w).props('modelValue')).toBe('topic')
    expect(w.find('[data-picker]').attributes('data-picker-value')).toBe('nature')
  })
})
