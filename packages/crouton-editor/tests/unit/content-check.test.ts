/**
 * #4799 — opening a page in the editor never changes its stored content or its
 * live copy, whatever block types it holds.
 *
 * T1 the decision · T2 the rule on the live path · T3 its control (proves T2 can
 * fail) · T4 known nodes still sync · T5 the language-switch rule + control ·
 * T6 one kept schema re-checks several languages.
 */
import { afterEach, describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { Schema } from '@tiptap/pm/model'
import { EditorState } from '@tiptap/pm/state'
import { EditorView } from '@tiptap/pm/view'
import { Editor, getSchema } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import {
  ySyncPlugin,
  prosemirrorJSONToYXmlFragment,
  yXmlFragmentToProsemirrorJSON
} from '@tiptap/y-tiptap'
import { checkEditorContent } from '../../app/utils/content-check'

/** The editor's schema: StarterKit, as UEditor builds it. */
const editorSchema = getSchema([StarterKit])

/** A schema that DOES know notARealBlock — used only to seed a live copy holding one. */
const seedSchema = new Schema({
  nodes: editorSchema.spec.nodes.append({
    notARealBlock: { group: 'block', atom: true, toDOM: () => ['div', { 'data-x': '' }] }
  }),
  marks: editorSchema.spec.marks
})

const p = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const badDoc = { type: 'doc', content: [p('hi'), { type: 'notARealBlock' }] }
const goodDoc = { type: 'doc', content: [p('hi'), { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'there' }] }] }

const views: EditorView[] = []
const editors: Editor[] = []
afterEach(() => {
  views.splice(0).forEach(v => v.destroy())
  editors.splice(0).forEach(e => e.destroy())
})

const settle = () => new Promise(r => setTimeout(r, 50))

function liveCopy(json: Record<string, any>, schema: Schema = seedSchema): Y.XmlFragment {
  const ydoc = new Y.Doc()
  const fragment = ydoc.getXmlFragment('default')
  prosemirrorJSONToYXmlFragment(schema, json, fragment)
  return fragment
}

function attachSync(fragment: Y.XmlFragment): EditorView {
  const place = document.createElement('div')
  document.body.appendChild(place)
  const view = new EditorView(place, {
    state: EditorState.create({ schema: editorSchema, plugins: [ySyncPlugin(fragment)] }),
    editable: () => false
  })
  views.push(view)
  return view
}

describe('T1 checkEditorContent — the decision', () => {
  it('flags a top-level unknown block', () => {
    const r = checkEditorContent(editorSchema, badDoc)
    expect(r.problems).toEqual(['notARealBlock'])
    expect(r.attachCollab).toBe(false)
  })

  it('flags an unknown block nested inside a known block', () => {
    const nested = {
      type: 'doc',
      content: [{ type: 'blockquote', content: [p('a'), { type: 'notARealBlock' }] }]
    }
    const r = checkEditorContent(editorSchema, nested)
    expect(r.problems).toEqual(['notARealBlock'])
    expect(r.attachCollab).toBe(false)
  })

  it('flags an unknown block nested in a tiny custom schema', () => {
    const tiny = new Schema({
      nodes: {
        doc: { content: 'section+' },
        section: { content: 'paragraph+' },
        paragraph: { content: 'text*' },
        text: {}
      }
    })
    const r = checkEditorContent(tiny, {
      type: 'doc',
      content: [{ type: 'section', content: [{ type: 'paragraph' }, { type: 'notARealBlock' }] }]
    })
    expect(r.problems).toEqual(['notARealBlock'])
    expect(r.attachCollab).toBe(false)
  })

  it('flags an unknown mark', () => {
    const r = checkEditorContent(editorSchema, {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x', marks: [{ type: 'bogusMark' }] }] }]
    })
    expect(r.problems).toEqual(['bogusMark'])
    expect(r.attachCollab).toBe(false)
  })

  it('fails wrong nesting with no unknown names (text directly in doc)', () => {
    const r = checkEditorContent(editorSchema, { type: 'doc', content: [{ type: 'text', text: 'x' }] })
    expect(r.problems).toEqual([])
    expect(r.attachCollab).toBe(false)
  })

  it('passes a doc of known nodes, as an object or a JSON string', () => {
    expect(checkEditorContent(editorSchema, goodDoc)).toMatchObject({ problems: [], attachCollab: true })
    expect(checkEditorContent(editorSchema, JSON.stringify(goodDoc))).toMatchObject({ problems: [], attachCollab: true })
  })

  it('passes empty content: no value, an empty doc, an empty live copy', () => {
    expect(checkEditorContent(editorSchema, undefined).attachCollab).toBe(true)
    expect(checkEditorContent(editorSchema, { type: 'doc', content: [] }).attachCollab).toBe(true)
    const empty = new Y.Doc().getXmlFragment('default')
    expect(checkEditorContent(editorSchema, empty)).toMatchObject({ problems: [], attachCollab: true })
  })

  it('lists each unknown name once, in document order', () => {
    const r = checkEditorContent(editorSchema, {
      type: 'doc',
      content: [{ type: 'b' }, { type: 'a' }, { type: 'b' }]
    })
    expect(r.problems).toEqual(['b', 'a'])
  })

  it('returns the checked doc so a caller can show it read-only', () => {
    const r = checkEditorContent(editorSchema, liveCopy(badDoc))
    expect(r.doc).toEqual(badDoc)
  })
})

