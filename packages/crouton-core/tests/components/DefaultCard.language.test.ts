import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { ref } from 'vue'

// Rule (#5491): CroutonDefaultCard shows title, subtitle and description in the
// page language — page language first, then the default language (en), then the
// base field, then the other languages (#5537).

// A useT stand-in with the real tContent fallback order (crouton-i18n useT.ts
// translateContent). The shared createUseTMock returns the base field only and
// would hide this bug, so it is not used here.
const locale = ref('fr')
const locales = ['en', 'fr']
const defaultLocale = 'en'
function tContent(entity: any, field: string): string {
  const head = [locale.value, ...(locale.value === defaultLocale ? [] : [defaultLocale])]
  const others = locales.filter(l => !head.includes(l))
  const tr = (l: string) => entity.translations?.[l]?.[field]
  return [...head.map(tr), entity[field], ...others.map(tr)].find(Boolean) ?? ''
}

let display: Record<string, string> = {}

Object.assign(globalThis, {
  useT: () => ({ t: (k: string) => k, tContent, locale }),
  useCrouton: () => ({ open: () => {} }),
  useDisplayConfig: () => display
})

const stubs = {
  UCard: { template: '<div class="ucard"><slot /></div>' },
  UBadge: { template: '<span class="badge"><slot /></span>' },
  CroutonItemButtonsMini: true,
  CroutonCardHelpModal: true,
  UCollapsible: { template: '<div><slot /></div>' },
  UButton: { template: '<button><slot /></button>' }
}

const article = {
  id: 'a1',
  title: 'Forest walks',
  summary: 'A short guide to quiet paths through old woods.',
  translations: {
    en: { title: 'Forest walks', summary: 'A short guide to quiet paths through old woods.' },
    fr: { title: 'Promenades en forêt', summary: 'Un petit guide des sentiers calmes à travers les vieux bois.' }
  }
}

async function mountCard(item: Record<string, unknown>, layout: 'grid' | 'list' = 'grid') {
  const DefaultCard = (await import('../../app/components/DefaultCard.vue')).default
  return mount(DefaultCard, {
    props: { item, layout, collection: 'mainArticles', stateless: true },
    global: { stubs }
  })
}

beforeEach(() => {
  locale.value = 'fr'
  display = { title: 'title', subtitle: 'summary', description: 'summary' }
})

describe('CroutonDefaultCard page language (#5491)', () => {
  // covers: T1
  it('shows the French title and summary on a French page', async () => {
    const w = await mountCard(article)
    expect(w.find('h3').text()).toBe('Promenades en forêt')
    expect(w.text()).toContain('Un petit guide des sentiers calmes')
    expect(w.text()).not.toContain('Forest walks')
  })

  // covers: T1
  it('shows the English title on an English page', async () => {
    locale.value = 'en'
    const w = await mountCard(article)
    expect(w.find('h3').text()).toBe('Forest walks')
    expect(w.text()).toContain('A short guide to quiet paths')
  })

  // covers: T1
  it('still shows the base title and summary for an item with no translations', async () => {
    const w = await mountCard({ id: 'a2', title: 'Plain', summary: 'Just text.' })
    expect(w.find('h3').text()).toBe('Plain')
    expect(w.text()).toContain('Just text.')
  })

  // covers: T2
  it('reads translations in the common-field fallback when no display title is set', async () => {
    display = {}
    const w = await mountCard(
      { id: 'a3', name: 'Forest walks', translations: { fr: { name: 'Promenades en forêt' } } },
      'list'
    )
    expect(w.find('span.font-medium').text()).toBe('Promenades en forêt')
  })

  // covers: T2
  it('falls back to the base name when an item is untranslated', async () => {
    display = {}
    const w = await mountCard({ id: 'a4', name: 'Plain' }, 'list')
    expect(w.find('span.font-medium').text()).toBe('Plain')
  })
})
