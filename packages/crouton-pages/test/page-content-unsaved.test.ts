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
 *
 * T1, T2 and T9 also run through the real `usePageRecord` load → edit path (as T5 does),
 * and Editor.vue's wiring (the co-editing switch, Reset, the card's languages) is checked
 * from its source — vitest.config.ts stubs every .vue, as in page-restore.test.ts.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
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
  // covers: T1
  it('T1 — edited content of the open language → [en]', () => {
    const translations = { en: { title: 'Home', content: str(doc(p('Hello'), { type: 'image', attrs: { src: '/a.jpg' } })) }, fr: { content: savedFr } }
    expect(noCoEditing(translations, { en: savedEn, fr: savedFr })).toEqual(['en'])
  })

  // covers: T1
  it('T1 — an editor doc object (not a string) counts the same', () => {
    expect(noCoEditing({ en: { content: doc(p('Hello!')) } }, { en: savedEn })).toEqual(['en'])
    expect(noCoEditing({ en: { content: doc(p('Hello')) } }, { en: savedEn })).toEqual([])
  })

  // covers: T2
  it('T2 — only another language changed → [fr], and the card names fr', () => {
    const translations = { en: { title: 'Home', content: savedEn }, fr: { title: 'Accueil', content: str(doc(p('Salut'))) } }
    const locales = noCoEditing(translations, { en: savedEn, fr: savedFr })
    expect(locales).toEqual(['fr'])

    const state = { translations }
    const changes = listPageUnsavedChanges(state, pickPageSettings(state), true, 'en', null, locales)
    expect(changes).toEqual([{ field: 'content', locale: 'fr' }])
  })

  // covers: T2
  it('T2 — a language added with content, or one whose content was removed, counts', () => {
    expect(noCoEditing({ en: { content: savedEn }, nl: { content: str(doc(p('Hallo'))) } }, { en: savedEn })).toEqual(['nl'])
    expect(noCoEditing({ en: { content: savedEn } }, { en: savedEn, fr: savedFr })).toEqual(['fr'])
  })

  // covers: T3
  it('T3 — same content with another key order or null attrs → []', () => {
    const reordered = { content: [{ content: [{ text: 'Hello', type: 'text' }], type: 'paragraph', attrs: { textAlign: null } }], type: 'doc' }
    expect(noCoEditing({ en: { content: str(reordered) } }, { en: savedEn })).toEqual([])
  })

  it('no content on either side, or an empty page against none → []', () => {
    expect(noCoEditing({ en: { title: 'Home' } }, { en: null })).toEqual([])
    expect(noCoEditing({ en: { content: str(doc({ type: 'paragraph' })) } }, { en: null })).toEqual([])
  })

  // covers: T9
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

  // covers: T10
  it('T10 — co-editing installed but no live copy (new page, not connected) → []', () => {
    const translations = { en: { content: str(doc(p('Changed'))) } }
    expect(unsavedContentLocales({ coEditing: true, live: null, editingLocale: 'en', translations, saved: { en: savedEn } })).toEqual([])
  })
})

const defaultTranslations = () => ({
  en: { title: 'Home', slug: 'home', content: savedEn },
  fr: { title: 'Accueil', slug: 'accueil', content: savedFr },
})

