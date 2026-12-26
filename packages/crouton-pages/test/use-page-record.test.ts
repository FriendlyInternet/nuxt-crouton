/**
 * #2323 — slice 2 of the editor split (#1640): loading, state, saving and deleting a page
 * live in `usePageRecord`, not in the editor component.
 *
 * Pinned before the move: create vs update mode, what load() does with flat API rows, the
 * error paths, what save() sends and returns, and that remove() only acts with an id.
 * Dependencies (fetch, mutations, slugify, current user) are injected, so this runs without
 * Nuxt; `usePageRecordDeps()` assembles the real ones inside the app.
 */
import { describe, it, expect, vi } from 'vitest'
import { ref } from 'vue'
import { usePageRecord, PAGE_DEFAULTS, firstRow } from '../app/composables/usePageRecord'
import { slugify } from '../../crouton-core/shared/utils/slugify'

function makeDeps(over: Partial<Parameters<typeof usePageRecord>[1]> = {}) {
  return {
    fetchPage: vi.fn(async (id: string) => ({ id, title: 'Loaded', slug: 'loaded', pageType: 'pages:regular', status: 'published', config: null })),
    create: vi.fn(async (data: any) => ({ id: 'new-1', ...data })),
    update: vi.fn(async (id: string, data: any) => ({ id, ...data })),
    deleteItems: vi.fn(async () => true),
    slugify,
    currentUserName: () => 'Ada',
    ...over,
  }
}

function make(pageId: string | null = null, deps = makeDeps(), defaultParentId: string | null = null) {
  const id = ref(pageId)
  const record = usePageRecord({ pageId: () => id.value, defaultParentId: () => defaultParentId, fallbackLocale: () => 'en' }, deps)
  return { record, id, deps }
}

describe('usePageRecord — mode and defaults', () => {
  it('starts in create mode with the page defaults', () => {
    const { record } = make()
    expect(record.action.value).toBe('create')
    expect(record.state.value).toEqual({ ...PAGE_DEFAULTS })
    expect(record.isLoading.value).toBe(false)
    expect(record.loadError.value).toBeNull()
  })

  it('is in update mode when a pageId is given, and follows it', () => {
    const { record, id } = make('p1')
    expect(record.action.value).toBe('update')
    id.value = null
    expect(record.action.value).toBe('create')
  })

  it('reset() returns to the defaults with the pre-filled parent', () => {
    const { record } = make(null, makeDeps(), 'parent-9')
    record.state.value.title = 'typed'
    record.reset()
    expect(record.state.value).toEqual({ ...PAGE_DEFAULTS, parentId: 'parent-9' })
  })
})

describe('usePageRecord — load()', () => {
  it('merges the fetched page over the defaults and rebuilds translations from flat columns', async () => {
    const { record, deps } = make('p1')
    const page = await record.load('p1')
    expect(deps.fetchPage).toHaveBeenCalledWith('p1')
    expect(page?.id).toBe('p1')
    expect(record.state.value.status).toBe('published')
    expect(record.state.value.showInNavigation).toBe(true) // default kept for a column the row lacks
    expect(record.state.value.translations).toEqual({
      en: { title: 'Loaded', slug: 'loaded', seoTitle: '', seoDescription: '', content: '' },
    })
    expect(record.isLoading.value).toBe(false)
    expect(record.loadError.value).toBeNull()
  })

  it('keeps translations the API already returns', async () => {
    const deps = makeDeps({ fetchPage: vi.fn(async () => ({ id: 'p2', translations: { nl: { title: 'Hoi' } } })) })
    const { record } = make('p2', deps)
    await record.load('p2')
    expect(record.state.value.translations).toEqual({ nl: { title: 'Hoi' } })
  })

  it('reports isLoading while the fetch is in flight', async () => {
    let release!: (v: any) => void
    const deps = makeDeps({ fetchPage: vi.fn(() => new Promise(r => { release = r })) })
    const { record } = make('p1', deps)
    const p = record.load('p1')
    expect(record.isLoading.value).toBe(true)
    release({ id: 'p1' })
    await p
    expect(record.isLoading.value).toBe(false)
  })

  it('sets loadError and returns null when the page is missing or the request fails', async () => {
    const missing = make('nope', makeDeps({ fetchPage: vi.fn(async () => null) }))
    expect(await missing.record.load('nope')).toBeNull()
    expect(missing.record.loadError.value).toBe('Page not found')

    const failing = make('p1', makeDeps({ fetchPage: vi.fn(async () => { throw new Error('boom') }) }))
    expect(await failing.record.load('p1')).toBeNull()
    expect(failing.record.loadError.value).toBe('boom')
    expect(failing.record.isLoading.value).toBe(false)

    const silent = make('p1', makeDeps({ fetchPage: vi.fn(async () => { throw new Error('') }), loadFailedMessage: () => 'Laden mislukt' }))
    await silent.record.load('p1')
    expect(silent.record.loadError.value).toBe('Laden mislukt')
  })
})

