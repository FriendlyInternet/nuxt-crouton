import { afterEach, describe, expect, it } from 'vitest'
import { Editor, Node } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { Schema } from '@tiptap/pm/model'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import {
  buildInserterGroups,
  insertBlockFromList,
  insertTargetTransaction,
  shouldShowInsertButton,
  type BlockHandlers,
  type BlockSuggestionItem
} from '../../app/utils/block-inserter'

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'text*', toDOM: () => ['p', 0] },
    imageBlock: { group: 'block', atom: true, toDOM: () => ['div'] },
    text: {}
  }
})

/** A doc of paragraphs (texts) with the cursor at `pos`, or a range `pos..to`. */
function stateWith(texts: string[], pos: number, to?: number) {
  const doc = schema.node('doc', null, texts.map(t => schema.node('paragraph', null, t ? [schema.text(t)] : [])))
  const state = EditorState.create({ schema, doc })
  return state.apply(state.tr.setSelection(TextSelection.create(doc, pos, to ?? pos)))
}

describe('T1 shouldShowInsertButton', () => {
  const on = { editable: true, focused: true }
  it('shows in an empty paragraph with a collapsed, focused cursor', () => {
    expect(shouldShowInsertButton(stateWith(['Hello', ''], 8), on)).toBe(true)
  })
  it('hides in a paragraph with text', () => {
    expect(shouldShowInsertButton(stateWith(['Hello'], 3), on)).toBe(false)
  })
  it('hides for a range selection', () => {
    expect(shouldShowInsertButton(stateWith(['Hello'], 1, 4), on)).toBe(false)
  })
  it('hides when not editable', () => {
    expect(shouldShowInsertButton(stateWith([''], 1), { editable: false, focused: true })).toBe(false)
  })
  it('hides when not focused', () => {
    expect(shouldShowInsertButton(stateWith([''], 1), { editable: true, focused: false })).toBe(false)
  })
})

const items: BlockSuggestionItem[] = [
  { type: 'heroBlock', label: 'Hero', category: 'Hero', command: 'insertHeroBlock' },
  { type: 'imageBlock', label: 'Image', category: 'Contenu', command: 'insertImageBlock', description: 'Une image' },
  { type: 'imageTextBlock', label: 'Image + texte', category: 'Mise en page', command: 'insertImageTextBlock' },
  { type: 'faqBlock', label: 'FAQ', category: 'Contenu', command: 'insertFaqBlock' },
  { type: 'ctaBlock', label: 'Bouton', command: 'insertCtaBlock' }
]

describe('T2 buildInserterGroups', () => {
  it('groups by category in first-seen order, keeping item order, like the slash menu', () => {
    const groups = buildInserterGroups(items)
    expect(groups.map(g => g.category)).toEqual(['Hero', 'Contenu', 'Mise en page', 'Blocks'])
    expect(groups.map(g => g.items.map(i => i.label))).toEqual([
      ['Hero'], ['Image', 'FAQ'], ['Image + texte'], ['Bouton']
    ])
  })
  it('falls back to « Blocks » when an item has no category', () => {
    expect(buildInserterGroups(items).at(-1)).toEqual({ category: 'Blocks', items: [items[4]] })
  })
  it('« img » matches « Image » and « Image + texte » only, case-insensitive on the name', () => {
    for (const q of ['img', 'IMG', 'Img']) {
      const labels = buildInserterGroups(items, q).flatMap(g => g.items.map(i => i.label))
      expect(labels).toEqual(['Image', 'Image + texte'])
    }
  })
  it('matches on the name only, not the description', () => {
    // « Une image » is only in the description of Image; « une » must not find it
    expect(buildInserterGroups(items, 'une')).toEqual([])
  })
  it('a query matching nothing returns no groups', () => {
    expect(buildInserterGroups(items, 'zzz')).toEqual([])
  })
})

describe('T4 insertTargetTransaction', () => {
  it('returns null when the cursor is already in an empty paragraph', () => {
    expect(insertTargetTransaction(stateWith(['Hello', ''], 8))).toBeNull()
  })
  it('adds an empty paragraph after the current one and moves the cursor into it', () => {
    const tr = insertTargetTransaction(stateWith(['Hello', 'World'], 3))!
    expect(tr).not.toBeNull()
    expect(tr.doc.child(0).textContent).toBe('Hello')
    expect(tr.doc.child(1).type.name).toBe('paragraph')
    expect(tr.doc.child(1).content.size).toBe(0)
    expect(tr.doc.child(2).textContent).toBe('World')
    expect(tr.selection.empty).toBe(true)
    expect(tr.selection.$from.parent).toBe(tr.doc.child(1))
  })
})

// E1 (#5060) — the one insert path (phone sheet + workspace Blocks panel), on a real TipTap editor.
// A stand-in block node: the real blocks (Card Grid…) live in crouton-pages.
const TestBlock = Node.create({
  name: 'testBlock',
  group: 'block',
  atom: true,
  parseHTML: () => [{ tag: 'div[data-test-block]' }],
  renderHTML: () => ['div', { 'data-test-block': '' }],
  addCommands() {
    return {
      insertTestBlock: () => ({ commands }: any) => commands.insertContent({ type: 'testBlock' })
    } as any
  }
})

const testBlock: BlockSuggestionItem = { type: 'testBlock', label: 'Test block', category: 'Content', command: 'insertTestBlock' }
const testHandlers: BlockHandlers = {
  insertTestBlock: { execute: (editor: Editor) => (editor.commands as any).insertTestBlock() }
}

describe('E1 insertBlockFromList', () => {
  let editor: Editor | null = null
  afterEach(() => {
    editor?.destroy()
    editor = null
  })

  function threeParagraphs(): Editor {
    const el = document.createElement('div')
    document.body.appendChild(el)
    const ed = new Editor({
      element: el,
      extensions: [StarterKit, TestBlock],
      content: '<p>One</p><p>Two</p><p>Three</p>'
    })
    // Cursor inside « Two » (doc: <p>One</p> = 0..5, « Two » starts at 6), then blur
    ed.commands.setTextSelection(7)
    ed.commands.blur()
    return ed
  }

  it('puts the block right after the paragraph holding the cursor, paragraphs unchanged', () => {
    editor = threeParagraphs()
    expect(editor.state.selection.$from.parent.textContent).toBe('Two')

    expect(insertBlockFromList(editor, testBlock, testHandlers)).toBe(true)

    const nodes = editor.state.doc.content.content
    expect(nodes[2]!.type.name).toBe('testBlock')
    const paragraphs = nodes.filter(n => n.type.name === 'paragraph' && n.textContent).map(n => n.textContent)
    expect(paragraphs).toEqual(['One', 'Two', 'Three'])
    expect(nodes.filter(n => n.type.name === 'testBlock')).toHaveLength(1)
  })

  it('inserts nothing and returns false when the editor is read-only', () => {
    editor = threeParagraphs()
    editor.setEditable(false)
    const before = editor.state.doc.toJSON()

    expect(insertBlockFromList(editor, testBlock, testHandlers)).toBe(false)
    expect(editor.state.doc.toJSON()).toEqual(before)
  })

  it('inserts nothing when the item has no handler', () => {
    editor = threeParagraphs()
    const before = editor.state.doc.toJSON()
    expect(insertBlockFromList(editor, testBlock, {})).toBe(false)
    expect(editor.state.doc.toJSON()).toEqual(before)
  })
})
