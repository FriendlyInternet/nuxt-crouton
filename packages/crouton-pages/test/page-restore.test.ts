/**
 * #5070 — « Restaurer cette version »: a kept text copy (#5053) goes back into the editor as
 * an unsaved change of its language. Rule: restoring never saves.
 *
 * The helper (`app/utils/page-restore.ts`) runs for real, against a real `usePageRecord`
 * on spy deps (as in use-page-record.test.ts) for the never-saves rule. Editor.vue can't be
 * mounted here (vitest.config.ts stubs every .vue), so its wiring is checked from its source.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { ref } from 'vue'
import { isVersionAlreadySaved, parseVersionContent, restorePageVersion, versionPreviewText, type RestoredVersion } from '../app/utils/page-restore'
import { listPageUnsavedChanges } from '../app/utils/page-unsaved'
import { usePageRecord } from '../app/composables/usePageRecord'
import { slugify } from '../../crouton-core/shared/utils/slugify'

const para = (...content: unknown[]) => ({ type: 'paragraph', content })
const text = (t: string) => ({ type: 'text', text: t })
const doc = (...content: unknown[]) => ({ type: 'doc', content })

const SAVED = doc(para(text('Bonjour tout le monde')))
const OLDER = doc(para(text('Bienvenue sur notre site')))
const CREATED = '2026-12-09T18:02:00Z'

function setup(saved: unknown = SAVED) {
  const collab = { setContentJson: vi.fn() }
  const editingLocale = ref('nl')
  const restoredVersion = ref<RestoredVersion | null>(null)
  const savedContent = (loc: string) => (loc === 'fr' ? JSON.stringify(saved) : null)
  return { collab, editingLocale, restoredVersion, savedContent }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('restorePageVersion — puts a kept copy into the live editor (#5070)', () => {
  // covers: T3
  it('a fr copy that differs from the saved fr text → set once, editing fr, remembered', () => {
    const s = setup()
    const out = restorePageVersion({ version: { locale: 'fr', content: JSON.stringify(OLDER), createdAt: CREATED }, ...s })
    expect(out).toEqual({ data: { locale: 'fr' }, error: null })
    expect(s.collab.setContentJson).toHaveBeenCalledTimes(1)
    expect(s.collab.setContentJson).toHaveBeenCalledWith('fr', OLDER, true)
    expect(s.editingLocale.value).toBe('fr')
    expect(s.restoredVersion.value).toEqual({ locale: 'fr', createdAt: CREATED })
  })

  // covers: T3
  it.each([
    ['not JSON', '{not json'],
    ['JSON but not a doc', JSON.stringify({ type: 'paragraph' })],
    ['a JSON string', JSON.stringify('hello')],
  ])('%s → nothing set, refs unchanged, error invalid', (_name, content) => {
    const s = setup()
    const out = restorePageVersion({ version: { locale: 'fr', content, createdAt: CREATED }, ...s })
    expect(out).toEqual({ data: null, error: 'invalid' })
    expect(s.collab.setContentJson).not.toHaveBeenCalled()
    expect(s.editingLocale.value).toBe('nl')
    expect(s.restoredVersion.value).toBeNull()
  })

  // covers: T3
  it('parseVersionContent refuses anything that is not a doc', () => {
    expect(parseVersionContent(JSON.stringify(OLDER))).toEqual({ data: OLDER, error: null })
    expect(parseVersionContent('nope')).toEqual({ data: null, error: 'invalid' })
    expect(parseVersionContent('null')).toEqual({ data: null, error: 'invalid' })
    expect(parseVersionContent('[]')).toEqual({ data: null, error: 'invalid' })
  })
})

describe('versionPreviewText — the confirm\'s first lines (#5070)', () => {
  // covers: T3
  it('text nodes plus block text kept in attrs; ids, urls and enums left out', () => {
    const d = doc(
      { type: 'heroBlock', attrs: { id: 'blk_1', title: 'Grand ouvert ce soir', image: 'https://x.test/a.jpg', align: 'center' } },
      para(text('Bonjour'), text(' le monde')),
    )
    expect(versionPreviewText(d)).toBe('Grand ouvert ce soir Bonjour  le monde'.replace(/\s+/g, ' '))
  })

  // covers: T3
  it('cuts at 150 characters with …', () => {
    const long = 'mot '.repeat(100)
    const out = versionPreviewText(doc(para(text(long))))
    expect(out.endsWith('…')).toBe(true)
    expect(out.length).toBeLessThanOrEqual(151)
    expect(versionPreviewText(doc(para(text('court'))))).toBe('court')
  })
})

describe('rule — restoring never saves (#5070)', () => {
  // covers: T4
  it('no $fetch, no update, no create; the saved fr text is the same before and after', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('$fetch', fetchSpy)
    const deps = {
      fetchPage: vi.fn(async (id: string) => ({
        id, pageType: 'pages:regular', status: 'draft',
        translations: { fr: { title: 'Accueil', slug: 'accueil', content: JSON.stringify(SAVED) } },
      })),
      create: vi.fn(async (data: any) => data),
      update: vi.fn(async (id: string, data: any) => ({ id, ...data })),
      deleteItems: vi.fn(async () => true),
      slugify,
      currentUserName: () => 'Ada',
    }
    const record = usePageRecord({ pageId: () => 'p1', fallbackLocale: () => 'fr' }, deps)
    await record.load('p1')
    deps.fetchPage.mockClear()
    const before = record.savedContent('fr')

    const collab = { setContentJson: vi.fn() }
    const restoredVersion = ref<RestoredVersion | null>(null)
    restorePageVersion({
      version: { locale: 'fr', content: JSON.stringify(OLDER), createdAt: CREATED },
      collab, savedContent: record.savedContent, editingLocale: ref('fr'), restoredVersion,
    })

    expect(collab.setContentJson).toHaveBeenCalledTimes(1)
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(deps.update).not.toHaveBeenCalled()
    expect(deps.create).not.toHaveBeenCalled()
    expect(deps.fetchPage).not.toHaveBeenCalled()
    expect(record.savedContent('fr')).toEqual(before)
    expect(restoredVersion.value).toEqual({ locale: 'fr', createdAt: CREATED })
  })
})

describe('a copy equal to the saved text changes nothing visible (#5070)', () => {
  // Same doc as SAVED, keys in another order
  const reordered = JSON.stringify({ content: [{ content: [{ text: 'Bonjour tout le monde', type: 'text' }], type: 'paragraph' }], type: 'doc' })

  // covers: T5
  it('the confirm\'s "already saved" check is true and restoredVersion stays null', () => {
    const s = setup()
    expect(isVersionAlreadySaved(JSON.parse(reordered), s.savedContent('fr'))).toBe(true)
    expect(isVersionAlreadySaved(OLDER, s.savedContent('fr'))).toBe(false)
    restorePageVersion({ version: { locale: 'fr', content: reordered, createdAt: CREATED }, ...s })
    expect(s.restoredVersion.value).toBeNull()
  })

  // covers: T5
  it('a value set by an earlier restore stays as it was', () => {
    const s = setup()
    s.restoredVersion.value = { locale: 'fr', createdAt: 'earlier' }
    restorePageVersion({ version: { locale: 'fr', content: reordered, createdAt: CREATED }, ...s })
    expect(s.restoredVersion.value).toEqual({ locale: 'fr', createdAt: 'earlier' })
  })

  // covers: T5
  it('a later typed fr change lists the fr content entry with no restoredAt', () => {
    const s = setup()
    restorePageVersion({ version: { locale: 'fr', content: reordered, createdAt: CREATED }, ...s })
    expect(listPageUnsavedChanges({}, null, true, 'fr', s.restoredVersion.value)).toEqual([{ field: 'content', locale: 'fr' }])
  })
})

describe('Editor.vue wiring (#5070)', () => {
  const src = readFileSync(resolve(__dirname, '../app/components/Workspace/Editor.vue'), 'utf8')
  const script = src.slice(src.indexOf('<script'), src.indexOf('</script>'))

  /** The body of `function <name>(…) { … }`, braces matched. */
  function fnBody(name: string): string {
    const at = script.search(new RegExp(`function ${name}\\s*\\(`))
    expect(at, `function ${name} in Editor.vue`).toBeGreaterThan(-1)
    const open = script.indexOf('{', script.indexOf(')', at))
    return script.slice(open + 1, matchingBrace(script, open))
  }
  const braceDelta = (c: string) => (c === '{' ? 1 : c === '}' ? -1 : 0)
  /** Index of the `}` closing the `{` at `open`. */
  function matchingBrace(s: string, open: number): number {
    let depth = 0
    for (let i = open; i < s.length; i++) {
      depth += braceDelta(s[i]!)
      if (depth === 0) return i
    }
    throw new Error('unbalanced braces')
  }
  const CLEAR = 'restoredVersion.value = null'

  // covers: T6
  it('handleSubmit clears restoredVersion after its failed-save return, before the History refresh', () => {
    const body = fnBody('handleSubmit')
    const failBlock = body.indexOf('if (!result.ok)')
    const failReturn = body.indexOf('return', failBlock)
    const clear = body.indexOf(CLEAR)
    expect(failBlock).toBeGreaterThan(-1)
    expect(clear).toBeGreaterThan(failReturn)
    expect(clear).toBeLessThan(body.indexOf('historyRef.value?.refresh'))
  })

  // covers: T6
  it('confirmThrowAway clears it on both success exits and not in its catch', () => {
    const body = fnBody('confirmThrowAway')
    const catchAt = body.indexOf('} catch')
    const tryPart = body.slice(0, catchAt)
    const catchPart = body.slice(catchAt, body.indexOf('} finally'))
    expect(tryPart.split(CLEAR)).toHaveLength(3)
    // the early exit (nothing to reset in the room) and the success after the discard-live POST
    const early = tryPart.slice(0, tryPart.indexOf('isThrowingAway.value = true'))
    expect(early).toContain(CLEAR)
    expect(tryPart.slice(tryPart.indexOf("method: 'POST'"))).toContain(CLEAR)
    expect(catchPart).not.toContain(CLEAR)
  })

  // covers: T6
  it('the restore path sends no PATCH and calls restorePageVersion', () => {
    const restore = fnBody('confirmRestore')
    const open = fnBody('openRestoreConfirm')
    expect(restore).toContain('restorePageVersion(')
    for (const body of [restore, open]) expect(body).not.toMatch(/method:\s*['"](PATCH|POST|PUT)/)
    expect(restore).not.toContain('$fetch')
    expect(restore).not.toMatch(/saveRecord|handleSubmit|formRef/)
  })

  // covers: T6
  it('the unsaved list gets restoredVersion.value', () => {
    expect(script).toMatch(/listPageUnsavedChanges\([^)]*restoredVersion\.value\)/)
  })

  // Phone fix round: the confirm opened BEHIND the full-width History slideover, so the tap
  // "did nothing". Both teleport to <body> in template order with the same z-index, so the
  // confirm must be declared after the History slideover to open on top of it.
  it('the restore confirm is declared after the History slideover, so it opens on top', () => {
    const template = src.slice(src.indexOf('</script>'))
    const historyOpen = template.indexOf('<USlideover v-model:open="showHistory"')
    const historyClose = template.indexOf('</USlideover>', historyOpen)
    const confirm = template.indexOf('<CroutonPagesEditorRestoreVersionModal')
    expect(historyOpen, 'History slideover in Editor.vue').toBeGreaterThan(-1)
    expect(confirm, 'restore confirm in Editor.vue').toBeGreaterThan(-1)
    expect(confirm).toBeGreaterThan(historyClose)
  })
})