describe('usePageRecord — save()', () => {
  const edit = (record: ReturnType<typeof usePageRecord>) => {
    record.state.value.translations = { en: { title: 'Hello world', slug: '' } }
  }

  it('creates when there is no id, sending the built payload, and returns the saved page', async () => {
    const { record, deps } = make()
    edit(record)
    const r = await record.save({ showBlockEditor: false, isRegularPage: true, collabContent: null })
    expect(r).toMatchObject({ ok: true, page: { id: 'new-1', title: 'Hello world', slug: 'hello-world' } })
    expect(deps.create).toHaveBeenCalledTimes(1)
    expect(deps.update).not.toHaveBeenCalled()
    expect(deps.create.mock.calls[0][0]).not.toHaveProperty('id')
  })

  it('updates when there is an id, then refreshes the local audit fields', async () => {
    const { record, deps } = make('p1')
    await record.load('p1')
    edit(record)
    const r = await record.save({ showBlockEditor: false, isRegularPage: true, collabContent: null })
    expect(r.ok).toBe(true)
    expect(deps.update).toHaveBeenCalledWith('p1', expect.objectContaining({ title: 'Hello world' }))
    expect(record.state.value.updatedByUser).toEqual({ name: 'Ada' })
    expect(typeof record.state.value.updatedAt).toBe('number')
  })

  it('refuses without a title and sends nothing', async () => {
    const { record, deps } = make()
    const r = await record.save({ showBlockEditor: false, isRegularPage: true, collabContent: null })
    expect(r).toEqual({ ok: false, reason: 'title-required' })
    expect(deps.create).not.toHaveBeenCalled()
    expect(record.isSaving.value).toBe(false)
  })

  it('reports a failed request and clears isSaving', async () => {
    const { record } = make(null, makeDeps({ create: vi.fn(async () => { throw new Error('500') }) }))
    edit(record)
    const r = await record.save({ showBlockEditor: false, isRegularPage: true, collabContent: null })
    expect(r).toEqual({ ok: false, reason: 'request-failed' })
    expect(record.isSaving.value).toBe(false)
  })
})

describe('firstRow — unwrapping the pages endpoint', () => {
  const row = { id: 'p1' }
  it('takes the first row from an envelope, a bare array, or a single object', () => {
    expect(firstRow({ items: [row, { id: 'p2' }] })).toBe(row)
    expect(firstRow([row])).toBe(row)
    expect(firstRow(row)).toBe(row)
  })
  it('is null for an empty envelope, an empty array, or nothing', () => {
    expect(firstRow({ items: [] })).toBeNull()
    expect(firstRow([])).toBeNull()
    expect(firstRow(null)).toBeNull()
    expect(firstRow(undefined)).toBeNull()
  })
})

describe('usePageRecord — remove()', () => {
  it('deletes the loaded page and returns its id', async () => {
    const { record, deps } = make('p1')
    await record.load('p1')
    expect(await record.remove()).toBe('p1')
    expect(deps.deleteItems).toHaveBeenCalledWith(['p1'])
  })

  it('does nothing without an id', async () => {
    const { record, deps } = make()
    expect(await record.remove()).toBeNull()
    expect(deps.deleteItems).not.toHaveBeenCalled()
  })
})

