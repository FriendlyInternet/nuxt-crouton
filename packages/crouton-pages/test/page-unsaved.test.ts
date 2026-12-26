/**
 * #4743 T1 — "Not saved" is derived from the live doc vs the saved content.
 *
 * The live side is produced the real way: saved content → `tiptapToYFragment`
 * into a real Y.Doc → `yFragmentToTiptap` (what the editor's
 * `getContentJson(locale)` returns). Then `usePageRecord.save()` with that live
 * content must move the baseline so it reads as saved again.
 */
import { describe, it, expect, vi } from 'vitest'
import { ref } from 'vue'
import * as Y from 'yjs'
import { tiptapToYFragment, yFragmentToTiptap } from '@fyit/crouton-collab/shared/tiptap-yjs'
import { createPageUnder, emitsSaveAfterSubmit, ghostRowCleared, newPageHasChanges, pageLeaveHasChanges, submitForLeave } from '../app/utils/page-unsaved'
import { canonicalTiptap, isLiveContentUnsaved, isPageSettingsUnsaved, listPageUnsavedChanges, PAGE_SETTINGS_FIELDS, PAGE_SETTINGS_LOCALE_FIELDS, PAGE_UNSAVED_FIELD_LABELS, pageUnsavedFieldLabelKey, pickPageSettings, restorePageSettings } from '../app/utils/page-unsaved'
import { usePageRecord, PAGE_DEFAULTS } from '../app/composables/usePageRecord'
import { savedForCompare } from '../app/utils/live-copy-html'
import { isVersionAlreadySaved } from '../app/utils/page-restore'
import { contentChanged } from '../server/utils/page-content-save'
import { Editor, Node } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import type { Schema } from '@tiptap/pm/model'
import { slugify } from '../../crouton-core/shared/utils/slugify'
import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const para = (...content: unknown[]) => ({ type: 'paragraph', content })
const text = (t: string, marks?: unknown[]) => (marks ? { type: 'text', text: t, marks } : { type: 'text', text: t })
const doc = (...content: unknown[]) => ({ type: 'doc', content })

/** Through a real live room: what the editor reads back after the page was filled. */
function liveOf(saved: unknown): unknown {
  const ydoc = new Y.Doc()
  const fragment = ydoc.getXmlFragment('content-en')
  tiptapToYFragment(typeof saved === 'string' ? JSON.parse(saved) : saved, fragment)
  return yFragmentToTiptap(fragment)
}

describe('isLiveContentUnsaved — same content is not unsaved (#4743 T1)', () => {
  it('a live copy filled from the saved doc', () => {
    const saved = doc(para(text('Hello')), { type: 'heading', attrs: { level: 2 }, content: [text('Title')] })
    expect(isLiveContentUnsaved(liveOf(saved), saved)).toBe(false)
  })

  it('a saved value stored as a JSON string', () => {
    const saved = JSON.stringify(doc(para(text('Saved'))))
    expect(isLiveContentUnsaved(liveOf(saved), saved)).toBe(false)
  })

  it('null attrs in the saved doc (the live doc drops them)', () => {
    const saved = doc({ type: 'heading', attrs: { level: 1, id: null, textAlign: undefined }, content: [text('H')] })
    expect(isLiveContentUnsaved(liveOf(saved), saved)).toBe(false)
  })

  it('split text runs with the same marks (the live doc merges them)', () => {
    const bold = [{ type: 'bold', attrs: {} }]
    const saved = doc(para(text('Hel', bold), text('lo', bold), text(''), text(' world')))
    expect(isLiveContentUnsaved(liveOf(saved), saved)).toBe(false)
  })

  it('an empty doc vs one empty paragraph, and null saved content', () => {
    expect(isLiveContentUnsaved(doc(), doc({ type: 'paragraph' }))).toBe(false)
    expect(isLiveContentUnsaved(doc({ type: 'paragraph', content: [] }), null)).toBe(false)
    expect(isLiveContentUnsaved(doc(), '')).toBe(false)
  })

  it('key order does not matter', () => {
    expect(isLiveContentUnsaved(
      { content: [{ content: [{ text: 'a', type: 'text' }], type: 'paragraph' }], type: 'doc' },
      doc(para(text('a')))
    )).toBe(false)
  })
})

