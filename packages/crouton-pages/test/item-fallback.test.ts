// @vitest-environment happy-dom
/**
 * #5452 — a visitor opening a binder or publishable item with no `{Collection}Detail`
 * sees a plain page: title, summary, image and (on a binder) a back link. Never the
 * admin CroutonDetail's edit button, ids, other fields, dates or a JSON dump.
 *
 * Mounts the real ItemFallback.vue, compiled here (same as
 * item-view-renderers.test.ts) so vitest.config.ts stays untouched; its Nuxt
 * auto-imports are stubbed as globals.
 */
import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest'
import { mount } from '@vue/test-utils'
import * as Vue from 'vue'
import { computed, defineComponent, h } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse, compileScript } from 'vue/compiler-sfc'
import { transformWithEsbuild } from 'vite'

async function loadSfc(rel: string) {
  const filename = resolve(__dirname, rel)
  const { descriptor } = parse(readFileSync(filename, 'utf8'), { filename })
  const script = compileScript(descriptor, { id: rel, inlineTemplate: true })
  const { code } = await transformWithEsbuild(script.content, filename, { loader: 'ts', format: 'cjs' })
  const module = { exports: {} as any }
  const load = new Function('require', 'module', 'exports', code)
  load((id: string) => {
    if (id !== 'vue') throw new Error(`unexpected import ${id} in ${rel}`)
    return Vue
  }, module, module.exports)
  return module.exports.default
}

let ItemFallback: any
beforeAll(async () => {
  ItemFallback = await loadSfc('../app/components/ItemFallback.vue')
})

const UButton = defineComponent({
  name: 'UButton',
  props: { to: { type: String, default: undefined }, icon: { type: String, default: undefined } },
  setup(p, { slots, attrs }) {
    return () => h('a', { ...attrs, 'href': p.to, 'data-icon': p.icon }, slots.default?.())
  }
})

let display: Record<string, string | undefined> = {}

beforeEach(() => {
  display = { title: 'title', subtitle: 'summary', image: 'cover' }
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('useDisplayConfig', () => display)
  vi.stubGlobal('useT', () => ({
    t: (k: string) => k,
    tContent: (item: Record<string, any>, field: string) => item.translations?.fr?.[field] ?? item[field] ?? ''
  }))
})

const article = {
  id: 'seed:main:articles:forest-walks',
  title: 'Forest walks',
  summary: 'A short guide.',
  cover: '/images/forest.jpg',
  topic: 'seed:main:topics:nature',
  position: 7,
  slug: 'forest-walks',
  createdAt: '2026-01-02T10:00:00.000Z',
  updatedAt: '2026-03-04T10:00:00.000Z',
  translations: {
    fr: { title: 'Promenades en forêt', summary: 'Un petit guide des sentiers calmes à travers les vieux bois.' }
  }
}

function mountFallback(props: Record<string, unknown>) {
  return mount(ItemFallback, {
    props: { item: article, collection: 'mainArticles', ...props },
    global: { components: { UButton } }
  })
}

describe('CroutonPagesItemFallback — the visitor view of an item (#5452)', () => {
  it('shows the title and summary in the page language, the image and the back link', () => {
    const wrapper = mountFallback({ backTo: '/test1/fr/library/articles' })
    const h1 = wrapper.get('h1')
    expect(h1.text()).toBe('Promenades en forêt')
    expect(h1.classes()).not.toContain('truncate')
    expect(wrapper.text()).toContain('Un petit guide des sentiers calmes à travers les vieux bois.')
    expect(wrapper.get('img').attributes('src')).toBe('/images/forest.jpg')
    const back = wrapper.get('[data-testid="item-fallback-back"]')
    expect(back.attributes('href')).toBe('/test1/fr/library/articles')
    expect(back.text()).toBe('pages.collection.backToList')
  })

  it('has no back link when no list path is given', () => {
    const wrapper = mountFallback({})
    expect(wrapper.find('[data-testid="item-fallback-back"]').exists()).toBe(false)
    expect(wrapper.get('h1').text()).toBe('Promenades en forêt')
  })

  it('shows no edit button, no other field, no dates and no JSON', () => {
    const wrapper = mountFallback({ backTo: '/test1/fr/library/articles' })
    const html = wrapper.html()
    const text = wrapper.text()
    expect(text).not.toContain('common.edit')
    expect(html).not.toContain('i-lucide-pencil')
    expect(text).not.toContain('seed:main:topics:nature')
    expect(text).not.toContain('seed:main:articles:forest-walks')
    expect(text).not.toMatch(/\b7\b/)
    expect(text).not.toContain('2026')
    expect(text).not.toContain('{')
    expect(wrapper.findAll('button')).toHaveLength(0)
  })

  it('falls back to « untitled » and skips the subtitle and image when the item has none', () => {
    const wrapper = mountFallback({ item: { id: 'x', topic: 'y' } })
    expect(wrapper.get('h1').text()).toBe('pages.untitled')
    expect(wrapper.find('p').exists()).toBe(false)
    expect(wrapper.find('img').exists()).toBe(false)
  })

  it('shows no image when the collection has no image field', () => {
    display = { title: 'title', subtitle: 'summary' }
    const wrapper = mountFallback({})
    expect(wrapper.find('img').exists()).toBe(false)
  })
})
