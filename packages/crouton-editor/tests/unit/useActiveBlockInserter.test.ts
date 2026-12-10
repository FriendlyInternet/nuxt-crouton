// E2 (#5060) — the active block inserter: the focused editable CroutonEditorBlocks is the one
// a side panel lists and inserts into. Drives the registration functions Blocks.vue calls.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Schema } from '@tiptap/pm/model'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import {
  registerBlockInserter,
  unregisterBlockInserter,
  useActiveBlockInserter,
  type BlockInserterRegistration
} from '../../app/composables/useActiveBlockInserter'
import type { BlockSuggestionItem, InsertableEditor } from '../../app/utils/block-inserter'

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'text*', toDOM: () => ['p', 0] },
    text: {}
  }
})

function fakeEditor(editable = true): InsertableEditor {
  const doc = schema.node('doc', null, [schema.node('paragraph', null, [schema.text('Hello')])])
  const base = EditorState.create({ schema, doc })
  const ed: InsertableEditor = {
    state: base.apply(base.tr.setSelection(TextSelection.create(doc, 3))),
    view: { dispatch: tr => { ed.state = ed.state.apply(tr) } },
    isEditable: editable
  }
  return ed
}

const hero: BlockSuggestionItem = { type: 'heroBlock', label: 'Hero', category: 'Hero', command: 'insertHeroBlock' }
const card: BlockSuggestionItem = { type: 'cardGridBlock', label: 'Card Grid', category: 'Content', command: 'insertCardGridBlock' }

function registration(items: BlockSuggestionItem[], editor: InsertableEditor) {
  const execute = vi.fn()
  const handlers = Object.fromEntries(items.map(i => [i.command, { execute }]))
  const reg: BlockInserterRegistration = {
    id: Symbol('editor'),
    items: () => items,
    editor: () => editor,
    handlers: () => handlers
  }
  return { reg, execute, editor }
}

const registered: symbol[] = []
function register(reg: BlockInserterRegistration, force = false) {
  registered.push(reg.id)
  registerBlockInserter(reg, { force })
}

afterEach(() => {
  for (const id of registered.splice(0)) unregisterBlockInserter(id)
})

describe('E2 useActiveBlockInserter', () => {
  it('a registered editor publishes its items and is active', () => {
    const a = registration([hero, card], fakeEditor())
    register(a.reg)
    const { items, active } = useActiveBlockInserter()
    expect(active.value).toBe(true)
    expect(items.value).toEqual([hero, card])
  })

  it('insert goes to the registered editor (target line made, command run once)', () => {
    const a = registration([hero, card], fakeEditor())
    register(a.reg)
    expect(useActiveBlockInserter().insert(card)).toBe(true)
    expect(a.execute).toHaveBeenCalledTimes(1)
    expect(a.execute).toHaveBeenCalledWith(a.editor)
    // insertTargetTransaction ran: an empty paragraph below « Hello »
    expect(a.editor.state.doc.childCount).toBe(2)
  })

  it('with nothing registered there are no items, it is not active and insert does nothing', () => {
    const { items, active, insert } = useActiveBlockInserter()
    expect(active.value).toBe(false)
    expect(items.value).toEqual([])
    expect(insert(card)).toBe(false)
  })

  it('a second editor mounting does not steal the slot; the last focused wins', () => {
    const a = registration([hero], fakeEditor())
    const b = registration([card], fakeEditor())
    register(a.reg) // mount A
    register(b.reg) // mount B, A already active
    const { items, insert } = useActiveBlockInserter()
    expect(items.value).toEqual([hero])
    register(b.reg, true) // focus B
    expect(items.value).toEqual([card])
    insert(card)
    expect(b.execute).toHaveBeenCalledTimes(1)
    expect(a.execute).not.toHaveBeenCalled()
  })

  it('unmounting the active editor clears it; unmounting the other does not', () => {
    const a = registration([hero], fakeEditor())
    const b = registration([card], fakeEditor())
    register(a.reg)
    register(b.reg, true)
    const { items, active } = useActiveBlockInserter()
    unregisterBlockInserter(a.reg.id) // not the active one
    expect(items.value).toEqual([card])
    unregisterBlockInserter(b.reg.id) // the active one
    expect(active.value).toBe(false)
    expect(items.value).toEqual([])
  })

  it('a read-only editor does not count as active and insert does nothing', () => {
    const a = registration([hero], fakeEditor(false))
    register(a.reg)
    const { active, insert } = useActiveBlockInserter()
    expect(active.value).toBe(false)
    expect(insert(hero)).toBe(false)
    expect(a.execute).not.toHaveBeenCalled()
  })
})
