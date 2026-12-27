// @vitest-environment happy-dom
/**
 * #5891 — a tree row whose page holds unsaved live text reads « /slug · ✎ Not saved ».
 * Compiles the real Card.vue (vitest.config.ts stubs every .vue outside MOUNTED_VUE, and
 * other tests rely on Card staying stubbed); Nuxt UI pieces are small stubs.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed, defineComponent, h, ref } from 'vue'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileScript, parse } from 'vue/compiler-sfc'

async function loadRealSfc(rel: string) {
  const here = dirname(fileURLToPath(import.meta.url))
  const file = resolve(here, rel)
  const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: file })
  const { content } = compileScript(descriptor, { id: 'card-5891', inlineTemplate: true })
  const code = content.replace(/from '(\.{1,2}\/[^']+)'/g, (_m, p: string) => `from '${resolve(dirname(file), p)}'`)
  // Own cache path: the Sidebar test writes to sfc-5242
  const out = resolve(here, '../node_modules/.cache/sfc-5891/Card.ts')
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, code)
  return (await import(/* @vite-ignore */ out)).default
}

beforeEach(() => {
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('useI18n', () => ({ locale: ref('fr'), t: (k: string) => k }))
  vi.stubGlobal('usePageTypes', () => ({ getPageType: () => undefined }))
  vi.stubGlobal('useLocalizedSlug', () => ({ getSlugForLocale: () => 'tarifs' }))
})

const Card = await loadRealSfc('../app/components/Card.vue')

const passthrough = (name: string, tag = 'div') => defineComponent({
  name,
  setup: (_p, { slots }) => () => h(tag, slots.default?.())
})
const UIcon = defineComponent({ name: 'UIcon', props: { name: String }, setup: p => () => h('i', { 'data-icon': p.name }) })

const item = (extra: Record<string, unknown> = {}) => ({
  id: 'p1',
  title: 'Tarifs',
  status: 'published',
  visibility: 'public',
  showInNavigation: true,
  updatedAt: new Date().toISOString(),
  ...extra
})

function mountCard(props: Record<string, unknown>) {
  return mount(Card, {
    props,
    global: {
      mocks: { $t: (k: string) => k },
      components: {
        UIcon,
        UTooltip: passthrough('UTooltip', 'span'),
        UCard: passthrough('UCard'),
        CroutonPagesStatusMark: passthrough('CroutonPagesStatusMark', 'span')
      }
    }
  })
}

describe('#5891 Card — the « Not saved » label', () => {
  // covers: T9
  it('a flagged tree row shows the slug, the pencil and « Not saved »', () => {
    const w = mountCard({ item: item({ _unsavedText: true }), layout: 'tree' })
    const label = w.find('[data-unsaved-label]')
    expect(label.exists()).toBe(true)
    expect(label.text()).toContain('/tarifs')
    expect(label.text()).toContain('pages.sidebar.notSaved')
    expect(label.find('[data-icon="i-lucide-pencil"]').exists()).toBe(true)
  })

  // covers: T9
  it('an unflagged tree row keeps today\'s slug markup', () => {
    const w = mountCard({ item: item(), layout: 'tree' })
    expect(w.find('[data-unsaved-label]').exists()).toBe(false)
    expect(w.text()).not.toContain('pages.sidebar.notSaved')
    const slug = w.findAll('div.text-xs.text-muted.truncate').find(d => d.text() === '/tarifs')
    expect(slug?.element.outerHTML).toBe('<div class="text-xs text-muted truncate">/tarifs</div>')
  })

  // covers: T9
  it('list and grid layouts never show the label', () => {
    for (const layout of ['list', 'grid']) {
      const w = mountCard({ item: item({ _unsavedText: true }), layout })
      expect(w.text()).not.toContain('pages.sidebar.notSaved')
    }
  })
})