describe('isLiveContentUnsaved — an edit is unsaved (#4743 T1)', () => {
  it('one edited paragraph', () => {
    const saved = doc(para(text('Hello')))
    expect(isLiveContentUnsaved(doc(para(text('Hello there'))), saved)).toBe(true)
  })

  it('an added paragraph (e.g. Claude\'s edit_page)', () => {
    const saved = doc(para(text('Hello')))
    expect(isLiveContentUnsaved(doc(para(text('Hello')), para(text('From Claude'))), saved)).toBe(true)
  })

  it('a changed mark or attribute', () => {
    expect(isLiveContentUnsaved(doc(para(text('a', [{ type: 'bold' }]))), doc(para(text('a'))))).toBe(true)
    expect(isLiveContentUnsaved(doc({ type: 'heading', attrs: { level: 3 } }), doc({ type: 'heading', attrs: { level: 2 } }))).toBe(true)
  })

  it('typing into an empty page', () => {
    expect(isLiveContentUnsaved(doc(para(text('x'))), null)).toBe(true)
  })
})

describe('canonicalTiptap', () => {
  it('turns anything that is not a doc into the empty doc', () => {
    expect(canonicalTiptap('not json')).toEqual({ type: 'doc' })
    expect(canonicalTiptap(undefined)).toEqual({ type: 'doc' })
    expect(canonicalTiptap({ type: 'paragraph' })).toEqual({ type: 'doc' })
  })
})

/**
 * #5660 browser check T6 — the editor always adds an empty paragraph after a last block
 * that isn't a paragraph (a list, an image). The live copy has it, the saved text doesn't,
 * so ONE empty paragraph at the very end is ignored on both sides.
 */
describe('isLiveContentUnsaved — the editor\'s trailing empty paragraph (#5660 T6)', () => {
  const list = { type: 'bulletList', content: [{ type: 'listItem', content: [para(text('Item'))] }] }
  const image = { type: 'image', attrs: { src: 'a.png' } }
  /** The live copy of `saved` after the editor appended its trailing empty paragraph. */
  const liveWithTrailing = (saved: Record<string, any>) => liveOf(doc(...saved.content, { type: 'paragraph' }))

  it('saved ends in a list, live is the same plus one empty paragraph → not unsaved', () => {
    const saved = doc(para(text('Intro')), list)
    expect(isLiveContentUnsaved(liveWithTrailing(saved), saved)).toBe(false)
    expect(isLiveContentUnsaved(liveWithTrailing(saved), JSON.stringify(saved))).toBe(false)
  })

  it('saved ends in an image, live is the same plus one empty paragraph → not unsaved', () => {
    const saved = doc(para(text('Intro')), image)
    expect(isLiveContentUnsaved(liveWithTrailing(saved), saved)).toBe(false)
  })

  it('stored HTML ending in a list or an image, through savedForCompare → not unsaved', () => {
    const Image = Node.create({
      name: 'image', group: 'block', atom: true,
      addAttributes: () => ({ src: { default: null } }),
      parseHTML: () => [{ tag: 'img[src]' }],
      renderHTML: ({ HTMLAttributes }) => ['img', HTMLAttributes],
    })
    const editor = new Editor({ extensions: [StarterKit, Image] })
    try {
      const schema = editor.schema as unknown as Schema
      for (const html of ['<p>Intro</p><ul><li><p>Item</p></li></ul>', '<p>Intro</p><img src="a.png">']) {
        const saved = savedForCompare(html, schema) as Record<string, any>
        expect(saved.type).toBe('doc')
        expect(saved.content.at(-1).type).not.toBe('paragraph')
        expect(isLiveContentUnsaved(liveWithTrailing(saved), saved)).toBe(false)
      }
    } finally {
      editor.destroy()
    }
  })

  it('live has an empty paragraph in the middle that saved doesn\'t → unsaved', () => {
    const saved = doc(para(text('A')), para(text('B')))
    expect(isLiveContentUnsaved(liveOf(doc(para(text('A')), { type: 'paragraph' }, para(text('B')))), saved)).toBe(true)
  })

  it('live has text in the last paragraph that saved doesn\'t → unsaved', () => {
    const saved = doc(para(text('Intro')), list)
    expect(isLiveContentUnsaved(liveOf(doc(para(text('Intro')), list, para(text('More')))), saved)).toBe(true)
  })

  it('two empty paragraphs at the end vs none → unsaved (only one is ignored)', () => {
    const saved = doc(para(text('Intro')), list)
    expect(isLiveContentUnsaved(liveOf(doc(para(text('Intro')), list, { type: 'paragraph' }, { type: 'paragraph' })), saved)).toBe(true)
  })

  it('Save\'s change check and History\'s "already saved" follow the same rule', () => {
    const saved = doc(para(text('Intro')), list)
    const live = liveWithTrailing(saved)
    expect(contentChanged(JSON.stringify(saved), JSON.stringify(live))).toBe(false)
    expect(contentChanged(JSON.stringify(saved), JSON.stringify(doc(para(text('Intro')), list, para(text('More')))))).toBe(true)
    expect(isVersionAlreadySaved(live, JSON.stringify(saved))).toBe(true)
  })
})

