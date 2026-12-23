/**
 * #5615 — stored HTML / plain text converts to a TipTap doc with the running
 * editor's schema. The schema comes from a real Editor built with the extensions
 * UEditor adds (StarterKit + Image + Mention), so an image survives.
 */
import { afterAll, describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Image from '@tiptap/extension-image'
import Mention from '@tiptap/extension-mention'
import type { Schema } from '@tiptap/pm/model'
import { isMarkupString, toEditorDoc } from '../../app/utils/editor-doc'

const editor = new Editor({ extensions: [StarterKit, Image, Mention] })
const schema = editor.schema as unknown as Schema
afterAll(() => editor.destroy())

describe('toEditorDoc (#5615)', () => {
  it('HTML with bold → a paragraph with the same text and the bold mark', () => {
    const { doc, lost } = toEditorDoc('<p>Hello <strong>you</strong></p>', schema)
    expect(lost).toBe(false)
    expect(doc.content).toEqual([{
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Hello ' },
        { type: 'text', text: 'you', marks: [{ type: 'bold' }] }
      ]
    }])
  })

  it('plain text → one paragraph with that text', () => {
    const { doc, lost } = toEditorDoc('just text', schema)
    expect(lost).toBe(false)
    expect(doc.content).toEqual([{ type: 'paragraph', content: [{ type: 'text', text: 'just text' }] }])
  })

  it('text plus an image → a paragraph and an image node (not lost)', () => {
    const { doc, lost } = toEditorDoc('<p>Old</p><img src="a.png">', schema)
    expect(lost).toBe(false)
    const nodes = doc.content as Array<{ type: string, attrs?: Record<string, unknown> }>
    expect(nodes[0]).toMatchObject({ type: 'paragraph', content: [{ type: 'text', text: 'Old' }] })
    const image = nodes.find(n => n.type === 'image')
    expect(image?.attrs?.src).toBe('a.png')
  })

  it('markup the schema does not know → lost', () => {
    expect(toEditorDoc('<video src="v.mp4"></video>', schema).lost).toBe(true)
  })

  it('blank markup → not lost', () => {
    expect(toEditorDoc('<p></p>', schema).lost).toBe(false)
  })
})

describe('isMarkupString (#5615)', () => {
  it('false for TipTap JSON, objects, blanks and nullish', () => {
    expect(isMarkupString(JSON.stringify({ type: 'doc', content: [] }))).toBe(false)
    expect(isMarkupString({ type: 'doc', content: [] })).toBe(false)
    expect(isMarkupString('')).toBe(false)
    expect(isMarkupString('   ')).toBe(false)
    expect(isMarkupString(null)).toBe(false)
    expect(isMarkupString(undefined)).toBe(false)
  })

  it('true for HTML and plain text', () => {
    expect(isMarkupString('<p>Hi</p>')).toBe(true)
    expect(isMarkupString('just text')).toBe(true)
  })
})
