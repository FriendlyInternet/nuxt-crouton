// @vitest-environment happy-dom
/**
 * #5383 — the « Brouillon » bar an editor sees above a draft page.
 *
 * Rules:
 * - The bar shows the draft title/hint with Modifier and Publier.
 * - Modifier emits `edit`.
 * - Publier asks first (opens the confirm, no request yet); the confirm PATCHes
 *   `{ status: 'published' }` to the page and emits `published`.
 * - A failed publish shows an error toast and emits nothing.
 * - pageRobots: a draft is never indexed; a published page follows its own setting.
 *
 * Mounts the real DraftBar.vue (compiled here with vue/compiler-sfc, like
 * editor-toolbar-more.test.ts); Nuxt UI children are stubbed.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import * as Vue from 'vue'
import { defineComponent, h } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse, compileScript } from 'vue/compiler-sfc'
import { transformWithEsbuild } from 'vite'
import { pageRobots } from '../app/utils/page-robots'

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

const fetchMock = vi.fn()
const toastAdd = vi.fn()
vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
vi.stubGlobal('useToast', () => ({ add: toastAdd }))
vi.stubGlobal('$fetch', fetchMock)

const DraftBar = await loadSfc('../app/components/DraftBar.vue')

const UButton = defineComponent({
  name: 'UButton',
  emits: ['click'],
  setup(_p, { slots, emit, attrs }) {
    return () => h('button', { ...attrs, onClick: () => emit('click') }, slots.default?.())
  }
})
const UAlert = defineComponent({
  name: 'UAlert',
  props: { title: String, description: String },
  setup(p, { slots, attrs }) {
    return () => h('div', attrs, [h('strong', p.title), h('p', p.description), slots.actions?.()])
  }
})
const UModal = defineComponent({
  name: 'UModal',
  props: { open: Boolean, title: String, description: String },
  setup(p, { slots }) {
    return () => p.open ? h('div', { 'data-modal': '' }, [h('h2', p.title), slots.footer?.()]) : null
  }
})

function mountBar() {
  return mount(DraftBar, {
    props: { teamId: 't1', pageId: 'p1' },
    global: { components: { UButton, UAlert, UModal } }
  })
}

beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue({})
  toastAdd.mockReset()
})

describe('DraftBar (#5383)', () => {
  // covers: T4
  it('renders the draft title with Modifier and Publier', () => {
    const w = mountBar()
    expect(w.find('[data-review="page-draft-bar"]').text()).toContain('pages.status.draft')
    expect(w.find('[data-review="page-draft-edit"]').exists()).toBe(true)
    expect(w.find('[data-review="page-draft-publish"]').exists()).toBe(true)
  })

  // covers: T4
  it('Modifier emits edit', async () => {
    const w = mountBar()
    await w.find('[data-review="page-draft-edit"]').trigger('click')
    expect(w.emitted('edit')).toHaveLength(1)
  })

  // covers: T4
  it('Publier asks first and sends nothing', async () => {
    const w = mountBar()
    expect(w.find('[data-review="page-draft-publish-confirm"]').exists()).toBe(false)
    await w.find('[data-review="page-draft-publish"]').trigger('click')
    expect(w.find('[data-review="page-draft-publish-confirm"]').exists()).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(w.emitted('published')).toBeUndefined()
  })

  // covers: T4
  it('confirm PATCHes status published and emits published', async () => {
    const w = mountBar()
    await w.find('[data-review="page-draft-publish"]').trigger('click')
    await w.find('[data-review="page-draft-publish-confirm"]').trigger('click')
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledWith('/api/teams/t1/pages-pages/p1', { method: 'PATCH', body: { status: 'published' } })
    expect(w.emitted('published')).toHaveLength(1)
    expect(w.find('[data-review="page-draft-publish-confirm"]').exists()).toBe(false)
  })

  // covers: T4
  it('a failed publish shows an error toast and emits nothing', async () => {
    fetchMock.mockRejectedValue(new Error('nope'))
    const w = mountBar()
    await w.find('[data-review="page-draft-publish"]').trigger('click')
    await w.find('[data-review="page-draft-publish-confirm"]').trigger('click')
    await flushPromises()
    expect(toastAdd).toHaveBeenCalledWith(expect.objectContaining({ color: 'error', title: 'pages.draftBar.publishFailed' }))
    expect(w.emitted('published')).toBeUndefined()
  })
})

describe('pageRobots (#5383)', () => {
  // covers: T4
  it('a draft is noindex', () => {
    expect(pageRobots({ status: 'draft' })).toBe('noindex, nofollow')
  })

  // covers: T4
  it('a plain published page has no robots override', () => {
    expect(pageRobots({ status: 'published' })).toBeUndefined()
    expect(pageRobots(null)).toBeUndefined()
  })

  // covers: T4
  it('a published page set to noindex stays noindex', () => {
    expect(pageRobots({ status: 'published', robots: 'noindex' })).toBe('noindex, nofollow')
  })
})
