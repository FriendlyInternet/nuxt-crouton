// @vitest-environment happy-dom
/**
 * #5452 — a visitor opening a binder or publishable item with no `{Collection}Detail`
 * sees a plain page: title, summary, image and (on a binder) a back link. Never the
 * admin CroutonDetail's edit button, ids, other fields, dates or a JSON dump.
 * #4440 adds every `blocks` field under the image, in the page language and
 * schema order, through the real content-detector.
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
import * as contentDetector from '../app/utils/content-detector'

async function loadSfc(rel: string) {
  const filename = resolve(__dirname, rel)
  const { descriptor } = parse(readFileSync(filename, 'utf8'), { filename })
  const script = compileScript(descriptor, { id: rel, inlineTemplate: true })
  const { code } = await transformWithEsbuild(script.content, filename, { loader: 'ts', format: 'cjs' })
  const module = { exports: {} as any }
  const load = new Function('require', 'module', 'exports', code)
  load((id: string) => {
    if (id === 'vue') return Vue
    // The real detector, so the item page and Renderer share one code path (#4440)
    if (id === '../utils/content-detector') return contentDetector
    throw new Error(`unexpected import ${id} in ${rel}`)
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

// Renderer stubs that record the content they were given (#4440)
const BlockContent = defineComponent({
  name: 'CroutonPagesBlockContent',
  props: { content: { type: [String, Object], default: undefined } },
  setup(p) {
    return () => h('section', { 'data-renderer': 'blocks', 'data-content': typeof p.content === 'string' ? p.content : JSON.stringify(p.content) })
  }
})
const RegularContent = defineComponent({
  name: 'CroutonPagesRegularContent',
  props: { content: { type: String, default: undefined } },
  setup(p) {
    return () => h('section', { 'data-renderer': 'html', 'data-content': p.content })
  }
})

let display: Record<string, string | undefined> = {}
let locale = 'fr'
let fields: Array<{ name: string, type: string }> = []

beforeEach(() => {
  display = { title: 'title', subtitle: 'summary', image: 'cover' }
  locale = 'fr'
  fields = [{ name: 'title', type: 'string' }, { name: 'summary', type: 'text' }, { name: 'cover', type: 'image' }]
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('useDisplayConfig', () => display)
  vi.stubGlobal('useCollections', () => ({ getConfig: () => ({ fields }) }))
  // Same fallback chain as the real tContent: the locale's text, else the base field
  vi.stubGlobal('useT', () => ({
    t: (k: string) => k,
    tContent: (item: Record<string, any>, field: string) => item.translations?.[locale]?.[field] || item[field] || ''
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
    global: { components: { UButton, CroutonPagesBlockContent: BlockContent, CroutonPagesRegularContent: RegularContent } }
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

  // --- `blocks` fields (#4440) ---------------------------------------------
  const doc = (text: string) => JSON.stringify({ type: 'doc', content: [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text }] }, { type: 'paragraph', content: [{ type: 'text', text: `${text} body` }] }] })
  const emptyDoc = '{"type":"doc","content":[{"type":"paragraph"}]}'
  const boxes = (wrapper: ReturnType<typeof mountFallback>) => wrapper.findAll('[data-testid="item-fallback-blocks"]')

  // covers: T3
  it('shows a blocks field in the page language, and the default language when that one has no text', () => {
    fields = [...fields, { name: 'body', type: 'blocks' }]
    const item = { ...article, body: doc('Into the woods'), translations: { ...article.translations, fr: { ...article.translations.fr, body: doc('Dans les bois') } } }

    const fr = mountFallback({ item })
    expect(boxes(fr)).toHaveLength(1)
    const frRenderer = fr.get('[data-testid="item-fallback-blocks"] [data-renderer="blocks"]')
    expect(frRenderer.attributes('data-content')).toBe(doc('Dans les bois'))

    locale = 'es'
    const es = mountFallback({ item })
    expect(es.get('[data-renderer="blocks"]').attributes('data-content')).toBe(doc('Into the woods'))
  })

  // covers: T4
  it('draws nothing for a missing, blank or empty-document blocks field', () => {
    fields = [...fields, { name: 'missing', type: 'blocks' }, { name: 'blank', type: 'blocks' }, { name: 'emptied', type: 'blocks' }, { name: 'body', type: 'blocks' }]
    const item = { ...article, blank: '', emptied: emptyDoc, body: doc('Into the woods'), translations: {} }
    const wrapper = mountFallback({ item })
    expect(boxes(wrapper)).toHaveLength(1)
    expect(boxes(wrapper)[0]!.attributes('data-field')).toBe('body')
    expect(wrapper.text()).not.toContain('pages.noContent')
  })

  // covers: T5
  it('sends old HTML to the HTML renderer and keeps blocks fields in schema order', () => {
    fields = [{ name: 'intro', type: 'blocks' }, ...fields, { name: 'body', type: 'blocks' }]
    const item = { ...article, intro: '<p>Old <strong>intro</strong></p>', body: doc('Into the woods'), translations: {} }
    const wrapper = mountFallback({ item })
    const found = boxes(wrapper)
    expect(found.map(b => b.attributes('data-field'))).toEqual(['intro', 'body'])
    expect(found[0]!.get('[data-renderer="html"]').attributes('data-content')).toBe('<p>Old <strong>intro</strong></p>')
    expect(found[0]!.text()).not.toContain('<p>')
    expect(found[1]!.find('[data-renderer="blocks"]').exists()).toBe(true)
  })
})