describe('usePageRecord — the saved baseline follows load and save (#4743 T1)', () => {
  it('after Save with the live content, it is no longer unsaved', async () => {
    const savedDoc = doc(para(text('Saved')))
    const deps = {
      fetchPage: vi.fn(async (id: string) => ({
        id, pageType: 'pages:regular', status: 'draft',
        translations: { en: { title: 'T', slug: 't', content: JSON.stringify(savedDoc) } }
      })),
      create: vi.fn(async (data: any) => data),
      update: vi.fn(async (id: string, data: any) => ({ id, ...data })),
      deleteItems: vi.fn(async () => true),
      slugify,
      currentUserName: () => 'Ada'
    }
    const id = ref<string | null>('p1')
    const record = usePageRecord({ pageId: () => id.value, fallbackLocale: () => 'en' }, deps)
    await record.load('p1')

    // Filled from the saved page → not unsaved
    expect(isLiveContentUnsaved(liveOf(savedDoc), record.savedContent('en'))).toBe(false)

    // One edit in the live copy → unsaved
    const live = doc(para(text('Saved and edited')))
    expect(isLiveContentUnsaved(live, record.savedContent('en'))).toBe(true)

    // Save with that live content (what the editor's handleSubmit passes) → saved again
    const result = await record.save({ showBlockEditor: true, isRegularPage: true, collabContent: { en: live } })
    expect(result.ok).toBe(true)
    expect(isLiveContentUnsaved(live, record.savedContent('en'))).toBe(false)
  })

  it('a locale with no saved content reads as null', async () => {
    const id = ref<string | null>(null)
    const record = usePageRecord({ pageId: () => id.value, fallbackLocale: () => 'en' }, {
      fetchPage: async () => null, create: async (d: any) => d, update: async () => ({}),
      deleteItems: async () => true, slugify, currentUserName: () => 'Ada'
    })
    expect(record.savedContent('nl')).toBeNull()
  })
})

/**
 * #5009 — the settings half of "Not saved": Settings/SEO/toolbar fields vs the snapshot
 * taken from the page state on load and after a save.
 */