describe('usePageRecord — settings unsaved (#5009)', () => {
  it('T9 — a title edit is unsaved until saved; the made-up slug in the sent data does not count', async () => {
    const deps = makeDeps({
      fetchPage: vi.fn(async (id: string) => ({ id, pageType: 'pages:regular', translations: { en: { title: 'Old', slug: '' } } })),
    })
    const { record } = make('p1', deps)
    await record.load('p1')
    expect(record.isSettingsUnsaved.value).toBe(false)

    record.state.value.translations.en.title = 'New title'
    expect(record.isSettingsUnsaved.value).toBe(true)

    const r = await record.save({ showBlockEditor: false, isRegularPage: true, collabContent: null })
    expect(r.ok).toBe(true)
    // The sent data carries a slug made from the title; the state does not.
    expect((deps.update.mock.calls[0]![1] as any).translations.en.slug).toBe('new-title')
    expect(record.isSettingsUnsaved.value).toBe(false)
  })

  it('an edit made while the save is in flight still reads as unsaved', async () => {
    let release!: (v: any) => void
    const deps = makeDeps({ update: vi.fn(() => new Promise(r => { release = r })) })
    const { record } = make('p1', deps)
    await record.load('p1')
    const pending = record.save({ showBlockEditor: false, isRegularPage: true, collabContent: null })
    record.state.value.status = 'draft'
    release({ id: 'p1' })
    await pending
    expect(record.isSettingsUnsaved.value).toBe(true)
  })

  it('T11 — restoreSettings() puts the loaded SEO description back; reset() leaves no baseline', async () => {
    const deps = makeDeps({
      fetchPage: vi.fn(async (id: string) => ({ id, translations: { en: { title: 'T', slug: 't', seoDescription: 'Loaded desc' } } })),
    })
    const { record } = make('p1', deps)
    await record.load('p1')
    record.state.value.translations.en.seoDescription = 'Edited desc'
    expect(record.isSettingsUnsaved.value).toBe(true)

    record.restoreSettings()
    expect(record.isSettingsUnsaved.value).toBe(false)
    expect(record.state.value.translations.en.seoDescription).toBe('Loaded desc')

    record.reset()
    record.state.value.translations = { en: { title: 'Typed' } }
    expect(record.isSettingsUnsaved.value).toBe(false)
    record.restoreSettings() // no baseline: does nothing
    expect(record.state.value.translations.en.title).toBe('Typed')
  })
})

describe('usePageRecord — a new page that changed asks before leaving (#5775 T2)', () => {
  const opts = { showBlockEditor: false, isRegularPage: true, collabContent: null }

  it('(regression) an untouched new page has not changed, with or without a parent', () => {
    for (const parent of [null, 'parent-9']) {
      const { record } = make(null, makeDeps(), parent)
      record.reset()
      expect(record.isNewPageChanged.value).toBe(false)
    }
  })

  it('a typed title counts; savedSettings stays null and isSettingsUnsaved false', () => {
    const { record } = make(null, makeDeps(), 'parent-9')
    record.reset()
    record.state.value.translations = { en: { title: 'Typed' } }
    expect(record.isNewPageChanged.value).toBe(true)
    expect(record.savedSettings.value).toBeNull()
    expect(record.isSettingsUnsaved.value).toBe(false)
  })

  it('after a successful create it is false, also when the title changed during the request', async () => {
    let release!: (v: any) => void
    const deps = makeDeps({ create: vi.fn(() => new Promise(r => { release = r })) })
    const { record } = make(null, deps)
    record.reset()
    record.state.value.translations = { en: { title: 'First' } }
    const pending = record.save(opts)
    record.state.value.translations.en.title = 'First, edited'
    release({ id: 'new-1' })
    expect((await pending).ok).toBe(true)
    expect(record.isNewPageChanged.value).toBe(false)
    expect(deps.create).toHaveBeenCalledTimes(1)
  })

  it('after a failed create, or an empty-title save, it stays true', async () => {
    const failing = make(null, makeDeps({ create: vi.fn(async () => { throw new Error('500') }) }))
    failing.record.reset()
    failing.record.state.value.translations = { en: { title: 'Typed' } }
    expect((await failing.record.save(opts)).ok).toBe(false)
    expect(failing.record.isNewPageChanged.value).toBe(true)

    const empty = make()
    empty.record.reset()
    empty.record.state.value.translations = { en: { content: '<p>Only text</p>' } }
    expect(await empty.record.save(opts)).toEqual({ ok: false, reason: 'title-required' })
    expect(empty.record.isNewPageChanged.value).toBe(true)
    expect(empty.deps.create).not.toHaveBeenCalled()
  })

  it('a loaded page never reads as a changed new page', async () => {
    const { record } = make('p1')
    await record.load('p1')
    record.state.value.translations.en.title = 'Edited'
    expect(record.isNewPageChanged.value).toBe(false)
  })
})

