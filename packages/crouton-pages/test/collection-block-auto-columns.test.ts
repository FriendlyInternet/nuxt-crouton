/**
 * #5645 — a collection block's automatic table columns leave `blocks` fields
 * (stored block JSON) out, and still give up to five real columns.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'
import { collectionBlockAutoColumns } from '../app/utils/collection-block'

const row = {
  id: 'a1',
  title: 'Forest walks',
  body: '{"type":"doc","content":[]}',
  summary: 'Quiet paths',
  topic: 'nature',
  position: 1,
  slug: 'forest-walks'
}
const fields = [
  { name: 'title', type: 'string' },
  { name: 'body', type: 'blocks' },
  { name: 'summary', type: 'text' }
]

describe('collectionBlockAutoColumns (#5645)', () => {
  // covers: T3
  it('leaves the blocks field out before cutting to five, title first', () => {
    const cols = collectionBlockAutoColumns([row], 'title', fields)
    expect(cols.map(c => c.accessorKey)).toEqual(['title', 'summary', 'topic', 'position', 'slug'])
    expect(cols[0]).toEqual({ accessorKey: 'title', header: 'Title' })
  })

  // covers: T3
  it('keeps the old behaviour without fields', () => {
    const cols = collectionBlockAutoColumns([row], 'title')
    expect(cols.map(c => c.accessorKey)).toEqual(['title', 'body', 'summary', 'topic', 'position'])
  })

  // covers: T3
  it('returns no columns for no rows', () => {
    expect(collectionBlockAutoColumns([], 'title', fields)).toEqual([])
  })

  // covers: T3
  it('CollectionBlock.vue uses it for its automatic columns', () => {
    const source = readFileSync(
      resolve(__dirname, '../app/components/Blocks/Render/CollectionBlock.vue'),
      'utf8'
    )
    expect(source).toContain('collectionBlockAutoColumns(')
  })
})
