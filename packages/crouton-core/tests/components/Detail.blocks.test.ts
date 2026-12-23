import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { ref } from 'vue'

// Rule (#5645): the admin detail view renders a `blocks` field (stored block JSON)
// through CroutonEditorPreview in the page language — never as raw JSON text. A
// blocks field with no content in any language shows the em-dash.

// A useT stand-in with the real tContent fallback order (as in DefaultCard.language.test.ts).
const locale = ref('fr')
const locales = ['en', 'fr']
const defaultLocale = 'en'
function tContent(entity: any, field: string): string {
  const head = [locale.value, ...(locale.value === defaultLocale ? [] : [defaultLocale])]
  const others = locales.filter(l => !head.includes(l))
  const tr = (l: string) => entity.translations?.[l]?.[field]
  return [...head.map(tr), entity[field], ...others.map(tr)].find(Boolean) ?? ''
}

const fields = [
  { name: 'title', type: 'string', label: 'Title' },
  { name: 'body', type: 'blocks', label: 'Body', area: 'main' }
]

Object.assign(globalThis, {
  useT: () => ({ t: (k: string) => k, tContent, locale }),
  useCollections: () => ({ getConfig: () => ({ fields }) }),
  useDisplayConfig: () => ({ title: 'title' }),
  useCrouton: () => ({ open: () => {} })
})

const stubs = {
  CroutonDetailLayout: { template: '<div class="layout"><slot name="content" /></div>' },
  CroutonEditorPreview: {
    props: ['content'],
    template: '<div class="preview" :data-content="content">preview</div>'
  },
  UBadge: { template: '<span class="badge"><slot /></span>' },
  UButton: { template: '<button><slot /></button>' },
  CroutonDate: true,
  CroutonBoolean: true,
  CroutonItemCardMini: true
}

const doc = (text: string) => JSON.stringify({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }]
})

async function mountDetail(item: Record<string, unknown>) {
  const Detail = (await import('../../app/components/Detail.vue')).default
  return mount(Detail, {
    props: { item, collection: 'mainArticles' },
    global: { stubs }
  })
}

describe('CroutonDetail blocks field (#5645)', () => {
  // covers: T2
  it('hands the French block JSON to CroutonEditorPreview and never prints it', async () => {
    const en = doc('Quiet paths')
    const fr = doc('Sentiers calmes')
    const w = await mountDetail({
      id: 'a1',
      title: 'Forest walks',
      body: en,
      translations: { en: { title: 'Forest walks', body: en }, fr: { title: 'Promenades', body: fr } }
    })
    const preview = w.find('.preview')
    expect(preview.exists()).toBe(true)
    expect(preview.attributes('data-content')).toBe(fr)
    expect(w.text()).not.toContain('{"type":"doc"')
  })

  // covers: T2
  it('shows an em-dash for a blocks field empty in every language', async () => {
    const w = await mountDetail({ id: 'a2', title: 'Empty', body: null, translations: { fr: { title: 'Vide' } } })
    expect(w.find('.preview').exists()).toBe(false)
    expect(w.text()).toContain('—')
  })
})
