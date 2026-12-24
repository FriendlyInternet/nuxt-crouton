/**
 * #5669 — "not saved" for the page's content on sites without live co-editing.
 *
 * Without co-editing (`collabLocalizedContent` null) every language's
 * `translations[loc].content` is compared with its saved content, because Save writes
 * all languages. With co-editing nothing changes: only the live copy of the editing
 * locale counts, and with no live copy (new page, not connected) nothing is unsaved.
 *
 * T1 the open language changed · T2 another language changed, and the card names it ·
 * T3 same content spelled differently · T5 after save() the new content is the baseline ·
 * T6 restoreContent() + restoreSettings() put every language back · T9 stored HTML ·
 * T10 co-editing without a live copy.
 */
import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { listPageUnsavedChanges, pickPageSettings, unsavedContentLocales } from '../app/utils/page-unsaved'
import { usePageRecord } from '../app/composables/usePageRecord'
import { slugify } from '../../crouton-core/shared/utils/slugify'

const p = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const doc = (...blocks: unknown[]) => ({ type: 'doc', content: blocks })
const str = (value: unknown) => JSON.stringify(value)

const savedEn = str(doc(p('Hello')))
const savedFr = str(doc(p('Bonjour')))

function noCoEditing(translations: Record<string, any>, saved: Record<string, unknown>) {
  return unsavedContentLocales({ coEditing: false, live: null, editingLocale: 'en', translations, saved })
}

describe('unsavedContentLocales without co-editing (#5669)', () => {
  it('T1 — edited content of the open language → [en]', () => {
    const translations = { en: { title: 'Home', content: str(doc(p('Hello'), { type: 'image', attrs: { src: '/a.jpg' } })) }, fr: { content: savedFr } }
    expect(noCoEditing(translations, { en: savedEn, fr: savedFr })).toEqual(['en'])
  })

  it('T1 — an editor doc object (not a string) counts the same', () => {
    expect(noCoEditing({ en: { content: doc(p('Hello!')) } }, { en: savedEn })).toEqual(['en'])
    expect(noCoEditing({ en: { content: doc(p('Hello')) } }, { en: savedEn })).toEqual([])
  })

  it('T2 — only another language changed → [fr], and the card names fr', () => {
    const translations = { en: { title: 'Home', content: savedEn }, fr: { title: 'Accueil', content: str(doc(p('Salut'))) } }
    const locales = noCoEditing(translations, { en: savedEn, fr: savedFr })
    expect(locales).toEqual(['fr'])

    const state = { translations }
    const changes = listPageUnsavedChanges(state, pickPageSettings(state), true, 'en', null, locales)
    expect(changes).toEqual([{ field: 'content', locale: 'fr' }])
  })

  it('T2 — a language added with content, or one whose content was removed, counts', () => {
    expect(noCoEditing({ en: { content: savedEn }, nl: { content: str(doc(p('Hallo'))) } }, { en: savedEn })).toEqual(['nl'])
    expect(noCoEditing({ en: { content: savedEn } }, { en: savedEn, fr: savedFr })).toEqual(['fr'])
  })

  it('T3 — same content with another key order or null attrs → []', () => {
    const reordered = { content: [{ content: [{ text: 'Hello', type: 'text' }], type: 'paragraph', attrs: { textAlign: null } }], type: 'doc' }
    expect(noCoEditing({ en: { content: str(reordered) } }, { en: savedEn })).toEqual([])
  })

  it('no content on either side, or an empty page against none → []', () => {
    expect(noCoEditing({ en: { title: 'Home' } }, { en: null })).toEqual([])
    expect(noCoEditing({ en: { content: str(doc({ type: 'paragraph' })) } }, { en: null })).toEqual([])
  })

  it('T9 — stored HTML: unchanged → [], edited to a doc → [en], emptied → [en]', () => {
    const html = '<p>Old <strong>page</strong></p>'
    expect(noCoEditing({ en: { content: html } }, { en: html })).toEqual([])
    expect(noCoEditing({ en: { content: str(doc(p('Old page'))) } }, { en: html })).toEqual(['en'])
    expect(noCoEditing({ en: { content: '' } }, { en: html })).toEqual(['en'])
  })
})

