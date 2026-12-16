// @vitest-environment happy-dom
/**
 * #5317 — the team roles screen shows a skeleton until the first refresh
 * answers, never "No team roles yet." on the first paint; after an empty or a
 * failed answer it shows the empty text.
 *
 * Compiles and mounts the real TeamRolesSettings.vue (same way as
 * crouton-sales settings-panel-pattern: this package's vitest has no Vue
 * plugin). Auto-imports are stubbed globals; Nuxt UI tags are simple stubs.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parse, compileScript } from 'vue/compiler-sfc'
import { ref, reactive, computed, onMounted, defineComponent, h, type Component } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import ts from 'typescript'

const file = resolve(__dirname, '../app/components/TeamRolesSettings.vue')
const cacheDir = resolve(__dirname, '.cache/team-roles-loading')

async function compile(): Promise<Component> {
  const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: file })
  const script = compileScript(descriptor, { id: 'team-roles-loading', inlineTemplate: true })
  const js = ts.transpileModule(script.content, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
  }).outputText
  mkdirSync(cacheDir, { recursive: true })
  const out = join(cacheDir, 'TeamRolesSettings.mjs')
  writeFileSync(out, js)
  return (await import(/* @vite-ignore */ out)).default
}

const passthrough = (tag: string) => defineComponent({
  setup(_, { slots }) {
    return () => h(tag, slots.default?.())
  }
})

const components = {
  USkeleton: defineComponent({ setup: () => () => h('div', { class: 'skeleton' }) }),
  UCard: passthrough('div'),
  UBadge: passthrough('span'),
  UButton: passthrough('button'),
  UIcon: passthrough('i'),
  UModal: defineComponent({ setup: () => () => null })
}

const emptyText = 'No team roles yet.'

const notify = { error: vi.fn(), success: vi.fn() }
const loading = ref(false)
let answer: () => Promise<{ data: unknown, error: Error | null }>

async function refresh() {
  loading.value = true
  const result = await answer()
  loading.value = false
  return result
}

let TeamRolesSettings: Component

beforeAll(async () => {
  const g = globalThis as any
  g.ref = ref
  g.reactive = reactive
  g.computed = computed
  g.onMounted = onMounted
  g.useT = () => ({ t: (k: string) => k })
  g.useNotify = () => notify
  g.useAppConfig = () => ({})
  g.useRuntimeConfig = () => ({ public: {} })
  g.useTeam = () => ({ isOwner: ref(true) })
  g.useTeamRoles = () => ({
    baseRoles: [],
    roleEditState: () => ({ readOnly: false, lockedActions: [] }),
    validateRoleName: () => null,
    roles: ref([]),
    adminRole: ref(null),
    grantable: ref({}),
    registeredActions: computed(() => []),
    loading,
    refresh,
    create: vi.fn(),
    update: vi.fn(),
    updateAdmin: vi.fn(),
    remove: vi.fn()
  })
  TeamRolesSettings = await compile()
})

beforeEach(() => {
  loading.value = false
  notify.error.mockClear()
})

describe('TeamRolesSettings loading state (#5317)', () => {
  // covers: T2
  it('(a) while refresh is pending: skeleton, no empty text', async () => {
    answer = () => new Promise(() => {})
    const w = mount(TeamRolesSettings, { global: { components } })
    await flushPromises()
    expect(w.text()).not.toContain(emptyText)
    expect(w.find('.skeleton').exists()).toBe(true)
    w.unmount()
  })

  // covers: T2
  it('(b) after an empty answer: the empty text, no skeleton', async () => {
    answer = async () => ({ data: [], error: null })
    const w = mount(TeamRolesSettings, { global: { components } })
    await flushPromises()
    expect(w.text()).toContain(emptyText)
    expect(w.find('.skeleton').exists()).toBe(false)
    w.unmount()
  })

  // covers: T2
  it('(c) after a failed answer: the empty text and an error toast', async () => {
    answer = async () => ({ data: null, error: new Error('x') })
    const w = mount(TeamRolesSettings, { global: { components } })
    await flushPromises()
    expect(w.text()).toContain(emptyText)
    expect(w.find('.skeleton').exists()).toBe(false)
    expect(notify.error).toHaveBeenCalled()
    w.unmount()
  })
})
