/**
 * #5198 — the « Preview » drawer shows the live (unsaved) text.
 *
 * `livePagePreview` is what Workspace/Editor.vue uses for `previewPage`. The
 * collab handle is a fake whose `getContentJson` reads a mutable doc — like
 * Yjs, it is NOT Vue-reactive, so only `liveTick` / `showPreview` can make the
 * computed re-run (exactly the editor's situation).
 */
import { describe, it, expect } from 'vitest'
import { ref } from 'vue'
import { buildPagePreview, livePagePreview, type PreviewState } from '../app/utils/page-preview'

const doc = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] })
const saved = doc('saved text')

function setup(opts: { showBlockEditor?: boolean, withCollab?: boolean } = {}) {
  const live: Record<string, unknown> = { en: saved }
  const collab = {
    getActiveFragments: () => [{ locale: 'en' }],
    getContentJson: (loc: string) => live[loc]
  }
  const state = ref<PreviewState>({
    id: 'p1',
    status: 'draft',
    pageType: 'regular',
    translations: { en: { title: 'Hello', slug: 'hello', content: JSON.stringify(saved) } }
  })
  const showPreview = ref(false)
  const liveTick = ref(0)
  const showBlockEditor = ref(opts.showBlockEditor ?? true)
  const preview = livePagePreview({
    state,
    collab: opts.withCollab === false ? null : collab,
    showBlockEditor,
    showPreview,
    liveTick
  })
  return { live, state, showPreview, liveTick, preview }
}

describe('livePagePreview (#5198)', () => {
  it('T1 — opened after a typed edit, the preview has the new text', () => {
    const { live, showPreview, liveTick, preview } = setup()
    // first evaluation at load (closed drawer), like the editor's prop binding
    expect(preview.value.translations.en!.content).toBe(JSON.stringify(saved))

    live.en = doc('saved text + typed edit')
    liveTick.value++
    showPreview.value = true

    expect(preview.value.translations.en!.content).toBe(JSON.stringify(doc('saved text + typed edit')))
    expect(preview.value.translations.en!.title).toBe('Hello')
    expect(preview.value.status).toBe('draft')
    expect(preview.value.id).toBe('p1')
  })

  it('T2 — while open, follows every live change and a Reset', () => {
    const { live, showPreview, liveTick, preview } = setup()
    showPreview.value = true
    expect(preview.value.translations.en!.content).toBe(JSON.stringify(saved))

    live.en = doc('edit one')
    liveTick.value++
    expect(preview.value.translations.en!.content).toBe(JSON.stringify(doc('edit one')))

    live.en = doc('edit two')
    liveTick.value++
    expect(preview.value.translations.en!.content).toBe(JSON.stringify(doc('edit two')))

    // Reset to last save
    live.en = saved
    liveTick.value++
    expect(preview.value.translations.en!.content).toBe(JSON.stringify(saved))
  })

  it('T2 — without the block editor or without collab, content comes from state alone', () => {
    for (const opts of [{ showBlockEditor: false }, { withCollab: false }]) {
      const { live, showPreview, liveTick, preview } = setup(opts)
      showPreview.value = true
      live.en = doc('live only')
      liveTick.value++
      expect(preview.value.translations.en!.content).toBe(JSON.stringify(saved))
    }
  })

  it('buildPagePreview keeps the output shape', () => {
    const out = buildPagePreview({ translations: {} }, { getContentJson: () => saved, getActiveFragments: () => [{ locale: 'fr' }] })
    expect(out).toMatchObject({ id: 'preview', teamId: '', title: '', slug: '', order: 0 })
    expect(out.translations.fr).toEqual({ content: JSON.stringify(saved) })
  })
})