describe('unsavedContentLocales with co-editing (unchanged, #4743)', () => {
  it('compares only the live copy of the editing locale', () => {
    const live = { getContentJson: (loc: string) => (loc === 'en' ? doc(p('Hello typed')) : null) }
    const translations = { en: { content: savedEn }, fr: { content: str(doc(p('Other'))) } }
    expect(unsavedContentLocales({ coEditing: true, live, editingLocale: 'en', translations, saved: { en: savedEn, fr: savedFr } })).toEqual(['en'])
    const same = { getContentJson: () => doc(p('Hello')) }
    expect(unsavedContentLocales({ coEditing: true, live: same, editingLocale: 'en', translations, saved: { en: savedEn, fr: savedFr } })).toEqual([])
  })

  it('T10 — co-editing installed but no live copy (new page, not connected) → []', () => {
    const translations = { en: { content: str(doc(p('Changed'))) } }
    expect(unsavedContentLocales({ coEditing: true, live: null, editingLocale: 'en', translations, saved: { en: savedEn } })).toEqual([])
  })
})

function makeRecord() {
  const deps = {
    fetchPage: vi.fn(async (id: string) => ({
      id,
      pageType: 'pages:regular',
      status: 'published',
      config: null,
      translations: {
        en: { title: 'Home', slug: 'home', content: savedEn },
        fr: { title: 'Accueil', slug: 'accueil', content: savedFr },
      },
    })),
    create: vi.fn(async (data: any) => ({ id: 'new', ...data })),
    update: vi.fn(async (id: string, data: any) => ({ id, ...data })),
    deleteItems: vi.fn(async () => true),
    slugify,
    currentUserName: () => 'Ada',
  }
  const pageId = ref('p1')
  return usePageRecord({ pageId: () => pageId.value, fallbackLocale: () => 'en' }, deps)
}

const unsavedOf = (record: ReturnType<typeof makeRecord>) => unsavedContentLocales({
  coEditing: false,
  live: null,
  editingLocale: 'en',
  translations: record.state.value.translations,
  saved: record.savedContents.value as Record<string, unknown>,
})

describe('usePageRecord content baseline and Reset (#5669)', () => {
  it('T5 — after save() the saved content is the new baseline → []', async () => {
    const record = makeRecord()
    await record.load('p1')
    expect(unsavedOf(record)).toEqual([])

    record.state.value.translations.en.content = doc(p('Hello'), { type: 'image', attrs: { src: '/photo.jpg' } })
    expect(unsavedOf(record)).toEqual(['en'])

    const result = await record.save({ showBlockEditor: true, isRegularPage: true, collabContent: null })
    expect(result.ok).toBe(true)
    expect(unsavedOf(record)).toEqual([])
  })

  it('T6 — restoreContent() + restoreSettings() put every language and the settings back', async () => {
    const record = makeRecord()
    await record.load('p1')
    record.state.value.translations.en.content = str(doc(p('Typed')))
    record.state.value.translations.fr.content = str(doc(p('Tapé')))
    record.state.value.translations.fr.title = 'Changé'
    record.state.value.translations.nl = { title: 'Thuis', content: str(doc(p('Nieuw'))) }
    expect(unsavedOf(record)).toEqual(['en', 'fr', 'nl'])
    expect(record.isSettingsUnsaved.value).toBe(true)

    record.restoreContent()
    record.restoreSettings()

    expect(record.state.value.translations.en.content).toBe(savedEn)
    expect(record.state.value.translations.fr.content).toBe(savedFr)
    expect(record.state.value.translations.fr.title).toBe('Accueil')
    expect('content' in record.state.value.translations.nl).toBe(false)
    expect(unsavedOf(record)).toEqual([])
    expect(record.isSettingsUnsaved.value).toBe(false)
  })
})
