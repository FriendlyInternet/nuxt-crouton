/**
 * Rule (#4599): an Image + text block (`mediaTextBlock`) holds child blocks and
 * survives an editor load → save with its children and options intact.
 *
 * Built against the editor's REAL schema (`PageBlocks`, global attributes
 * included), the same way as rich-text-block-roundtrip.test.ts — the `.vue`
 * node views are stubbed by vitest.config.ts.
 */
import { describe, it, expect } from 'vitest'
import { getSchema, Node } from '@tiptap/core'
import { PageBlocks } from '../app/editor/extensions/page-blocks'

// Minimal doc/paragraph/text nodes, so the test needs no extra @tiptap packages
const Document = Node.create({ name: 'doc', topNode: true, content: 'block+' })
const Paragraph = Node.create({
  name: 'paragraph',
  group: 'block',
  content: 'inline*',
  parseHTML: () => [{ tag: 'p' }],
  renderHTML: () => ['p', 0]
})
const Text = Node.create({ name: 'text', group: 'inline' })

const schema = getSchema([
  Document,
  Paragraph,
  Text,
  PageBlocks.configure({ enableSlashCommands: false })
])

const roundTrip = (doc: Record<string, unknown>) => schema.nodeFromJSON(doc).toJSON()

const para = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })

describe('mediaTextBlock survives an editor load → save (#4599)', () => {
  it('keeps both children, side, frame and the global size/visibility attributes', () => {
    const out = roundTrip({
      type: 'doc',
      content: [{
        type: 'mediaTextBlock',
        attrs: { src: '/images/bike.jpg', alt: 'Bike', side: 'right', frame: false },
        content: [para('Over ons'), para('Wij herstellen fietsen.')]
      }]
    })

    expect(out.content).toHaveLength(1)
    const block = out.content[0]
    expect(block.type).toBe('mediaTextBlock')
    expect(block.content).toHaveLength(2)
    expect(block.content[0].content[0].text).toBe('Over ons')
    expect(block.content[1].content[0].text).toBe('Wij herstellen fietsen.')
    expect(block.attrs.side).toBe('right')
    expect(block.attrs.frame).toBe(false)
    expect(block.attrs.sticky).toBe(true)
    expect(block.attrs.src).toBe('/images/bike.jpg')
    expect(block.attrs.blockSize).toBe('default')
    expect(block.attrs.blockVisibility).toBeNull()
  })

  it('keeps every stored attribute unchanged', () => {
    const doc = {
      type: 'doc',
      content: [{
        type: 'mediaTextBlock',
        attrs: {
          blockId: 'block-x',
          blockSize: 'wide',
          blockVisibility: { audience: 'members' },
          src: '/images/a.jpg',
          alt: 'A',
          side: 'left',
          sticky: false,
          frame: true
        },
        content: [para('Hallo')]
      }]
    }

    expect(roundTrip(doc)).toEqual(doc)
  })
})