describe('T2–T4 the rule on the live path', () => {
  it('T2: a live copy with an unknown block — nothing attaches and the copy is unchanged', async () => {
    const fragment = liveCopy(badDoc)
    const r = checkEditorContent(editorSchema, fragment)
    expect(r).toMatchObject({ problems: ['notARealBlock'], attachCollab: false })
    if (r.attachCollab) attachSync(fragment)
    await settle()
    expect(views).toHaveLength(0)
    expect(yXmlFragmentToProsemirrorJSON(fragment)).toEqual(badDoc)
  })

  it('T3 (control): attaching ySyncPlugin anyway deletes the block from the live copy', async () => {
    const fragment = liveCopy(badDoc)
    attachSync(fragment)
    await settle()
    const after = yXmlFragmentToProsemirrorJSON(fragment) as { content: Array<{ type: string }> }
    expect(after.content.map(n => n.type)).not.toContain('notARealBlock')
  })

  it('T4: a live copy of known nodes — the check passes, the plugin attaches, the copy is unchanged', async () => {
    const fragment = liveCopy(goodDoc, editorSchema)
    const before = yXmlFragmentToProsemirrorJSON(fragment)
    const r = checkEditorContent(editorSchema, fragment)
    expect(r).toMatchObject({ problems: [], attachCollab: true })
    if (r.attachCollab) attachSync(fragment)
    await settle()
    expect(views).toHaveLength(1)
    expect(yXmlFragmentToProsemirrorJSON(fragment)).toEqual(before)
  })
})

describe('T5 the language-switch rule (no live editing)', () => {
  function editorOn(doc: Record<string, any>) {
    const editor = new Editor({ extensions: [StarterKit], content: doc, editable: false })
    editors.push(editor)
    const updates: Array<{ docChanged: boolean, json: unknown }> = []
    editor.on('update', ({ transaction }) => updates.push({ docChanged: transaction.docChanged, json: editor.getJSON() }))
    return { editor, updates }
  }

  it('the check stops a bad language before the editor is given it — nothing is written back', () => {
    const { editor, updates } = editorOn(goodDoc)
    const dutch = badDoc
    const r = checkEditorContent(editor.schema, dutch)
    expect(r.attachCollab).toBe(false)
    if (r.attachCollab) editor.commands.setContent(dutch)
    expect(updates.filter(u => u.docChanged)).toHaveLength(0)
    expect(editor.getJSON()).toEqual(goodDoc)
  })

  it('control: giving a read-only editor the bad language anyway sends an emptied doc back', () => {
    const { editor, updates } = editorOn(goodDoc)
    editor.commands.setContent(badDoc)
    const changed = updates.filter(u => u.docChanged)
    expect(changed.length).toBeGreaterThan(0)
    const json = changed.at(-1)!.json as { content: Array<{ type: string }> }
    expect(json.content.map(n => n.type)).not.toContain('notARealBlock')
  })
})

describe('T6 one kept schema re-checks every language', () => {
  it('a bad language never locks a clean one', () => {
    const editor = new Editor({ extensions: [StarterKit], content: goodDoc })
    editors.push(editor)
    const schema = editor.schema
    const english = goodDoc
    const dutch = badDoc
    const french = { type: 'doc', content: [p('bonjour')] }
    expect(checkEditorContent(schema, english).attachCollab).toBe(true)
    expect(checkEditorContent(schema, dutch).attachCollab).toBe(false)
    expect(checkEditorContent(schema, french).attachCollab).toBe(true)
    expect(checkEditorContent(schema, liveCopy(badDoc)).attachCollab).toBe(false)
    expect(checkEditorContent(schema, liveCopy(french, editorSchema)).attachCollab).toBe(true)
  })
})
