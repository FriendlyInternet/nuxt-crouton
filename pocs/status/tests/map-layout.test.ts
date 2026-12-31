import { describe, expect, it } from 'vitest'
import { boxOf, CARD_H, CARD_W, EDGE_COLOR, EDGE_WIDTH, GAP, GROUP_MIN_W, HEADING_H, mapLayout, mapStatus, mapWaits, SECTION_GAP, statusTone, type FlowNode, type HeadingNode } from '../app/utils/map-layout'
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
  initiative: null,
  stage: null,
  checksRed: false,
  prNumber: null,
  prDraft: false,
  cards: [],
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
  // covers: T5 — the arrows are one neutral grey, no blue tint (#6048).
  it('EDGE_COLOR is neutral-400', () => expect(EDGE_COLOR).toBe('#a3a3a3'))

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
    expect(edges).toEqual([{ id: 'e-101-103', source: '101', target: '103', style: { stroke: EDGE_COLOR, strokeWidth: EDGE_WIDTH }, markerEnd: { type: 'arrowclosed', color: EDGE_COLOR }, focusable: false }])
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
    expect(byId(nodes)['32']!.data.status.some(s => s.kind === 'waits')).toBe(false)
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
    expect(edges).toEqual([{ id: 'e-1-2', source: '1', target: '2', style: { stroke: EDGE_COLOR, strokeWidth: EDGE_WIDTH }, markerEnd: { type: 'arrowclosed', color: EDGE_COLOR }, focusable: false }])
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

  // #5895: Vue Flow makes every node and line a Tab stop unless it says otherwise; the button inside a card
  // is meant to be its only Tab stop, and no heading or line may take one first.
  it('T9b — every node, heading and line has focusable: false', () => {
    const { nodes, headings, edges } = mapLayout([
      epic({ number: 1 }),
      node({ number: 2, parent: 1 }),
      node({ number: 3, parent: 1, blockedBy: [2] })
    ])
    expect(nodes.length).toBeGreaterThan(0)
    expect(headings.length).toBeGreaterThan(0)
    expect(edges.length).toBeGreaterThan(0)
    for (const n of [...nodes, ...headings, ...edges]) expect(n.focusable).toBe(false)
  })

  // #5994: each status means one thing; "Blocked" is gone. #6071: on the map a status is an icon (mapStatus).
  it('T10 — mapStatus: at most one status entry, then the lock', () => {
    const all = new Set([1, 2, 3, 4, 5])
    const ms = (o: Omit<NodeOpts, 'number'>) => mapStatus(node({ number: 9, ...o }), all)
    const kinds = (o: Omit<NodeOpts, 'number'>) => ms(o).map(s => s.kind)
    const tone = (o: Omit<NodeOpts, 'number'>) => statusTone(node({ number: 9, ...o }))
    const lock = (label: string) => ({ kind: 'waits', icon: 'i-lucide-lock', label })
    // Waits on you (the yellow line says it): a card here, or the board's `you` stage → no status entry.
    expect(ms({ cards: ['c1'] })).toEqual([])
    expect(ms({ labels: { blocked: true }, cards: ['c1'] })).toEqual([])
    expect(ms({ stage: 'you', labels: { blocked: true } })).toEqual([])
    expect(ms({ stage: 'you' })).toEqual([])
    expect(ms({ cards: ['c1'], kind: 'epic' })).toEqual([])
    // On hold: the stop mark, no card here.
    expect(ms({ labels: { blocked: true } })).toEqual([{ kind: 'hold', icon: 'i-lucide-pause', label: 'On hold' }])
    // Running: working and review share the blinking dot; the label says which.
    expect(ms({ stage: 'working' })).toEqual([{ kind: 'running', icon: 'i-lucide-circle-dot', label: 'Working' }])
    expect(ms({ stage: 'review' })).toEqual([{ kind: 'running', icon: 'i-lucide-circle-dot', label: 'In review' }])
    // Queued: the hourglass, and it wins over the card and the stop mark.
    expect(ms({ stage: 'queued' })).toEqual([{ kind: 'queued', icon: 'i-lucide-hourglass', label: 'Queued' }])
    expect(ms({ stage: 'queued', cards: ['c1'] })).toEqual([{ kind: 'queued', icon: 'i-lucide-hourglass', label: 'Queued' }])
    expect(ms({ stage: 'queued', labels: { blocked: true }, cards: ['c1'] })).toEqual([{ kind: 'queued', icon: 'i-lucide-hourglass', label: 'Queued' }])
    expect(tone({ stage: 'queued', labels: { blocked: true }, cards: ['c1'] })).toBe('plain')
    // To test: the stage or the label; it wins over a card and the stop mark.
    expect(ms({ stage: 'test' })).toEqual([{ kind: 'test', icon: 'i-lucide-flask-conical', label: 'To test' }])
    expect(ms({ labels: { toTest: true } })).toEqual([{ kind: 'test', icon: 'i-lucide-flask-conical', label: 'To test' }])
    expect(kinds({ stage: 'test', labels: { toTest: true }, cards: ['c1'] })).toEqual(['test'])
    expect(tone({ stage: 'test', labels: { toTest: true }, cards: ['c1'] })).toBe('plain')
    expect(kinds({ kind: 'epic', labels: { toTest: true }, cards: ['c1'] })).toEqual(['test'])
    expect(tone({ kind: 'epic', labels: { toTest: true }, cards: ['c1'] })).toBe('plain')
    expect(kinds({ labels: { toTest: true, blocked: true } })).toEqual(['test'])
    // Done today.
    expect(ms({ stage: 'done' })).toEqual([{ kind: 'done', icon: 'i-lucide-check', label: 'Done today' }])
    // No stage: no icon; the label is for the opened card.
    expect(ms({ labels: { chore: true } })).toEqual([{ kind: 'idle', icon: null, label: 'Recurring chore' }])
    expect(ms({})).toEqual([{ kind: 'idle', icon: null, label: 'Not started' }])
    // A stage wins over "Recurring chore" (every stage, with the chore label).
    const withChore = {
      queued: [{ kind: 'queued', icon: 'i-lucide-hourglass', label: 'Queued' }],
      working: [{ kind: 'running', icon: 'i-lucide-circle-dot', label: 'Working' }],
      review: [{ kind: 'running', icon: 'i-lucide-circle-dot', label: 'In review' }],
      you: [],
      test: [{ kind: 'test', icon: 'i-lucide-flask-conical', label: 'To test' }],
      done: [{ kind: 'done', icon: 'i-lucide-check', label: 'Done today' }]
    } as const
    for (const [stage, want] of Object.entries(withChore)) {
      expect(ms({ stage: stage as keyof typeof withChore, labels: { chore: true } })).toEqual(want)
    }
    // Waits on a ticket on the map: a plain node shows only the lock (no stage icon).
    expect(ms({ blockedBy: [1], stage: 'working' })).toEqual([lock('Waits on #1')])
    expect(ms({ blockedBy: [1] })).toEqual([lock('Waits on #1')])
    expect(ms({ blockedBy: [1, 2] })).toEqual([lock('Waits on #1, #2')])
    expect(ms({ blockedBy: [1, 2, 3, 4] })).toEqual([lock('Waits on #1, #2 +2')])
    // Held and waiting: pause, then lock.
    expect(ms({ labels: { blocked: true }, blockedBy: [1] })).toEqual([{ kind: 'hold', icon: 'i-lucide-pause', label: 'On hold' }, lock('Waits on #1')])
    // Asking and waiting: only the lock.
    expect(ms({ cards: ['c1'], blockedBy: [1] })).toEqual([lock('Waits on #1')])
    // A blocker not on the map: no lock, the stage shows.
    expect(ms({ blockedBy: [8], stage: 'review' })).toEqual([{ kind: 'running', icon: 'i-lucide-circle-dot', label: 'In review' }])
    // One case per tone.
    expect(tone({ cards: ['c1'] })).toBe('you')
    expect(tone({ labels: { blocked: true } })).toBe('hold')
    expect(tone({ stage: 'working' })).toBe('plain')
  })

  it('T10b — the layout puts `status` on every node; mapWaits lists the blockers on the map with titles', () => {
    const input = [
      node({ number: 1, title: 'First' }),
      node({ number: 2, title: 'Second', stage: 'working' }),
      node({ number: 3, blockedBy: [2, 99, 1], labels: { blocked: true } })
    ]
    const { nodes } = mapLayout(input)
    const n = byId(nodes)
    expect(n['3']!.data.status).toEqual([{ kind: 'hold', icon: 'i-lucide-pause', label: 'On hold' }, { kind: 'waits', icon: 'i-lucide-lock', label: 'Waits on #2, #1' }])
    expect(n['1']!.data.status.some(s => s.kind === 'waits')).toBe(false)
    const shown = new Set([1, 2, 3])
    for (const x of input) expect(n[String(x.number)]!.data.status).toEqual(mapStatus(x, shown))
    const byNum = new Map(nodes.map(x => [x.data.number, x.data]))
    expect(mapWaits(n['3']!.data, byNum)).toEqual([{ number: 2, title: 'Second' }, { number: 1, title: 'First' }])
    expect(mapWaits(n['1']!.data, byNum)).toEqual([])
  })

  it('T10c — boxOf: a node\'s rectangle on the canvas, adding up its parents\' positions', () => {
    const { nodes } = mapLayout([epic({ number: 1 }), node({ number: 2, parent: 1 }), node({ number: 3 })])
    const n = byId(nodes)
    const e = n['1']!
    const c = n['2']!
    const loose = n['3']!
    expect(c.parentNode).toBe('1')
    expect(boxOf(nodes, '1')).toEqual({ x: e.position.x, y: e.position.y, width: e.width, height: e.height })
    expect(boxOf(nodes, '3')).toEqual({ x: loose.position.x, y: loose.position.y, width: CARD_W, height: CARD_H })
    expect(boxOf(nodes, '2')).toEqual({ x: e.position.x + c.position.x, y: e.position.y + c.position.y, width: CARD_W, height: CARD_H })
    expect(boxOf(nodes, '404')).toBeNull()
  })
})

