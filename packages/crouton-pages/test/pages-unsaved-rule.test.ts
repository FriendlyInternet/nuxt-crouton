/**
 * #5863 T1 — the pure rule behind GET /api/teams/:id/pages-unsaved: which pages
 * hold live text that differs from their last save. One test per row of the
 * agreed table (rows 1–17), on real Yjs docs seeded the way the editor seeds a
 * room (`seedYFragment`), edited with `tiptapToYFragment`, and passed as
 * `Y.encodeStateAsUpdate` — exactly what `listCollabRoomStates` returns.
 */
import { describe, it, expect, vi } from 'vitest'
import * as Y from 'yjs'
import { seedYFragment, tiptapToYFragment, yFragmentToTiptap, hasFragmentContent } from '@fyit/crouton-collab/shared/tiptap-yjs'

// Nitro auto-imports in the app (added by ./module.ts from the collab layer)
;(globalThis as any).tiptapToYFragment = tiptapToYFragment
;(globalThis as any).yFragmentToTiptap = yFragmentToTiptap
;(globalThis as any).hasFragmentContent = hasFragmentContent

const { unsavedPageIds, blockEditorPredicate, isRegularPageType } = await import('../server-collab/pages-unsaved')
const { resetLiveFragment } = await import('../server-collab/reset-live')

const para = (t: string) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })
const doc = (...content: unknown[]) => ({ type: 'doc', content })
const SAVED_EN = doc(para('Saved'))
const SAVED_NL = doc(para('Opgeslagen'))
const SAVED_FR = doc(para('Enregistré'))

type Saved = Record<string, unknown>

/** A page row whose saved content per locale is stored as the JSON string the DB holds. */
function row(id: string, saved: Saved, pageType: string | null = 'pages:regular'): any {
  const translations = Object.fromEntries(Object.entries(saved).map(([loc, c]) => [
    loc,
    { title: `T ${loc}`, slug: `s-${loc}`, content: typeof c === 'string' || c == null ? c : JSON.stringify(c) }
  ]))
  return { id, pageType, translations }
}

/** A live room opened in the editor: every locale seeded from its saved content. */
function openedRoom(saved: Saved): Y.Doc {
  const ydoc = new Y.Doc()
  for (const [loc, c] of Object.entries(saved)) {
    if (c && typeof c === 'object') seedYFragment(ydoc, `content-${loc}`, c)
  }
  return ydoc
}

/** Replace a locale's live text (a History restore, Claude's edit_page / add_layout). */
function replaceLive(ydoc: Y.Doc, loc: string, content: unknown): void {
  const fragment = ydoc.getXmlFragment(`content-${loc}`)
  ydoc.transact(() => {
    if (fragment.length > 0) fragment.delete(0, fragment.length)
    tiptapToYFragment(content, fragment)
  })
}

/** Type a paragraph at the end of a locale's live text. */
function typeInto(ydoc: Y.Doc, loc: string, text: string): void {
  tiptapToYFragment(doc(para(text)), ydoc.getXmlFragment(`content-${loc}`))
}

const room = (id: string, ydoc: Y.Doc) => ({ roomId: `pagesPages-${id}`, state: Y.encodeStateAsUpdate(ydoc) })
const allRegular = blockEditorPredicate({})
const run = (rows: any[], rooms: Array<{ roomId: string, state: Uint8Array }>, pred = allRegular) =>
  unsavedPageIds(rows, rooms, pred, 'en')

