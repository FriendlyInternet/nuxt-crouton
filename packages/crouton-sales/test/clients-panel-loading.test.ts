// @vitest-environment happy-dom
/**
 * #5317 — the clients pane says "loading" until the clients summary answers,
 * never "no clients" on the first paint; after an empty list it shows the
 * empty text.
 *
 * Compiles and mounts the real ClientsPanel.vue (same way as
 * settings-panel-pattern: this package's vitest has no Vue plugin).
 * Auto-imports are stubbed globals; Nuxt UI tags are simple stubs.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parse, compileScript } from 'vue/compiler-sfc'
import { ref, computed, onMounted, onUnmounted, defineComponent, h, type Component } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import ts from 'typescript'

const file = resolve(__dirname, '../app/components/EventWorkspace/ClientsPanel.vue')
const cacheDir = resolve(__dirname, '.cache/clients-panel-loading')

async function compile(): Promise<Component> {
  const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: file })
  const script = compileScript(descriptor, { id: 'clients-panel-loading', inlineTemplate: true })
  const js = ts.transpileModule(script.content, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
  }).outputText
  mkdirSync(cacheDir, { recursive: true })
  const out = join(cacheDir, 'ClientsPanel.mjs')
  writeFileSync(out, js)
  return (await import(/* @vite-ignore */ out)).default
}

const components = {
  UInput: defineComponent({ setup: () => () => h('input') }),
  UButton: defineComponent({ setup: (_, { slots }) => () => h('button', slots.default?.()) }),
  UIcon: defineComponent({ setup: () => () => h('i') })
}

const fetchMock = vi.fn()
const props = { event: { id: 'e1', teamId: 't1', currency: 'EUR' } }

let ClientsPanel: Component

beforeAll(async () => {
  const g = globalThis as any
  g.ref = ref
  g.computed = computed
  g.onMounted = onMounted
  g.onUnmounted = onUnmounted
  g.useT = () => ({ t: (k: string) => k })
  g.useNotify = () => ({ add: vi.fn() })
  g.useNuxtApp = () => ({ hook: () => () => {} })
  g.useSalesCurrency = () => ({ format: (n: number) => String(n) })
  g.$fetch = fetchMock
  ClientsPanel = await compile()
})

describe('ClientsPanel loading state (#5317)', () => {
  // covers: T3
  it('(a) while the summary is pending: loading text, no empty text', async () => {
    fetchMock.mockImplementation(() => new Promise(() => {}))
    const w = mount(ClientsPanel, { props, global: { components } })
    expect(w.text()).toContain('sales.common.loading')
    expect(w.text()).not.toContain('sales.workspace.clientsPanel.empty')
    w.unmount()
  })

  // covers: T3
  it('(b) after an empty list: the empty text', async () => {
    fetchMock.mockImplementation(async () => ({ clients: [] }))
    const w = mount(ClientsPanel, { props, global: { components } })
    await flushPromises()
    expect(w.text()).toContain('sales.workspace.clientsPanel.empty')
    expect(w.text()).not.toContain('sales.common.loading')
    w.unmount()
  })
})