// #5777 — "Show parked": the parked work as a second, dimmed set below; the not-parked part never moves.
const parkedFixture = (): MapViewNode[] => [
  epic({ number: 100, labels: { toTest: true } }),
  node({ number: 101, parent: 100 }),
  node({ number: 102, parent: 100, stage: 'working' }),
  node({ number: 103, parent: 100, labels: { parked: true } }), // parked ticket in a not-parked epic
  epic({ number: 104, parent: 100, labels: { parked: true } }), // parked epic in a not-parked epic
  node({ number: 105, parent: 104 }),
  epic({ number: 200, labels: { parked: true } }), // parked epic with two tickets
  node({ number: 201, parent: 200 }),
  node({ number: 202, parent: 200 }),
  node({ number: 300, blockedBy: [201] }), // not-parked, waits on a parked ticket
  node({ number: 400, work: false })
]
const parkedIds = ['103', '104', '105', '200', '201', '202']
const box = (n: FlowNode) => ({ x: n.position.x, y: n.position.y, w: n.width, h: n.height, parent: n.parentNode })
const bottomOf = (nodes: FlowNode[]) => Math.max(...nodes.filter(n => !n.parentNode).map(n => n.position.y + size(n).h))

describe('map-layout — show parked (#5777)', () => {
  // covers: T1
  it('T1 — switch off equals no option; on differs only by the added parked nodes', () => {
    const none = mapLayout(parkedFixture())
    const off = mapLayout(parkedFixture(), { showParked: false })
    const on = mapLayout(parkedFixture(), { showParked: true })
    expect(off).toEqual(none)
    expect(off.nodes.some(n => n.data.parked)).toBe(false)
    for (const id of parkedIds) expect(off.nodes.map(n => n.id)).not.toContain(id)
    const offIds = off.nodes.map(n => n.id)
    expect(on.nodes.map(n => n.id).filter(id => !offIds.includes(id)).sort()).toEqual(parkedIds)
    expect(on.nodes.slice(0, off.nodes.length).map(n => n.id)).toEqual(offIds)
  })

  // covers: T2
  it('T2 — switch on: every not-parked node keeps its off-mode position, width and height', () => {
    const off = byId(mapLayout(parkedFixture()).nodes)
    const on = mapLayout(parkedFixture(), { showParked: true }).nodes
    expect(on.filter(n => n.data.parked).length).toBe(parkedIds.length)
    for (const n of on.filter(n => !n.data.parked)) expect(box(n)).toEqual(box(off[n.id]!))
  })

  // covers: T3
  it('T3 — switch on: a parked epic with two tickets is a dimmed group below the rest; counts unchanged', () => {
    const off = mapLayout(parkedFixture())
    const on = mapLayout(parkedFixture(), { showParked: true })
    const m = byId(on.nodes)
    expect(m['200']!.type).toBe('mapGroup')
    expect(m['200']!.parentNode).toBeUndefined()
    expect(on.nodes.filter(n => n.parentNode === '200').map(n => n.id).sort()).toEqual(['201', '202'])
    for (const id of ['200', '201', '202']) expect(m[id]!.data.parked).toBe(true)
    expect(m['200']!.position.y).toBeGreaterThanOrEqual(bottomOf(off.nodes) + 2 * GAP)
    expect(on.counts).toEqual(off.counts)
    expect(on.counts).toEqual({ parkedEpics: 2, parkedTickets: 4, other: 1 })
  })

  // covers: T4
  it('T4 — a parked ticket in a not-parked epic: off left out; on loose in the parked part, epic box unchanged', () => {
    const off = byId(mapLayout(parkedFixture()).nodes)
    const on = byId(mapLayout(parkedFixture(), { showParked: true }).nodes)
    expect(off['103']).toBeUndefined()
    expect(on['103']!.parentNode).toBeUndefined()
    expect(on['103']!.type).toBe('mapTicket')
    expect(on['103']!.data.parked).toBe(true)
    expect(on['103']!.position.y).toBeGreaterThan(off['300']!.position.y)
    expect({ w: on['100']!.width, h: on['100']!.height }).toEqual({ w: off['100']!.width, h: off['100']!.height })
  })

  // covers: T5
  it('T5 — a parked epic in a not-parked epic: on a top-level group in the parked part, outer box unchanged', () => {
    const off = byId(mapLayout(parkedFixture()).nodes)
    const on = byId(mapLayout(parkedFixture(), { showParked: true }).nodes)
    expect(on['104']!.type).toBe('mapGroup')
    expect(on['104']!.parentNode).toBeUndefined()
    expect(on['105']!.parentNode).toBe('104')
    expect(box(on['100']!)).toEqual(box(off['100']!))
  })

  // covers: T6
  it('T6 — a not-parked ticket waiting on a parked ticket: edge and "Waits on" only with the switch on', () => {
    const off = mapLayout(parkedFixture())
    const on = mapLayout(parkedFixture(), { showParked: true })
    expect(off.edges).toEqual([])
    expect(byId(off.nodes)['300']!.data.status.some(s => s.kind === 'waits')).toBe(false)
    expect(on.edges.map(e => e.id)).toEqual(['e-201-300'])
    expect(byId(on.nodes)['300']!.data.status).toEqual([{ kind: 'waits', icon: 'i-lucide-lock', label: 'Waits on #201' }])
  })

  // covers: T7
  it('T7 — switch on with today\'s shape: no overlap, every child inside its parent', () => {
    const input = [
      ...bigFixture(),
      ...Array.from({ length: 10 }, (_, e) => epic({ number: 3000 + e, parent: e % 3 === 1 ? 3000 + e - 1 : null, labels: { parked: e % 3 !== 1 } })),
      ...Array.from({ length: 12 }, (_, t) => node({
        number: 4000 + t,
        parent: t % 4 === 0 ? null : t % 4 === 1 ? 1000 + t : 3000 + (t % 10),
        labels: { parked: t % 2 === 0 }
      }))
    ]
    const off = mapLayout(input)
    const on = mapLayout(input, { showParked: true })
    expect(on.nodes.filter(n => n.data.parked).length).toBe(on.counts.parkedEpics + on.counts.parkedTickets)
    expect(on.nodes.length).toBe(off.nodes.length + on.counts.parkedEpics + on.counts.parkedTickets)
    expect(escapedChildren(on.nodes)).toEqual([])
    expect(overlappingSiblings(on.nodes)).toEqual([])
    const tops = on.nodes.filter(n => !n.parentNode)
    const parkedTops = tops.filter(n => n.data.parked)
    expect(parkedTops.length).toBeGreaterThan(0)
    for (const p of parkedTops) for (const q of tops.filter(n => !n.data.parked)) expect(overlap(p, q)).toBe(false)
  })

  // covers: T8
  it('T8 — every edge is EDGE_WIDTH wide with the same colour on line and arrowhead', () => {
    const { edges } = mapLayout(bigFixture(), { showParked: true })
    expect(edges.length).toBeGreaterThan(0)
    expect(EDGE_WIDTH).toBe(2)
    for (const e of edges) {
      expect(e.style.strokeWidth).toBe(EDGE_WIDTH)
      expect(e.style.stroke).toBe(EDGE_COLOR)
      expect(e.markerEnd).toEqual({ type: 'arrowclosed', color: EDGE_COLOR })
    }
  })
})