describe('isPageSettingsUnsaved (#5009)', () => {
  // The shape a loaded staging row gives: nulls over the defaults, locales without title/slug.
  const loaded = () => ({
    id: 'p1',
    pageType: 'pages:regular',
    parentId: null,
    showInNavigation: true,
    layout: null,
    ogImage: null,
    robots: null,
    status: 'published',
    visibility: 'public',
    config: null as Record<string, unknown> | null,
    updatedAt: 1,
    translations: {
      en: { title: 'Home', slug: 'home', seoTitle: 'Home SEO', seoDescription: '', content: doc(para(text('Hi'))) },
      fr: { title: 'Accueil', slug: 'accueil', content: doc(para(text('Salut'))) },
      nl: { content: doc(para(text('Hoi'))) },
    } as Record<string, Record<string, unknown>>,
  } as Record<string, any>)

  it('T1 — a freshly picked snapshot is not unsaved', () => {
    const state = loaded()
    expect(isPageSettingsUnsaved(state, pickPageSettings(state))).toBe(false)
  })

  it('no snapshot (create mode, loading) is never unsaved', () => {
    const state = loaded()
    state.translations.en.title = 'Changed'
    expect(isPageSettingsUnsaved(state, null)).toBe(false)
  })

  it('T2 — a changed fr title is unsaved, and changing it back is not', () => {
    const state = loaded()
    const saved = pickPageSettings(state)
    state.translations.fr.title = 'Bienvenue'
    expect(isPageSettingsUnsaved(state, saved)).toBe(true)
    state.translations.fr.title = 'Accueil'
    expect(isPageSettingsUnsaved(state, saved)).toBe(false)
  })

  it('T3 — a changed nl seoDescription is unsaved', () => {
    const state = loaded()
    const saved = pickPageSettings(state)
    state.translations.nl.seoDescription = 'Een pagina'
    expect(isPageSettingsUnsaved(state, saved)).toBe(true)
  })

  it('T4 — a changed showInNavigation, or parentId, is unsaved', () => {
    const a = loaded()
    const savedA = pickPageSettings(a)
    a.showInNavigation = false
    expect(isPageSettingsUnsaved(a, savedA)).toBe(true)

    const b = loaded()
    const savedB = pickPageSettings(b)
    b.parentId = 'parent-2'
    expect(isPageSettingsUnsaved(b, savedB)).toBe(true)
  })

  it('T5 — a changed status is unsaved', () => {
    const state = loaded()
    const saved = pickPageSettings(state)
    state.status = 'draft'
    expect(isPageSettingsUnsaved(state, saved)).toBe(true)
  })

  it('T6 — updatedAt, updatedByUser and content are not part of it', () => {
    const state = loaded()
    const saved = pickPageSettings(state)
    state.updatedAt = 999
    state.updatedByUser = { name: 'Ada' }
    state.translations.en.content = doc(para(text('Edited content')))
    expect(isPageSettingsUnsaved(state, saved)).toBe(false)
  })

  it('T7 — undefined vs \'\' and null vs a missing key are the same empty value', () => {
    const state = loaded()
    state.translations.en.seoTitle = undefined
    const saved = pickPageSettings(state)
    state.translations.en.seoTitle = ''
    delete state.layout
    expect(isPageSettingsUnsaved(state, saved)).toBe(false)
  })

  it('T8 — a missing hideNav vs false, and config null vs {}, are not unsaved', () => {
    const state = loaded()
    const saved = pickPageSettings(state)
    state.config = {}
    expect(isPageSettingsUnsaved(state, saved)).toBe(false)
    state.config = { hideNav: false }
    expect(isPageSettingsUnsaved(state, saved)).toBe(false)
    state.config = { hideNav: true }
    expect(isPageSettingsUnsaved(state, saved)).toBe(true)
  })

  it('other config keys are in the compare too (#5607)', () => {
    const state = loaded()
    state.config = { collection: 'a' }
    const saved = pickPageSettings(state)
    state.config.collection = 'b'
    expect(isPageSettingsUnsaved(state, saved)).toBe(true)
  })

  it('the snapshot is a copy: later state edits do not move it', () => {
    const state = loaded()
    const saved = pickPageSettings(state)
    state.translations.en.title = 'Changed'
    expect(saved.translations.en!.title).toBe('Home')
  })

  it('T10 — restorePageSettings puts the listed fields and the config back for all locales and leaves content alone', () => {
    const state = loaded()
    state.config = { hideNav: false, collection: 'keep' }
    const saved = pickPageSettings(state)
    const enContent = state.translations.en.content
    const frContent = state.translations.fr.content

    state.translations.en.title = 'Changed'
    state.translations.nl.seoDescription = 'Nieuw'
    state.robots = 'noindex'
    state.config.hideNav = true
    state.config.collection = 'edited'
    state.translations.de = { title: 'Neu', slug: 'neu', content: doc(para(text('Hallo'))) }
    expect(isPageSettingsUnsaved(state, saved)).toBe(true)

    restorePageSettings(state, saved)

    expect(isPageSettingsUnsaved(state, saved)).toBe(false)
    expect(state.translations.en.title).toBe('Home')
    expect(state.translations.nl.seoDescription).toBeUndefined()
    expect(state.robots).toBeNull()
    expect(state.config.hideNav).toBe(false)
    expect(state.config.collection).toBe('keep')
    expect(state.translations.de.title).toBeUndefined()
    expect(state.translations.de.slug).toBeUndefined()
    expect(state.translations.de.content).toEqual(doc(para(text('Hallo'))))
    expect(state.translations.en.content).toBe(enContent)
    expect(state.translations.fr.content).toBe(frContent)
  })
})

