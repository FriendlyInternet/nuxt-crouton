/**
 * #5660 — stored HTML on sites with live co-editing.
 *
 * T1 "Not saved": stored HTML vs the live copy filled from its conversion is not unsaved;
 *    one typed word makes it unsaved. The live side goes through a real Y.Doc.
 * T2 Filling: HTML gives a fill with its text; no schema → needsSchema; two windows seeding
 *    the same conversion merge into one copy; a language already filled gives no fill.
 * T3 Can't convert (`<video>`, or the conversion throwing) → held, no fills for any language.
 * T4 Save while held keeps the stored HTML even after the live copy was created empty.
 * T5 Source guard: the page editor and the block editors use these helpers.
 */
import { afterAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as Y from 'yjs'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import type { Schema } from '@tiptap/pm/model'
import { seedYFragment, yFragmentToTiptap, tiptapToYFragment, hasFragmentContent } from '@fyit/crouton-collab/shared/tiptap-yjs'
import { collabContentForSave, planLiveCopyFill, savedForCompare } from '../app/utils/live-copy-html'
import { isLiveContentUnsaved } from '../app/utils/page-unsaved'
import { buildPageSubmitData } from '../app/utils/page-submit-data'
import { slugify } from '../../crouton-core/shared/utils/slugify'

const editor = new Editor({ extensions: [StarterKit] })
const schema = editor.schema as unknown as Schema
afterAll(() => editor.destroy())

const HTML = '<p>Old text</p>'
const VIDEO = '<video src="a.mp4"></video>'
const jsonDoc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Json page' }] }] }

/** Fill a live room the way the editor does and read it back like getContentJson. */
function liveFrom(doc: unknown) {
  const ydoc = new Y.Doc()
  seedYFragment(ydoc, 'content-en', doc)
  return { ydoc, fragment: ydoc.getXmlFragment('content-en') }
}

function fillsOf(plan: ReturnType<typeof planLiveCopyFill>) {
  if (plan.needsSchema) throw new Error('expected a schema-backed plan')
  return plan
}

describe('savedForCompare — T1 not saved (#5660)', () => {
  it('stored HTML vs the live copy filled from it → not unsaved; a typed word → unsaved', () => {
    const { fills } = fillsOf(planLiveCopyFill({ en: { content: HTML } }, schema, () => false))
    const { fragment } = liveFrom(fills[0]!.doc)
    const live = yFragmentToTiptap(fragment)
    expect(isLiveContentUnsaved(live, savedForCompare(HTML, schema))).toBe(false)

    const typed = JSON.parse(JSON.stringify(live))
    typed.content[0].content[0].text = 'Old text more'
    const ydoc2 = new Y.Doc()
    tiptapToYFragment(typed, ydoc2.getXmlFragment('content-en'))
    const liveTyped = yFragmentToTiptap(ydoc2.getXmlFragment('content-en'))
    expect(isLiveContentUnsaved(liveTyped, savedForCompare(HTML, schema))).toBe(true)
  })

  it('JSON, no schema, or a throwing conversion → the saved value unchanged', () => {
    const json = JSON.stringify(jsonDoc)
    expect(savedForCompare(json, schema)).toBe(json)
    expect(savedForCompare(HTML, null)).toBe(HTML)
    const broken = { nodes: {}, marks: {} } as unknown as Schema
    expect(savedForCompare(HTML, broken)).toBe(HTML)
  })
})

describe('planLiveCopyFill — T2 filling (#5660)', () => {
  it('an HTML page gives a fill holding its text', () => {
    const plan = fillsOf(planLiveCopyFill({ en: { content: HTML } }, schema, () => false))
    expect(plan.held).toBe(false)
    expect(plan.fills).toHaveLength(1)
    expect(plan.fills[0]!.locale).toBe('en')
    expect(JSON.stringify(plan.fills[0]!.doc)).toContain('Old text')
  })

  it('JSON strings and objects fill as today; empty languages are skipped', () => {
    const plan = fillsOf(planLiveCopyFill({
      en: { content: JSON.stringify(jsonDoc) },
      fr: { content: jsonDoc },
      nl: { content: '' },
      de: {},
    }, null, () => false))
    expect(plan.fills).toEqual([{ locale: 'en', doc: jsonDoc }, { locale: 'fr', doc: jsonDoc }])
  })

  it('markup with no schema yet → needsSchema', () => {
    expect(planLiveCopyFill({ en: { content: HTML } }, null, () => false)).toEqual({ needsSchema: true })
  })

  it('two windows seeding the converted page merge into one copy', () => {
    const a = fillsOf(planLiveCopyFill({ en: { content: HTML } }, schema, () => false)).fills[0]!.doc
    const b = fillsOf(planLiveCopyFill({ en: { content: HTML } }, schema, () => false)).fills[0]!.doc
    const w1 = liveFrom(a)
    const w2 = liveFrom(b)
    Y.applyUpdate(w1.ydoc, Y.encodeStateAsUpdate(w2.ydoc))
    const text = JSON.stringify(yFragmentToTiptap(w1.fragment))
    expect(text.split('Old text').length - 1).toBe(1)
  })

  it('a language whose live copy already holds content gets no fill', () => {
    const { fragment } = liveFrom(fillsOf(planLiveCopyFill({ en: { content: HTML } }, schema, () => false)).fills[0]!.doc)
    const plan = fillsOf(planLiveCopyFill({ en: { content: HTML } }, schema, () => hasFragmentContent(fragment)))
    expect(plan).toEqual({ needsSchema: false, held: false, fills: [] })
  })
})

describe('planLiveCopyFill — T3 can\'t convert (#5660)', () => {
  it('<video> → held, and no fills for any language', () => {
    const plan = fillsOf(planLiveCopyFill({
      fr: { content: JSON.stringify(jsonDoc) },
      en: { content: VIDEO },
    }, schema, () => false))
    expect(plan.held).toBe(true)
    expect(plan.fills).toEqual([])
  })

  it('a conversion that throws → held', () => {
    const broken = { nodes: {}, marks: {} } as unknown as Schema
    const plan = fillsOf(planLiveCopyFill({ en: { content: HTML } }, broken, () => false))
    expect(plan).toEqual({ needsSchema: false, held: true, fills: [] })
  })
})

describe('collabContentForSave — T4 save while held (#5660)', () => {
  it('held keeps the stored HTML; not held (today) would send the empty live copy', () => {
    // The live copy for en was created (getXmlFragment) but never filled
    const ydoc = new Y.Doc()
    ydoc.getXmlFragment('content-en')
    const source = {
      getActiveFragments: () => [{ locale: 'en' }],
      getContentJson: (loc: string) => yFragmentToTiptap(ydoc.getXmlFragment(`content-${loc}`)),
    }
    const state = { pageType: 'pages:regular', translations: { en: { title: 'A', slug: 'a', content: VIDEO } } }
    const submit = (held: boolean) => {
      const collabContent = collabContentForSave({ held, showBlockEditor: true, source })
      const result = buildPageSubmitData({ state, showBlockEditor: true, isRegularPage: true, collabContent }, { slugify })
      if (!result.ok) throw new Error('expected ok')
      return result.data.translations.en!.content
    }
    expect(submit(true)).toBe(VIDEO)
    expect(submit(false)).not.toBe(VIDEO)
    expect(collabContentForSave({ held: false, showBlockEditor: false, source })).toBeNull()
    expect(collabContentForSave({ held: false, showBlockEditor: true, source: null })).toBeNull()
  })
})

describe('source guard — T5 (#5660)', () => {
  const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8')
  it('the page editor fills, saves and compares through the helpers', () => {
    const src = read('../app/components/Workspace/Editor.vue')
    expect(src).toContain('planLiveCopyFill(')
    expect(src).toContain('collabContentForSave(')
    expect(src).toContain('savedForCompare(')
    expect(src).toContain('CroutonPagesEditorSchemaProbe')
    expect(src).not.toContain('JSON.parse(data.content)')
  })
  it('the "not saved" baseline is converted and Reset goes through discardLiveContent (#5669 + #5660, #5697 T6)', () => {
    const src = read('../app/components/Workspace/Editor.vue')
    expect(src).toContain('unsavedContentLocales(')
    expect(src).toMatch(/savedForCompare\(saved\[loc\], fillSchema\.value\)/)
    expect(src).toContain('discardLiveContent(')
    expect(src).toContain("from '../../utils/page-reset'")
  })
  it('the content editor and the schema probe share one extension list', () => {
    expect(read('../app/components/Editor/BlockEditorWithPreview.vue')).toContain('usePageBlockExtensions()')
    expect(read('../app/components/Editor/SchemaProbe.vue')).toContain('usePageBlockExtensions()')
  })
})
