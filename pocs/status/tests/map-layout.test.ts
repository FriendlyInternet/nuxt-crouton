import { describe, expect, it } from 'vitest'
import { CARD_H, CARD_W, GROUP_MIN_W, mapLayout, mapStatusText, type FlowNode } from '../app/utils/map-layout'
import type { MapViewNode } from '../app/utils/dashboard'

// #5744 — the Map tab's layout: epics as groups, tickets as cards, blocker→waiter connectors,
// parked and non-work issues hidden and counted. Pure, so it runs without Nuxt or Vue Flow.

type NodeOpts = Partial<Omit<MapViewNode, 'labels'>> & { number: number, labels?: Partial<MapViewNode['labels']> }
const node = ({ labels, ...o }: NodeOpts): MapViewNode => ({
  title: `T ${o.number}`,
  url: `https://github.com/o/r/issues/${o.number}`,
  kind: 'ticket',
  parent: null,
  blockedBy: [],
  progress: null,
  chat: null,
  chatId: null,
  work: true,
  stage: null,
  checksRed: false,
  prNumber: null,
  prDraft: false,
  ...o,
  labels: { parked: false, toTest: false, blocked: false, chore: false, area: null, ...labels }
})
const epic = (o: NodeOpts) => node({ kind: 'epic', ...o })

const byId = (nodes: FlowNode[]) => Object.fromEntries(nodes.map(n => [n.id, n]))
const size = (n: FlowNode) => ({ w: n.width ?? CARD_W, h: n.height ?? CARD_H })
const inside = (child: FlowNode, parent: FlowNode) => {
  const c = size(child)
  const p = size(parent)
  return child.position.x >= 0 && child.position.y >= 0
    && child.position.x + c.w <= p.w && child.position.y + c.h <= p.h
}
const overlap = (a: FlowNode, b: FlowNode) => {
  const sa = size(a)
  const sb = size(b)
  return a.position.x < b.position.x + sb.w && b.position.x < a.position.x + sa.w
    && a.position.y < b.position.y + sb.h && b.position.y < a.position.y + sa.h
}

// 20 epics (every fourth nests in the one before it, some to test) and 30 tickets (some loose, some waits-on).
const bigFixture = (): MapViewNode[] => [
  ...Array.from({ length: 20 }, (_, e) =>
    epic({ number: 1000 + e, parent: e % 4 === 1 ? 999 + e : null, labels: { toTest: e % 5 === 0 } })),
  ...Array.from({ length: 30 }, (_, t) => node({
    number: 2000 + t,
    parent: t % 3 === 0 ? null : 1000 + (t % 20),
    blockedBy: t % 4 === 0 && t > 0 ? [2000 + t - 1] : [],
    stage: t % 7 === 0 ? 'working' : null
  }))
]

/** Every pair of nodes with the same parent that overlap, as "a vs b". */
const overlappingSiblings = (nodes: FlowNode[]) =>
  nodes.flatMap((a, i) => nodes.slice(i + 1)
    .filter(b => a.parentNode === b.parentNode && overlap(a, b))
    .map(b => `${a.id} vs ${b.id}`))

/** Every child that does not lie inside its parent's box. */
const escapedChildren = (nodes: FlowNode[]) => {
  const m = byId(nodes)
  return nodes.filter(n => n.parentNode && !inside(n, m[n.parentNode]!)).map(n => n.id)
}

