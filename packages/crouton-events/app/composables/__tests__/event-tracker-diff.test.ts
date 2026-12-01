import { describe, it, expect } from 'vitest'
import { buildChangesDiff } from '../useCroutonEventTracker'
import { LONG_VALUE_MARKER } from '../../utils/event-display'

// The write endpoint accepts only string | null of at most 10,000 chars (index.post.ts).
function assertEndpointSafe(changes: { oldValue: unknown, newValue: unknown }[]) {
  const values = changes.flatMap(c => [c.oldValue, c.newValue])
  const invalid = values.filter(v => v !== null && !(typeof v === 'string' && v.length <= 10_000))
  expect(invalid).toEqual([])
}

describe('buildChangesDiff (T3)', () => {
  it('update: long text becomes the marker, a cleared field becomes null', () => {
    const changes = buildChangesDiff(
      { title: 'a', body: 'x'.repeat(5000), note: 'x' },
      { title: 'b', body: 'y'.repeat(5000), note: undefined }
    )
    expect(changes).toHaveLength(3)
    const body = changes.find(c => c.fieldName === 'body')!
    expect(body.oldValue).toBe(LONG_VALUE_MARKER)
    expect(body.newValue).toBe(LONG_VALUE_MARKER)
    const note = changes.find(c => c.fieldName === 'note')!
    expect(note.oldValue).toBe('"x"')
    expect(note.newValue).toBeNull()
    const title = changes.find(c => c.fieldName === 'title')!
    expect(title.oldValue).toBe('"a"')
    expect(title.newValue).toBe('"b"')
    assertEndpointSafe(changes)
  })

  it('create: an undefined key in the form object becomes null', () => {
    const changes = buildChangesDiff(null, { title: 'a', note: undefined })
    expect(changes.find(c => c.fieldName === 'note')!.newValue).toBeNull()
    expect(changes.find(c => c.fieldName === 'title')!.newValue).toBe('"a"')
    assertEndpointSafe(changes)
  })

  it('survives the JSON round-trip $fetch does — every change keeps both keys', () => {
    const changes = buildChangesDiff(null, { title: 'a', note: undefined })
    const wire = JSON.parse(JSON.stringify(changes))
    for (const c of wire) {
      expect(Object.keys(c).sort()).toEqual(['fieldName', 'newValue', 'oldValue'])
    }
  })
})