function makeRecord(translations: Record<string, any> = defaultTranslations()) {
  const deps = {
    fetchPage: vi.fn(async (id: string) => ({
      id,
      pageType: 'pages:regular',
      status: 'published',
      config: null,
      translations: JSON.parse(JSON.stringify(translations)),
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
  // covers: T1
  it('T1 — load, then edit the open language → [en]', async () => {
    const record = makeRecord()
    await record.load('p1')
    expect(unsavedOf(record)).toEqual([])

    record.state.value.translations.en.content = doc(p('Hello'), { type: 'image', attrs: { src: '/a.jpg' } })
    expect(unsavedOf(record)).toEqual(['en'])
  })

  // covers: T2
  it('T2 — load, then edit only another language → [fr], and the card names fr', async () => {
    const record = makeRecord()
    await record.load('p1')
    record.state.value.translations.fr.content = str(doc(p('Salut')))

    const locales = unsavedOf(record)
    expect(locales).toEqual(['fr'])
    const changes = listPageUnsavedChanges(record.state.value, record.savedSettings.value, locales.length > 0, 'en', null, locales)
    expect(changes).toEqual([{ field: 'content', locale: 'fr' }])
  })

  // covers: T9
  it('T9 — load a page stored as HTML: unchanged → [], edited to a doc → [en], emptied → [en]', async () => {
    const html = '<p>Old <strong>page</strong></p>'
    const record = makeRecord({ en: { title: 'Home', slug: 'home', content: html } })
    await record.load('p1')
    expect(unsavedOf(record)).toEqual([])

    record.state.value.translations.en.content = str(doc(p('Old page')))
    expect(unsavedOf(record)).toEqual(['en'])

    record.state.value.translations.en.content = ''
    expect(unsavedOf(record)).toEqual(['en'])
  })

  // covers: T5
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

  // covers: T6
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

describe('Editor.vue wiring (#5669)', () => {
  const src = readFileSync(resolve(__dirname, '../app/components/Workspace/Editor.vue'), 'utf8')
  const script = src.slice(src.indexOf('<script'), src.indexOf('</script>'))

  /** Brace depth after reading `s[i]`, starting from `depth`. */
  function depthAfter(s: string, i: number, depth: number): number {
    if (s[i] === '{') depth++
    else if (s[i] === '}') depth--
    return depth
  }
  /** Index of the `}` closing the `{` at `open`. */
  function matchingBrace(s: string, open: number): number {
    let depth = 0
    for (let i = open; i < s.length; i++) {
      depth = depthAfter(s, i, depth)
      if (depth === 0) return i
    }
    throw new Error('unbalanced braces')
  }
  /** The body of `function <name>(…) { … }`, braces matched. */
  function fnBody(name: string): string {
    const at = script.search(new RegExp(`function ${name}\\s*\\(`))
    expect(at, `function ${name} in Editor.vue`).toBeGreaterThan(-1)
    const open = script.indexOf('{', script.indexOf(')', at))
    return script.slice(open + 1, matchingBrace(script, open))
  }
  /** The argument object of the `unsavedContentLocales({ … })` call inside `contentLocales`. */
  function contentLocalesCall(): string {
    const decl = script.indexOf('const contentLocales')
    expect(decl, 'const contentLocales in Editor.vue').toBeGreaterThan(-1)
    const call = script.indexOf('unsavedContentLocales(', decl)
    expect(call).toBeGreaterThan(decl)
    const open = script.indexOf('{', call)
    return script.slice(open + 1, matchingBrace(script, open))
  }

  // covers: T1, T10
  it('contentLocales switches on co-editing from collabLocalizedContent, never a constant', () => {
    const args = contentLocalesCall()
    expect(args).toMatch(/coEditing:\s*!!collabLocalizedContent\b/)
    expect(args).toMatch(/translations:\s*state\.value\.translations\b/)
    expect(args).toMatch(/saved:\s*savedContents\.value\b/)
    expect(args).toMatch(/live:\s*collabForI18n\.value\b/)
  })

  // covers: T1
  it('isContentUnsaved is "some language is unsaved"', () => {
    expect(script).toMatch(/const isContentUnsaved = computed\(\(\) => contentLocales\.value\.length > 0\)/)
  })

  // covers: T2
  it('the unsaved card is handed contentLocales.value, so it names every unsaved language', () => {
    const at = script.indexOf('listPageUnsavedChanges(')
    expect(at).toBeGreaterThan(-1)
    const call = script.slice(at, script.indexOf('\n', at))
    expect(call).toMatch(/contentLocales\.value\)/)
  })

  // covers: T6
  it('confirmThrowAway puts every language back without co-editing, after the offline return', () => {
    const body = fnBody('confirmThrowAway')
    const reset = body.search(/if \(!collabLocalizedContent\) restoreContent\(\)/)
    expect(reset, 'restoreContent() guarded by !collabLocalizedContent').toBeGreaterThan(-1)
    const offline = body.search(/if \(throwAway === 'offline'\)/)
    const offlineReturn = body.indexOf('return', offline)
    expect(offline).toBeGreaterThan(-1)
    expect(reset).toBeGreaterThan(offlineReturn)
    // Before the settings-only early return, so a page without a live room still gets it
    const settingsOnly = body.search(/if \(throwAway === 'settings-only'\)/)
    expect(settingsOnly).toBeGreaterThan(-1)
    expect(reset).toBeLessThan(settingsOnly)
  })
})