describe('map-layout', () => {
  it('T1 — an epic with 3 tickets, one waiting on another: 1 group, 3 children, 1 edge, waiter below', () => {
    const { nodes, edges } = mapLayout([
      epic({ number: 100 }),
      node({ number: 101, parent: 100 }),
      node({ number: 102, parent: 100 }),
      node({ number: 103, parent: 100, blockedBy: [101] })
    ])
    const m = byId(nodes)
    expect(nodes.filter(n => n.type === 'mapGroup').map(n => n.id)).toEqual(['100'])
    expect(nodes.filter(n => n.parentNode === '100').map(n => n.id).sort()).toEqual(['101', '102', '103'])
    expect(edges).toEqual([{ id: 'e-101-103', source: '101', target: '103', markerEnd: { type: 'arrowclosed' } }])
    expect(m['103']!.position.y).toBeGreaterThan(m['101']!.position.y)
  })

  it('T2 — an epic inside an epic: the inner group nests, boxes contain, outer is 32 wider', () => {
    const { nodes } = mapLayout([
      epic({ number: 3955 }),
      epic({ number: 5676, parent: 3955 }),
      node({ number: 5677, parent: 5676 }),
      node({ number: 5678, parent: 5676 })
    ])
    const m = byId(nodes)
    expect(m['5676']!.parentNode).toBe('3955')
    expect(m['5676']!.type).toBe('mapGroup')
    expect(inside(m['5676']!, m['3955']!)).toBe(true)
    expect(inside(m['5677']!, m['5676']!)).toBe(true)
    expect(inside(m['5678']!, m['5676']!)).toBe(true)
    expect(m['5676']!.width).toBe(GROUP_MIN_W)
    expect(m['3955']!.width! - m['5676']!.width!).toBe(32)
  })

  it('T3 — 20 epics and 30 tickets: no siblings overlap, every child sits inside its parent', () => {
    const { nodes } = mapLayout(bigFixture())
    expect(nodes).toHaveLength(50)
    expect(nodes.some(n => n.parentNode && byId(nodes)[n.parentNode]!.parentNode)).toBe(true)
    expect(escapedChildren(nodes)).toEqual([])
    expect(overlappingSiblings(nodes)).toEqual([])
  })

  it('T4 — parked and non-work issues are left out and counted; no edge to a parked blocker', () => {
    const { nodes, edges, counts } = mapLayout([
      epic({ number: 10, labels: { parked: true } }),
      node({ number: 11, parent: 10 }),
      node({ number: 12, parent: 10 }),
      node({ number: 20, labels: { parked: true } }),
      epic({ number: 30 }),
      node({ number: 31, parent: 30, labels: { parked: true } }),
      node({ number: 32, parent: 30, blockedBy: [20] }),
      node({ number: 40, work: false }),
      node({ number: 41, work: false })
    ])
    expect(counts).toEqual({ parkedEpics: 1, parkedTickets: 4, other: 2 })
    expect(nodes.map(n => n.id).sort()).toEqual(['30', '32'])
    expect(edges).toEqual([])
    expect(byId(nodes)['32']!.data.statusText).not.toMatch(/^Waits on/)
  })

  it('T5 — a ticket with a closed parent is top-level', () => {
    const { nodes } = mapLayout([node({ number: 7, closedParent: 3 })])
    expect(nodes).toHaveLength(1)
    expect(nodes[0]!.parentNode).toBeUndefined()
    expect(nodes[0]!.type).toBe('mapTicket')
  })

  it('T6 — a loop in blockedBy still returns and shows both cards', () => {
    const { nodes, edges } = mapLayout([
      epic({ number: 1 }),
      node({ number: 2, parent: 1, blockedBy: [3] }),
      node({ number: 3, parent: 1, blockedBy: [2] })
    ])
    expect(nodes.filter(n => n.parentNode === '1').map(n => n.id).sort()).toEqual(['2', '3'])
    expect(edges.map(e => e.id)).toEqual(['e-2-3', 'e-3-2'])
  })

  it('T7 — order: running first (even via a nested group), then to test, then the rest; deterministic', () => {
    const input = [
      epic({ number: 10 }),
      epic({ number: 11, parent: 10 }),
      node({ number: 12, parent: 11, stage: 'working' }),
      epic({ number: 50, labels: { toTest: true } }),
      epic({ number: 60 })
    ]
    const first = mapLayout(input)
    const top = first.nodes.filter(n => !n.parentNode).sort((a, b) => a.position.y - b.position.y).map(n => n.id)
    expect(top).toEqual(['10', '50', '60'])
    expect(mapLayout(input)).toEqual(first)
  })

  it('T8 — an epic waiting on another shown epic gets an edge between the two groups', () => {
    const { nodes, edges } = mapLayout([epic({ number: 1 }), epic({ number: 2, blockedBy: [1] })])
    expect(nodes.every(n => n.type === 'mapGroup')).toBe(true)
    expect(edges).toEqual([{ id: 'e-1-2', source: '1', target: '2', markerEnd: { type: 'arrowclosed' } }])
  })

  it('T9 — nothing is draggable or connectable, and every parent comes before its children', () => {
    const { nodes } = mapLayout([
      node({ number: 1 }),
      epic({ number: 2 }),
      epic({ number: 3, parent: 2 }),
      node({ number: 4, parent: 3 }),
      node({ number: 5, parent: 2 }),
      epic({ number: 6 }),
      node({ number: 7, parent: 6 })
    ])
    expect(nodes).toHaveLength(7)
    const index = new Map(nodes.map((n, i) => [n.id, i]))
    for (const n of nodes) {
      expect(n.draggable).toBe(false)
      expect(n.connectable).toBe(false)
      if (n.parentNode) expect(index.get(n.parentNode)!).toBeLessThan(index.get(n.id)!)
    }
  })

  it('T10 — status text: first matching rule wins', () => {
    const all = new Set([1, 2, 3, 4, 5])
    expect(mapStatusText(node({ number: 9, labels: { blocked: true }, blockedBy: [1] }), all)).toBe('Blocked')
    expect(mapStatusText(node({ number: 9, blockedBy: [1], stage: 'working' }), all)).toBe('Waits on #1')
    expect(mapStatusText(node({ number: 9, blockedBy: [1, 2] }), all)).toBe('Waits on #1, #2')
    expect(mapStatusText(node({ number: 9, blockedBy: [1, 2, 3, 4] }), all)).toBe('Waits on #1, #2 +2')
    expect(mapStatusText(node({ number: 9, blockedBy: [8], stage: 'review' }), all)).toBe('In review')
    const labels = { queued: 'Queued', working: 'Working', review: 'In review', you: 'Waits on you', test: 'To test', done: 'Done today' } as const
    for (const [stage, label] of Object.entries(labels)) {
      expect(mapStatusText(node({ number: 9, stage: stage as keyof typeof labels, labels: { chore: true } }), all)).toBe(label)
    }
    expect(mapStatusText(node({ number: 9, labels: { chore: true } }), all)).toBe('Recurring chore')
    expect(mapStatusText(node({ number: 9 }), all)).toBe('Not started')
  })
})