// #5025 — the History card's list: exactly the fields isPageSettingsUnsaved compares, plus content.
describe('listPageUnsavedChanges — what is unsaved, field by field (#5025 T1)', () => {
  const loaded = () => ({
    id: 'p1',
    pageType: 'pages:regular',
    parentId: null,
    showInNavigation: true,
    layout: null,
    ogImage: null,
    robots: null,
    status: 'published',
    visibility: 'public',
    config: null as Record<string, unknown> | null,
    translations: {
      fr: { title: 'Welcome', slug: 'welcome', seoTitle: undefined, content: doc(para(text('Salut'))) },
      nl: { title: 'Welkom', slug: 'welkom', seoDescription: 'Oud', content: doc(para(text('Hoi'))) },
    } as Record<string, Record<string, unknown>>,
  } as Record<string, any>)

  interface Case { name: string, build: () => { state: Record<string, any>, saved: ReturnType<typeof pickPageSettings> }, contentUnsaved: boolean, expected: unknown[] }

  const cases: Case[] = [
    {
      name: 'freshly loaded → []',
      build: () => { const state = loaded(); return { state, saved: pickPageSettings(state) } },
      contentUnsaved: false,
      expected: [],
    },
    {
      name: 'fr title Welcome → Welkom → one entry with from/to',
      build: () => { const state = loaded(); const saved = pickPageSettings(state); state.translations.fr.title = 'Welkom'; return { state, saved } },
      contentUnsaved: false,
      expected: [{ field: 'title', locale: 'fr', from: 'Welcome', to: 'Welkom' }],
    },
    {
      name: 'nl seoDescription changed → one entry, no from/to',
      build: () => { const state = loaded(); const saved = pickPageSettings(state); state.translations.nl.seoDescription = 'Nieuw'; return { state, saved } },
      contentUnsaved: false,
      expected: [{ field: 'seoDescription', locale: 'nl' }],
    },
    {
      name: 'showInNavigation true → false → one entry, no locale',
      build: () => { const state = loaded(); const saved = pickPageSettings(state); state.showInNavigation = false; return { state, saved } },
      contentUnsaved: false,
      expected: [{ field: 'showInNavigation' }],
    },
    {
      name: 'content unsaved (fr) + fr title changed → title fr, then content fr',
      build: () => { const state = loaded(); const saved = pickPageSettings(state); state.translations.fr.title = 'Welkom'; return { state, saved } },
      contentUnsaved: true,
      expected: [{ field: 'title', locale: 'fr', from: 'Welcome', to: 'Welkom' }, { field: 'content', locale: 'fr' }],
    },
    {
      name: 'seoTitle saved undefined, state \'\' → []',
      build: () => { const state = loaded(); const saved = pickPageSettings(state); state.translations.fr.seoTitle = ''; return { state, saved } },
      contentUnsaved: false,
      expected: [],
    },
    {
      name: 'config.hideNav saved undefined, state false → []',
      build: () => { const state = loaded(); const saved = pickPageSettings(state); state.config = { hideNav: false }; return { state, saved } },
      contentUnsaved: false,
      expected: [],
    },
    {
      name: 'config.hideNav undefined → true → one entry',
      build: () => { const state = loaded(); const saved = pickPageSettings(state); state.config = { hideNav: true }; return { state, saved } },
      contentUnsaved: false,
      expected: [{ field: 'hideNav' }],
    },
    {
      name: 'content unsaved only → one content entry',
      build: () => { const state = loaded(); return { state, saved: pickPageSettings(state) } },
      contentUnsaved: true,
      expected: [{ field: 'content', locale: 'fr' }],
    },
  ]

  // covers: T1
  for (const c of cases) {
    it(c.name, () => {
      const { state, saved } = c.build()
      expect(listPageUnsavedChanges(state, saved, c.contentUnsaved, 'fr')).toEqual(c.expected)
    })
  }

  // covers: T1
  it('consistency: the list is empty exactly when settings and content are both saved', () => {
    for (const c of cases) {
      const { state, saved } = c.build()
      const list = listPageUnsavedChanges(state, saved, c.contentUnsaved, 'fr')
      expect(list.length === 0, c.name).toBe(!isPageSettingsUnsaved(state, saved) && !c.contentUnsaved)
    }
  })

  // covers: T1
  it('no snapshot (create mode): only the content entry can appear', () => {
    const state = loaded()
    state.translations.fr.title = 'Changed'
    expect(listPageUnsavedChanges(state, null, false, 'fr')).toEqual([])
    expect(listPageUnsavedChanges(state, null, true, 'fr')).toEqual([{ field: 'content', locale: 'fr' }])
  })

  // covers: T7 (#5070)
  it('a restored fr copy with fr content unsaved → the fr content entry carries restoredAt', () => {
    const state = loaded()
    const saved = pickPageSettings(state)
    expect(listPageUnsavedChanges(state, saved, true, 'fr', { locale: 'fr', createdAt: '2026-12-09T18:02:00Z' }))
      .toEqual([{ field: 'content', locale: 'fr', restoredAt: '2026-12-09T18:02:00Z' }])
  })

  // covers: T7 (#5070)
  it('a restored nl copy while editing fr → the fr entry has no restoredAt', () => {
    const state = loaded()
    const saved = pickPageSettings(state)
    expect(listPageUnsavedChanges(state, saved, true, 'fr', { locale: 'nl', createdAt: 1 }))
      .toEqual([{ field: 'content', locale: 'fr' }])
  })

  // covers: T7 (#5070)
  it('without a restored copy the output is unchanged, and saved content gets no restoredAt', () => {
    const state = loaded()
    const saved = pickPageSettings(state)
    expect(listPageUnsavedChanges(state, saved, true, 'fr')).toEqual([{ field: 'content', locale: 'fr' }])
    expect(listPageUnsavedChanges(state, saved, true, 'fr', null)).toEqual([{ field: 'content', locale: 'fr' }])
    expect(listPageUnsavedChanges(state, saved, false, 'fr', { locale: 'fr', createdAt: 1 })).toEqual([])
  })

  // covers: T1
  it('a locale added since the save lists its new title with an empty from', () => {
    const state = loaded()
    const saved = pickPageSettings(state)
    state.translations.de = { title: 'Willkommen' }
    expect(listPageUnsavedChanges(state, saved, false, 'fr')).toEqual([{ field: 'title', locale: 'de', from: '', to: 'Willkommen' }])
  })
})

