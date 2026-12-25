import { describe, it, expect } from 'vitest'
import type { Edge } from '@vue-flow/core'
import { resolveEphemeralEdges, EPHEMERAL_EDGE_Z_INDEX } from '../../app/lib/ephemeralEdges'

describe('resolveEphemeralEdges', () => {
  // covers: T1
  it('one edge in gives one edge out with the same id/source/target', () => {
    const out = resolveEphemeralEdges([{ id: 'e1', source: 'a', target: 'b' }], 'default')
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ id: 'e1', source: 'a', target: 'b' })
  })

  // covers: T1
  it('keeps markerEnd and other caller fields', () => {
    const out = resolveEphemeralEdges([
      { id: 'e1', source: 'a', target: 'b', markerEnd: 'arrowclosed', label: 'blocks', animated: true } as Edge,
    ], 'default')
    expect(out[0]).toMatchObject({ markerEnd: 'arrowclosed', label: 'blocks', animated: true })
  })

  // covers: T1
  it('no additionalEdges gives an empty list', () => {
    expect(resolveEphemeralEdges(undefined, 'default')).toEqual([])
    expect(resolveEphemeralEdges([], 'default')).toEqual([])
  })

  // covers: T1
  it("an edge's own type wins, otherwise the configured edge type", () => {
    const out = resolveEphemeralEdges([
      { id: 'e1', source: 'a', target: 'b', type: 'smoothstep' },
      { id: 'e2', source: 'a', target: 'c' },
    ], 'bezier')
    expect(out[0]!.type).toBe('smoothstep')
    expect(out[1]!.type).toBe('bezier')
  })

  // covers: T1
  it('defaults zIndex to 5 (above groups) but keeps a caller zIndex', () => {
    const out = resolveEphemeralEdges([
      { id: 'e1', source: 'a', target: 'b' },
      { id: 'e2', source: 'a', target: 'c', zIndex: 2 },
    ], 'default')
    expect(EPHEMERAL_EDGE_Z_INDEX).toBe(5)
    expect(out[0]!.zIndex).toBe(5)
    expect(out[1]!.zIndex).toBe(2)
  })

  // covers: T1
  it('defaults deletable to false but keeps a caller value', () => {
    const out = resolveEphemeralEdges([
      { id: 'e1', source: 'a', target: 'b' },
      { id: 'e2', source: 'a', target: 'c', deletable: true },
    ], 'default')
    expect(out[0]!.deletable).toBe(false)
    expect(out[1]!.deletable).toBe(true)
  })

  // covers: T1
  it('returns a new array of new objects (replaced as a whole, input untouched)', () => {
    const input: Edge[] = [{ id: 'e1', source: 'a', target: 'b' }]
    const out = resolveEphemeralEdges(input, 'default')
    expect(out).not.toBe(input)
    expect(out[0]).not.toBe(input[0])
    expect(input[0]).toEqual({ id: 'e1', source: 'a', target: 'b' })
  })
})