describe('usePageRecord — save sends only what changed (#5691)', () => {
  const opts = { showBlockEditor: false, isRegularPage: true, collabContent: null }
  const fetched = () => ({
    id: 'p1',
    pageType: 'pages:regular',
    status: 'published',
    visibility: 'public',
    showInNavigation: true,
    layout: 'default',
    parentId: 'p0',
    config: { hideNav: true },
    translations: {
      en: { title: 'Old', slug: 'old', seoTitle: 'S', seoDescription: 'D', content: 'a' },
      fr: { title: 'Vieux', slug: 'vieux' },
    },
  })
  async function loaded(row: Record<string, any> = fetched()) {
    const deps = makeDeps({ fetchPage: vi.fn(async () => row) })
    const { record } = make('p1', deps)
    await record.load('p1')
    return { record, deps }
  }
  const sentAt = (deps: ReturnType<typeof makeDeps>, i = 0) => deps.update.mock.calls[i]![1] as Record<string, any>

  it('T1 — only the text changed: no title, slug, SEO, page-wide field, config or publishedAt is sent', async () => {
    // covers: T1
    const { record, deps } = await loaded({ ...fetched(), publishedAt: '2026-01-01' })
    record.state.value.translations.en.content = 'a word'
    expect((await record.save(opts)).ok).toBe(true)
    const sent = sentAt(deps)
    for (const key of ['title', 'slug', 'seoTitle', 'seoDescription', 'showInNavigation', 'status', 'pageType', 'config', 'publishedAt', 'parentId', 'layout', 'visibility']) {
      expect(sent).not.toHaveProperty(key)
    }
    expect(sent.translations).toEqual({ en: { content: 'a word' } })
  })

  it('T2 — only the French title changed: fr.title goes out, en.title and the flat title do not', async () => {
    // covers: T2
    const { record, deps } = await loaded()
    record.state.value.translations.fr.title = 'Nouveau'
    await record.save(opts)
    const sent = sentAt(deps)
    expect(sent.translations.fr).toEqual({ title: 'Nouveau' })
    expect(sent.translations.en).toEqual({ content: 'a' })
    expect(sent).not.toHaveProperty('title')
  })

  it('T3 — settings switched off or emptied are sent; untouched status and layout are not', async () => {
    // covers: T3
    const { record, deps } = await loaded()
    record.state.value.showInNavigation = false
    record.state.value.translations.en.seoDescription = ''
    record.state.value.parentId = null
    await record.save(opts)
    const sent = sentAt(deps)
    expect(sent.showInNavigation).toBe(false)
    expect(sent.translations.en.seoDescription).toBe('')
    expect(sent.seoDescription).toBe('')
    expect(sent).toHaveProperty('parentId', null)
    expect(sent).not.toHaveProperty('status')
    expect(sent).not.toHaveProperty('layout')
  })

  it('T4 — a new language sends its title and made-up slug, and no en.title or flat title', async () => {
    // covers: T4
    const { record, deps } = await loaded()
    record.state.value.translations.de = { title: 'Hallo Welt' }
    await record.save(opts)
    const sent = sentAt(deps)
    expect(sent.translations.de).toEqual({ title: 'Hallo Welt', slug: 'hallo-welt' })
    expect(sent.translations.en).not.toHaveProperty('title')
    expect(sent).not.toHaveProperty('title')
  })

  it('T5 — a page loaded without translations sends the full request, but no publishedAt', async () => {
    // covers: T5
    const deps = makeDeps({
      fetchPage: vi.fn(async (id: string) => ({ id, title: 'Flat', slug: 'flat', pageType: 'pages:regular', status: 'published', config: { hideNav: true }, publishedAt: '2026-01-01' })),
    })
    const { record } = make('p1', deps)
    await record.load('p1')
    await record.save(opts)
    const sent = sentAt(deps)
    expect(sent).toMatchObject({ title: 'Flat', slug: 'flat', status: 'published', showInNavigation: true, config: { hideNav: true } })
    expect(sent).not.toHaveProperty('publishedAt')
  })

  it('T6 — one config key changed sends the whole config; an unchanged config is not sent', async () => {
    // covers: T6
    const { record, deps } = await loaded()
    await record.save(opts)
    expect(sentAt(deps, 0)).not.toHaveProperty('config')

    record.state.value.config = { ...record.state.value.config, hideAuthControls: true }
    await record.save(opts)
    expect(sentAt(deps, 1).config).toEqual({ hideNav: true, hideAuthControls: true })
  })

  it('T7 — after a new language is saved, a text-only save does not re-send its made-up slug', async () => {
    // covers: T7
    const { record, deps } = await loaded()
    record.state.value.translations.de = { title: 'Hallo Welt' }
    await record.save(opts)
    expect(sentAt(deps, 0).translations.de).toEqual({ title: 'Hallo Welt', slug: 'hallo-welt' })

    record.state.value.translations.en.content = 'a word'
    await record.save(opts)
    const second = sentAt(deps, 1)
    expect(second.translations).not.toHaveProperty('de')
    expect(second.translations.en).toEqual({ content: 'a word' })
  })

  it('creating a page still sends everything', async () => {
    const { record, deps } = make()
    record.state.value.translations = { en: { title: 'Fresh page' } }
    await record.save(opts)
    const sent = deps.create.mock.calls[0]![0] as Record<string, any>
    expect(sent).toMatchObject({ title: 'Fresh page', slug: 'fresh-page', status: 'draft', showInNavigation: true })
    expect(sent.translations).toEqual({ en: { title: 'Fresh page', slug: 'fresh-page' } })
  })
})