describe('the whole page config is in the compare (#5607)', () => {
  // Shaped like the seeded binder page "Nature" (pocs/collection-pages/crouton.pages.json)
  const binder = () => ({
    id: 'p1',
    pageType: 'pages:collection-binder',
    parentId: null,
    showInNavigation: true,
    layout: null,
    ogImage: '',
    robots: null,
    status: 'published',
    visibility: 'public',
    config: { collection: 'articles', sortField: 'order', filter: { field: 'topic', value: 'nature' } } as Record<string, any>,
    translations: {
      en: { title: 'Nature', slug: 'nature', content: null },
    } as Record<string, Record<string, unknown>>,
  } as Record<string, any>)

  const edits: Array<[string, (c: Record<string, any>) => void]> = [
    ['filter.value', c => { c.filter = { ...c.filter, value: 'cities' } }],
    ['collection', c => { c.collection = 'events' }],
    ['sortField', c => { c.sortField = 'date' }],
    ['groupBy', c => { c.groupBy = 'topic' }],
    ['itemId', c => { c.itemId = 'item-1' }],
    ['headerMedia', c => { c.headerMedia = true }],
    ['requiredScope', c => { c.requiredScope = 'members' }],
  ]

  it.each(edits)('T1 — changing %s reads as unsaved', (_name, edit) => {
    const state = binder()
    const saved = pickPageSettings(state)
    edit(state.config)
    expect(isPageSettingsUnsaved(state, saved)).toBe(true)
  })

  it.each(edits)('T2 — changing %s back reads as saved', (_name, edit) => {
    const state = binder()
    const saved = pickPageSettings(state)
    const original = JSON.parse(JSON.stringify(state.config))
    edit(state.config)
    state.config = original
    expect(isPageSettingsUnsaved(state, saved)).toBe(false)
  })

  it('T3 — empty, missing, the sortOrder default and key order compare equal', () => {
    const state = binder()
    state.config = null
    const savedNull = pickPageSettings(state)
    state.config = {}
    expect(isPageSettingsUnsaved(state, savedNull)).toBe(false)
    state.config = { groupBy: null, sortField: '', headerMedia: false }
    expect(isPageSettingsUnsaved(state, savedNull)).toBe(false)
    state.config = { sortOrder: 'asc' }
    expect(isPageSettingsUnsaved(state, savedNull)).toBe(false)
    expect(listPageUnsavedChanges(state, savedNull, false, 'en')).toEqual([])
    state.config = { sortOrder: 'desc' }
    expect(isPageSettingsUnsaved(state, savedNull)).toBe(true)

    const other = binder()
    const saved = pickPageSettings(other)
    other.config = { filter: { value: 'nature', field: 'topic' }, sortField: 'order', collection: 'articles' }
    expect(isPageSettingsUnsaved(other, saved)).toBe(false)
  })

  it('a config stored as a JSON string compares like the object', () => {
    const state = binder()
    const saved = pickPageSettings(state)
    state.config = JSON.stringify(state.config)
    expect(isPageSettingsUnsaved(state, saved)).toBe(false)
  })

  it('T4 — unnamed config keys read as unsaved, as ONE Page Settings entry', () => {
    const state = binder()
    const saved = pickPageSettings(state)
    state.config = { ...state.config, somethingNew: 1, layout: 'x' }
    expect(isPageSettingsUnsaved(state, saved)).toBe(true)
    expect(listPageUnsavedChanges(state, saved, false, 'en')).toEqual([{ field: 'config' }])
  })

  it('T5 — reset puts the saved config back as a fresh object; keys added since are gone', () => {
    const state = binder()
    const saved = pickPageSettings(state)
    const content = { type: 'doc' }
    state.translations.en.content = content
    state.config.collection = 'events'
    state.config.filter = { field: 'topic', value: 'cities' }
    state.config.somethingNew = 1
    const before = state.config

    restorePageSettings(state, saved)

    expect(state.config).toEqual({ collection: 'articles', sortField: 'order', filter: { field: 'topic', value: 'nature' } })
    expect(state.config).not.toBe(before)
    expect(state.config).not.toBe(saved.config)
    expect('somethingNew' in state.config).toBe(false)
    expect(state.translations.en.content).toBe(content)
    expect(isPageSettingsUnsaved(state, saved)).toBe(false)
  })

  it('T6 — the list names each changed config key and agrees with the flag', () => {
    const state = binder()
    const saved = pickPageSettings(state)
    expect(listPageUnsavedChanges(state, saved, false, 'en')).toEqual([])
    state.config = {
      collection: 'events',
      sortField: 'date',
      sortOrder: 'desc',
      groupBy: 'topic',
      filter: { field: 'topic', value: 'cities' },
      headerMedia: true,
      itemId: 'x',
      hideNav: true,
    }
    const fields = listPageUnsavedChanges(state, saved, false, 'en').map(c => c.field)
    expect(fields).toEqual(['collection', 'filter', 'groupBy', 'headerMedia', 'hideNav', 'itemId', 'sortField', 'sortOrder'])
    expect(isPageSettingsUnsaved(state, saved)).toBe(true)
  })

  it('T6 — every unsaved label resolves in en, fr and nl', () => {
    const here = dirname(fileURLToPath(import.meta.url))
    const keys = new Set([
      ...Object.values(PAGE_UNSAVED_FIELD_LABELS),
      ...[...PAGE_SETTINGS_FIELDS, ...PAGE_SETTINGS_LOCALE_FIELDS].map(pageUnsavedFieldLabelKey),
    ])
    for (const loc of ['en', 'fr', 'nl']) {
      const messages = JSON.parse(readFileSync(resolve(here, `../i18n/locales/${loc}.json`), 'utf8'))
      const missing = [...keys].filter(k => typeof k.split('.').reduce((o: any, part) => o?.[part], messages) !== 'string')
      expect(missing, loc).toEqual([])
    }
  })
})