describe('unsavedPageIds — the agreed table (#5863 T1)', () => {
  it('row 1 — page never opened (no room) → not reported', () => {
    expect(run([row('P', { en: SAVED_EN })], [])).toEqual([])
  })

  it('row 2 — opened, nothing typed → not reported', () => {
    expect(run([row('P', { en: SAVED_EN, nl: SAVED_NL })], [room('P', openedRoom({ en: SAVED_EN, nl: SAVED_NL }))])).toEqual([])
  })

  it('row 3 — text typed, not saved → reported', () => {
    const live = openedRoom({ en: SAVED_EN })
    typeInto(live, 'en', 'Typed')
    expect(run([row('P', { en: SAVED_EN })], [room('P', live)])).toEqual(['P'])
  })

  it('row 4 — typed, then Save → not reported, unless another language is still unsaved', () => {
    const live = openedRoom({ en: SAVED_EN, nl: SAVED_NL })
    typeInto(live, 'en', 'Typed')
    const savedNow = { en: yFragmentToTiptap(live.getXmlFragment('content-en')), nl: SAVED_NL }
    expect(run([row('P', savedNow)], [room('P', live)])).toEqual([])

    typeInto(live, 'nl', 'Getypt')
    expect(run([row('P', savedNow)], [room('P', live)])).toEqual(['P'])
  })

  it('row 5 — typed, then reset to the last save → not reported, unless another language is still unsaved', () => {
    const live = openedRoom({ en: SAVED_EN, nl: SAVED_NL })
    typeInto(live, 'en', 'Typed')
    live.transact(() => resetLiveFragment('content-en', SAVED_EN)(live))
    expect(run([row('P', { en: SAVED_EN, nl: SAVED_NL })], [room('P', live)])).toEqual([])

    typeInto(live, 'nl', 'Getypt')
    expect(run([row('P', { en: SAVED_EN, nl: SAVED_NL })], [room('P', live)])).toEqual(['P'])
  })

  it('row 6 — typed (unsaved), then only settings saved → reported', () => {
    const live = openedRoom({ en: SAVED_EN })
    typeInto(live, 'en', 'Typed')
    const settingsSaved = row('P', { en: SAVED_EN })
    settingsSaved.translations.en.title = 'A new title'
    settingsSaved.translations.en.seoTitle = 'New SEO title'
    expect(run([settingsSaved], [room('P', live)])).toEqual(['P'])
  })

  it('row 7 — a History version restored, not saved → reported', () => {
    const live = openedRoom({ en: SAVED_EN })
    replaceLive(live, 'en', doc(para('An older version')))
    expect(run([row('P', { en: SAVED_EN })], [room('P', live)])).toEqual(['P'])
  })

  it('row 8 — the live copy changed by Claude (edit_page / add_layout), not saved → reported', () => {
    const live = openedRoom({ en: SAVED_EN })
    replaceLive(live, 'en', doc(para('Saved'), { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Claude added' }] }))
    expect(run([row('P', { en: SAVED_EN })], [room('P', live)])).toEqual(['P'])
  })

  it('row 9 — unsaved text in a language other than the one last open → reported', () => {
    const live = openedRoom({ en: SAVED_EN, nl: SAVED_NL })
    typeInto(live, 'nl', 'Niet opgeslagen')
    expect(run([row('P', { en: SAVED_EN, nl: SAVED_NL })], [room('P', live)])).toEqual(['P'])
  })

  it('row 10 — a language the room does not hold, or holds as one empty paragraph, while saved text exists → not reported', () => {
    const saved = { en: SAVED_EN, fr: SAVED_FR }
    const noFr = openedRoom({ en: SAVED_EN })
    expect(run([row('P', saved)], [room('P', noFr)])).toEqual([])

    const emptyFr = openedRoom({ en: SAVED_EN })
    tiptapToYFragment(doc({ type: 'paragraph' }), emptyFr.getXmlFragment('content-fr'))
    expect(emptyFr.getXmlFragment('content-fr').length).toBe(1)
    expect(run([row('P', saved)], [room('P', emptyFr)])).toEqual([])
  })

  it('row 11 — live text in a language that has no saved text at all → reported', () => {
    const live = openedRoom({ en: SAVED_EN })
    typeInto(live, 'fr', 'Nouveau texte')
    expect(run([row('P', { en: SAVED_EN })], [room('P', live)])).toEqual(['P'])
  })

  it('row 12 — page stored as HTML, opened, nothing typed → not reported', () => {
    // The editor converts the HTML and puts it in the room as a doc
    const live = openedRoom({ en: doc(para('Old stored text')) })
    expect(run([row('P', { en: '<p>Old stored text</p>' })], [room('P', live)])).toEqual([])
  })

  it('row 13 — page stored as HTML, typed, not saved → not reported (known limit)', () => {
    const live = openedRoom({ en: doc(para('Old stored text')) })
    typeInto(live, 'en', 'Typed')
    expect(run([row('P', { en: '<p>Old stored text</p>' })], [room('P', live)])).toEqual([])
  })

  it('row 14 — saved from elsewhere while the room still holds older text → reported', () => {
    const live = openedRoom({ en: SAVED_EN })
    expect(run([row('P', { en: doc(para('Saved from elsewhere')) })], [room('P', live)])).toEqual(['P'])
  })

  it('row 15 — room of a deleted page → ignored', () => {
    const gone = openedRoom({ en: SAVED_EN })
    typeInto(gone, 'en', 'Typed')
    expect(run([row('P', { en: SAVED_EN })], [room('DELETED', gone), room('P', openedRoom({ en: SAVED_EN }))])).toEqual([])
  })

  it('row 16 — room of another team → never', () => {
    // The rows are team A's only; team B's page X has unsaved text in a room
    const other = openedRoom({ en: SAVED_EN })
    typeInto(other, 'en', 'Typed in team B')
    expect(run([row('A1', { en: SAVED_EN })], [room('X', other)])).toEqual([])
  })

  it('row 17 — page type without a block editor → not reported', () => {
    const live = openedRoom({ en: SAVED_EN })
    typeInto(live, 'en', 'Typed')
    const pred = blockEditorPredicate([{ id: 'pages', pageTypes: [{ id: 'footer' }] }])
    expect(run([row('P', { en: SAVED_EN }, 'pages:footer')], [room('P', live)], pred)).toEqual([])
  })
})

describe('unsavedPageIds — robustness (#5863)', () => {
  it('a corrupt room skips that page with one warning; the others are still reported', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const live = openedRoom({ en: SAVED_EN })
    typeInto(live, 'en', 'Typed')
    const rows = [row('BAD', { en: SAVED_EN }), row('P', { en: SAVED_EN })]
    const rooms = [{ roomId: 'pagesPages-BAD', state: new Uint8Array([255, 1, 2, 3, 4]) }, room('P', live)]
    expect(run(rows, rooms)).toEqual(['P'])
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('a flat row (empty translations) is read under the default language', () => {
    const live = openedRoom({ en: SAVED_EN })
    const flat = { id: 'P', pageType: 'core:regular', translations: {}, title: 'T', slug: 's', content: JSON.stringify(SAVED_EN) }
    expect(run([flat], [room('P', live)])).toEqual([])
    typeInto(live, 'en', 'Typed')
    expect(run([flat], [room('P', live)])).toEqual(['P'])
  })
})

describe('blockEditorPredicate — full page-type ids (#5863)', () => {
  const apps = { pages: { id: 'pages', pageTypes: [{ id: 'footer', hasBlockContent: true }, { id: 'list' }] } }

  it('a page type with hasBlockContent matches by its full id', () => {
    expect(blockEditorPredicate(apps)('pages:footer')).toBe(true)
  })

  it('the bare page-type id never matches', () => {
    expect(blockEditorPredicate(apps)('footer')).toBe(false)
  })

  it('a type without hasBlockContent does not match', () => {
    expect(blockEditorPredicate(apps)('pages:list')).toBe(false)
  })

  it('regular pages always have a block editor', () => {
    const pred = blockEditorPredicate(undefined)
    for (const pt of ['core:regular', 'pages:regular', 'regular', null, undefined, '']) expect(pred(pt)).toBe(true)
    expect(isRegularPageType('pages:footer')).toBe(false)
  })

  it('accepts croutonApps as an array too', () => {
    expect(blockEditorPredicate(Object.values(apps))('pages:footer')).toBe(true)
  })
})