// #5872 grouped the map by initiative; #5918 stacks the initiatives under each other: one section per
// initiative, each opening with a heading, the parked part (switch on) at the bottom.
const ini = (slug: string, title = `Goal ${slug.toUpperCase()}`) => ({ slug, title })
const tops = (nodes: FlowNode[]) => nodes.filter(n => !n.parentNode)
const rect = (n: FlowNode | HeadingNode) => ({ x: n.position.x, y: n.position.y, w: n.width ?? CARD_W, h: n.height ?? CARD_H })
const rectsMeet = (a: ReturnType<typeof rect>, b: ReturnType<typeof rect>) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

describe('map-layout — initiative sections (#5918)', () => {
  // covers: T1
  it('T1 — no initiative anywhere: one None heading at (0,0); the old column shifted down by exactly HEADING_H', () => {
    const { nodes, headings } = mapLayout(bigFixture())
    expect(HEADING_H).toBe(34)
    expect(headings.map(h => [h.id, h.position, h.data.title])).toEqual([['h-none', { x: 0, y: 0 }, 'None']])
    const t = tops(nodes)
    for (const n of t) expect(n.position.x % (CARD_W + GAP)).toBe(0)
    expect(t.every(n => n.position.x === 0 || n.type === 'mapTicket')).toBe(true)
    // The old layout started at y = 0 and stacked each top node GAP below the previous row/group.
    expect(t[0]!.position.y).toBe(HEADING_H)
    const groups = t.filter(n => n.type === 'mapGroup')
    groups.slice(1).forEach((g, i) => expect(g.position.y).toBe(groups[i]!.position.y + groups[i]!.height! + GAP))
  })

  // covers: T2
  it('T2 — two epics with different initiatives: two equally wide headings at x 0, the second SECTION_GAP below epic 1', () => {
    const { nodes, headings } = mapLayout([epic({ number: 1, initiative: ini('a') }), epic({ number: 2, initiative: ini('b') })])
    expect(SECTION_GAP).toBe(56)
    expect(headings.map(h => h.id)).toEqual(['h-a', 'h-b'])
    expect(headings[0]!.position).toEqual({ x: 0, y: 0 })
    expect(headings[1]!.width).toBe(headings[0]!.width)
    const m = byId(nodes)
    expect(m['1']!.position).toEqual({ x: 0, y: HEADING_H })
    expect(headings[1]!.position).toEqual({ x: 0, y: m['1']!.position.y + m['1']!.height! + SECTION_GAP })
    expect(m['2']!.position).toEqual({ x: 0, y: headings[1]!.position.y + HEADING_H })
    expect(headings[1]!.height).toBe(HEADING_H)
    expect(headings[1]!.style).toEqual({ width: `${headings[1]!.width}px`, height: `${HEADING_H}px` })
  })

  // covers: T3
  it('T3 — an epic and a loose ticket with the same initiative share one section, the ticket below', () => {
    const { nodes, headings } = mapLayout([epic({ number: 1, initiative: ini('a') }), node({ number: 2, initiative: ini('a') })])
    expect(headings.map(h => h.id)).toEqual(['h-a'])
    const m = byId(nodes)
    expect(m['2']!.position.x).toBe(0)
    expect(m['2']!.position.y).toBeGreaterThanOrEqual(m['1']!.position.y + m['1']!.height!)
  })

  // covers: T4
  it('T4 — a ticket in an epic box with another initiative stays in the box\'s section', () => {
    const { nodes, headings } = mapLayout([
      epic({ number: 1, initiative: ini('a') }),
      node({ number: 2, parent: 1, initiative: ini('b') })
    ])
    expect(headings.map(h => h.id)).toEqual(['h-a'])
    expect(headings[0]!.data).toEqual({ title: 'Goal A', epics: 1, tickets: 1 })
    expect(byId(nodes)['2']!.parentNode).toBe('1')
  })

  // covers: T5
  it('T5 — no initiative: one section titled None, last (lowest), even when it holds work that waits on the owner', () => {
    const { headings } = mapLayout([
      node({ number: 1, stage: 'you' }),
      epic({ number: 2 }),
      epic({ number: 3, initiative: ini('z') })
    ])
    const topDown = [...headings].sort((a, b) => a.position.y - b.position.y)
    expect(topDown.map(h => h.data.title)).toEqual(['Goal Z', 'None'])
    expect(topDown[1]!.id).toBe('h-none')
  })

  // covers: T6
  it('T6 — order: waits on you, then running, then the rest; ties A→Z by title', () => {
    const { headings } = mapLayout([
      epic({ number: 1, initiative: ini('d', 'Delta') }),
      epic({ number: 2, initiative: ini('c', 'Charlie') }),
      epic({ number: 3, initiative: ini('r', 'Running') }),
      node({ number: 4, parent: 3, stage: 'working' }),
      epic({ number: 5, initiative: ini('y', 'Zulu you') }),
      node({ number: 6, parent: 5, stage: 'you' }),
      epic({ number: 7, initiative: ini('t', 'Yankee to test'), labels: { toTest: true } })
    ])
    // Both "you" sections tie on rule 2; a `stage: 'you'` node also counts as running, so Zulu wins rule 3.
    const topDown = [...headings].sort((a, b) => a.position.y - b.position.y)
    expect(topDown.map(h => h.data.title)).toEqual(['Zulu you', 'Yankee to test', 'Running', 'Charlie', 'Delta'])
    expect(headings.every(h => h.position.x === 0)).toBe(true)
  })

  // #5994: a question card is a "waits on you" signal on its own (an epic has no `you` stage).
  it('T6b — an epic whose only signal is a card id sorts before a section with running work', () => {
    const { headings } = mapLayout([
      epic({ number: 3, initiative: ini('r', 'Alpha running') }),
      node({ number: 4, parent: 3, stage: 'working' }),
      epic({ number: 5, initiative: ini('y', 'Zulu card'), cards: ['c1'] })
    ])
    const topDown = [...headings].sort((a, b) => a.position.y - b.position.y)
    expect(topDown.map(h => h.data.title)).toEqual(['Zulu card', 'Alpha running'])
  })

  const parkedColumns = (): MapViewNode[] => [
    epic({ number: 1, initiative: ini('a', 'Alpha') }),
    node({ number: 2, parent: 1 }),
    node({ number: 3, initiative: ini('a', 'Alpha'), labels: { parked: true } }),
    epic({ number: 4, initiative: ini('v', 'Launch velo'), labels: { parked: true } }),
    node({ number: 5, parent: 4 }),
    node({ number: 6 })
  ]

  // covers: T7
  it('T7 — a live heading counts only its not-parked work, a parked heading only its parked work', () => {
    const off = mapLayout(parkedColumns())
    expect(off.headings.map(h => h.data)).toEqual([
      { title: 'Alpha', epics: 1, tickets: 1 },
      { title: 'None', epics: 0, tickets: 1 }
    ])
    const on = mapLayout(parkedColumns(), { showParked: true })
    expect(on.headings.map(h => h.data)).toEqual([
      { title: 'Alpha', epics: 1, tickets: 1 },
      { title: 'None', epics: 0, tickets: 1 },
      { title: 'Alpha', epics: 0, tickets: 1, parked: true },
      { title: 'Launch velo', epics: 1, tickets: 1, parked: true }
    ])
  })

  // covers: T8
  it('T8 — switch off: no heading for an initiative with only parked work, and no parked heading', () => {
    const off = mapLayout(parkedColumns())
    expect(off.headings.map(h => h.id)).toEqual(['h-a', 'h-none'])
    expect(off.headings.some(h => h.id.endsWith('-parked') || h.data.parked)).toBe(false)
  })

  // covers: T9
  it('T9 — switch on: the parked part sits at the bottom, under headings marked parked, in section order', () => {
    const on = mapLayout(parkedColumns(), { showParked: true })
    expect(on.headings.map(h => h.id)).toEqual(['h-a', 'h-none', 'h-a-parked', 'h-v-parked'])
    const ys = on.headings.map(h => h.position.y)
    expect([...ys].sort((a, b) => a - b)).toEqual(ys)
    for (const h of on.headings.slice(2)) expect(h.data.parked).toBe(true)
    const lowestLive = bottomOf(on.nodes.filter(n => !n.data.parked))
    for (const h of on.headings.slice(2)) expect(h.position.y).toBeGreaterThanOrEqual(lowestLive + SECTION_GAP)
    const m = byId(on.nodes)
    for (const id of ['3', '4', '5']) expect(m[id]!.data.parked).toBe(true)
    expect(m['3']!.position).toEqual({ x: 0, y: on.headings[2]!.position.y + HEADING_H })
    expect(m['4']!.position).toEqual({ x: 0, y: on.headings[3]!.position.y + HEADING_H })
  })

  it('T9b — in the parked part, None comes last too', () => {
    const on = mapLayout([
      node({ number: 1, initiative: ini('b', 'Bravo') }),
      node({ number: 2, labels: { parked: true } }),
      node({ number: 3, initiative: ini('b', 'Bravo'), labels: { parked: true } }),
      node({ number: 4, initiative: ini('a', 'Alpha'), labels: { parked: true } })
    ], { showParked: true })
    expect(on.headings.map(h => h.id)).toEqual(['h-b', 'h-b-parked', 'h-a-parked', 'h-none-parked'])
  })

  // covers: T10
  it('T10 — switch on and off: not-parked nodes and live headings keep position, width and height (wide parked epic)', () => {
    const input = [
      ...parkedColumns(),
      node({ number: 7, parent: 1, stage: 'you' }), // makes Alpha the first column
      epic({ number: 10, initiative: ini('a', 'Alpha'), labels: { parked: true } }),
      epic({ number: 11, parent: 10 }),
      epic({ number: 12, parent: 11 }),
      epic({ number: 20, initiative: ini('b', 'Bravo') })
    ]
    const off = mapLayout(input)
    const on = mapLayout(input, { showParked: true })
    expect(off.headings[0]!.id).toBe('h-a')
    for (const h of [...off.headings, ...on.headings]) expect(h.width).toBeGreaterThan(GROUP_MIN_W)
    const keep = (h: { id: string, position: object, width?: number, height?: number }) => ({ id: h.id, position: h.position, width: h.width, height: h.height })
    expect(on.headings.slice(0, off.headings.length).map(keep)).toEqual(off.headings.map(keep))
    const offNodes = byId(off.nodes)
    for (const n of on.nodes.filter(n => !n.data.parked)) expect(box(n)).toEqual(box(offNodes[n.id]!))
    expect(on.nodes.slice(0, off.nodes.length).map(n => n.id)).toEqual(off.nodes.map(n => n.id))
  })

  // covers: T11
  it('T11 — no overlap between top-level nodes and headings, switch on and off (three initiatives, with parked work)', () => {
    const slugs = ['a', 'b', 'c']
    const spread = (n: MapViewNode, i: number): MapViewNode => n.parent == null ? { ...n, initiative: ini(slugs[i % 3]!) } : n
    const input = [
      ...bigFixture(),
      ...Array.from({ length: 10 }, (_, e) => epic({ number: 3000 + e, parent: e % 3 === 1 ? 3000 + e - 1 : null, labels: { parked: e % 3 !== 1 } })),
      ...Array.from({ length: 12 }, (_, t) => node({
        number: 4000 + t,
        parent: t % 4 === 0 ? null : t % 4 === 1 ? 1000 + t : 3000 + (t % 10),
        labels: { parked: t % 2 === 0 }
      }))
    ].map(spread)
    for (const showParked of [false, true]) {
      const { nodes, headings } = mapLayout(input, { showParked })
      expect(new Set(headings.map(h => h.data.title)).size).toBe(3)
      const all = [...tops(nodes), ...headings].map(n => ({ id: n.id, r: rect(n) }))
      const meets = all.flatMap((a, i) => all.slice(i + 1).filter(b => rectsMeet(a.r, b.r)).map(b => `${a.id} vs ${b.id}`))
      expect(meets).toEqual([])
    }
  })

  it('T11b — only parked work and the switch on: the first parked heading is at (0, 0)', () => {
    const on = mapLayout([node({ number: 1, initiative: ini('a'), labels: { parked: true } })], { showParked: true })
    expect(on.headings.map(h => [h.id, h.position])).toEqual([['h-a-parked', { x: 0, y: 0 }]])
    expect(mapLayout([node({ number: 1, initiative: ini('a'), labels: { parked: true } })]).headings).toEqual([])
  })

  // covers: T12
  it('T12 — an empty input: no nodes, no headings', () => {
    expect(mapLayout([])).toEqual({ nodes: [], headings: [], edges: [], counts: { parkedEpics: 0, parkedTickets: 0, other: 0 } })
    expect(mapLayout([], { showParked: true }).headings).toEqual([])
  })
})