describe('pageLeaveHasChanges — when leaving a page in the workspace asks (#5740 T3)', () => {
  const saved = { isNew: false, settingsUnsaved: false, contentUnsaved: false, coEditing: false }

  it('a saved page with nothing changed does not ask', () => {
    expect(pageLeaveHasChanges(saved)).toBe(false)
  })

  it('a Settings/SEO field changed asks, with or without co-editing', () => {
    expect(pageLeaveHasChanges({ ...saved, settingsUnsaved: true })).toBe(true)
    expect(pageLeaveHasChanges({ ...saved, settingsUnsaved: true, coEditing: true })).toBe(true)
  })

  it('changed text asks only without co-editing', () => {
    expect(pageLeaveHasChanges({ ...saved, contentUnsaved: true, coEditing: true })).toBe(false)
    expect(pageLeaveHasChanges({ ...saved, contentUnsaved: true, coEditing: false })).toBe(true)
  })

  it('a new page asks only when it changed (#5775), whatever the saved-page flags say', () => {
    const fresh = { isNew: true, settingsUnsaved: true, contentUnsaved: true, coEditing: false }
    expect(pageLeaveHasChanges({ ...fresh, newPageChanged: false })).toBe(false)
    expect(pageLeaveHasChanges({ ...fresh })).toBe(false)
    expect(pageLeaveHasChanges({ ...fresh, newPageChanged: true })).toBe(true)
    expect(pageLeaveHasChanges({ ...fresh, newPageChanged: true, coEditing: true })).toBe(true)
  })
})

describe('newPageHasChanges — a new page counts once anything was typed (#5775 T1)', () => {
  const untouched = (parentId: string | null = null) => ({ ...PAGE_DEFAULTS, parentId })
  const leave = (state: Record<string, any>, baseline: ReturnType<typeof pickPageSettings>, coEditing: boolean) =>
    pageLeaveHasChanges({ isNew: true, newPageChanged: newPageHasChanges(state, baseline), settingsUnsaved: false, contentUnsaved: false, coEditing })

  it('(regression) an untouched new page does not ask, with or without a pre-filled parent', () => {
    for (const parent of [null, 'parent-9']) {
      const state = untouched(parent)
      const baseline = pickPageSettings(state)
      expect(leave(state, baseline, false)).toBe(false)
      expect(leave(state, baseline, true)).toBe(false)
    }
  })

  it('a title typed asks', () => {
    const state: Record<string, any> = untouched()
    const baseline = pickPageSettings(state)
    state.translations = { en: { title: 'Hello' } }
    expect(leave(state, baseline, false)).toBe(true)
  })

  it('only text typed asks, with co-editing and without', () => {
    const state: Record<string, any> = untouched()
    const baseline = pickPageSettings(state)
    state.translations = { nl: { content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hoi' }] }] } } }
    expect(leave(state, baseline, false)).toBe(true)
    expect(leave(state, baseline, true)).toBe(true)
  })

  it('an empty TipTap doc (one empty paragraph) is no text', () => {
    const state: Record<string, any> = untouched()
    const baseline = pickPageSettings(state)
    state.translations = { en: { content: { type: 'doc', content: [{ type: 'paragraph' }] } } }
    expect(newPageHasChanges(state, baseline)).toBe(false)
  })

  it('a setting changed asks', () => {
    const state: Record<string, any> = untouched()
    const baseline = pickPageSettings(state)
    state.visibility = 'private'
    expect(newPageHasChanges(state, baseline)).toBe(true)
  })
})

describe('emitsSaveAfterSubmit — the guard\'s save on a new page does not open it (#5775 T1)', () => {
  it.each([
    [true, true, false],
    [false, true, true],
    [true, false, true],
    [false, false, true],
  ])('fromLeaveGuard=%s isNew=%s → %s', (fromLeaveGuard, isNew, expected) => {
    expect(emitsSaveAfterSubmit({ fromLeaveGuard, isNew })).toBe(expected)
  })
})

describe('submitForLeave — the flag is set only while the guard\'s submit runs (#5775 T1)', () => {
  it('true during submit, false after it resolves', async () => {
    let flag = false
    const seen: boolean[] = []
    await submitForLeave({ setFlag: (v) => { flag = v }, submit: async () => { seen.push(flag) } })
    expect(seen).toEqual([true])
    expect(flag).toBe(false)
  })

  it('false after submit rejects', async () => {
    let flag = false
    await expect(submitForLeave({ setFlag: (v) => { flag = v }, submit: async () => { throw new Error('boom') } })).rejects.toThrow('boom')
    expect(flag).toBe(false)
  })
})

describe('ghostRowCleared — the grey row goes when create mode is left (#5775 T1)', () => {
  it.each([
    ['create', 'view', true],
    ['create', 'edit', true],
    ['create', 'create', false],
    ['edit', 'view', false],
    [undefined, 'create', false],
  ])('%s → %s: %s', (prev, next, expected) => {
    expect(ghostRowCleared(prev, next)).toBe(expected)
  })
})

describe('createPageUnder — « + » under a parent waits for the answer (#5740 T3)', () => {
  it('create() sees the picked parent, and the grey row is shown after', async () => {
    let parent: string | null = 'previous'
    const seen: Array<string | null> = []
    const order: string[] = []
    const ok = await createPageUnder('p-9', {
      setParent: (id) => { parent = id },
      create: async () => { seen.push(parent); order.push('create'); return true },
      setGhost: (id) => { order.push(`ghost:${id}`) },
    })
    expect(ok).toBe(true)
    expect(seen).toEqual(['p-9'])
    expect(order).toEqual(['create', 'ghost:p-9'])
  })

  it('create() answered no: no grey row', async () => {
    const setGhost = vi.fn()
    const ok = await createPageUnder('p-9', { setParent: () => {}, create: async () => false, setGhost })
    expect(ok).toBe(false)
    expect(setGhost).not.toHaveBeenCalled()
  })
})
