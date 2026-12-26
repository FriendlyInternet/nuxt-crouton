// Pure layout for the Map tab (#5744): turns GET /api/status/map's nodes into Vue Flow nodes and
// blocker→waiter edges. No Nuxt auto-imports and no @vue-flow import, so it unit-tests on its own.
// Same input → same output: every sort is by issue number, nothing reads the clock.
// Parked work (#5777) is hidden and counted; with `showParked` it is laid out as a second set below
// the not-parked one (which does not move), each of its nodes marked `data.parked: true`.
import type { MapViewNode } from './dashboard'
import { stageLabel } from './pipeline-columns'

export const CARD_W = 220
export const CARD_H = 118
export const GAP = 20
export const PAD = 16
export const HEADER = 96
/** A group always fits two cards side by side. */
export const GROUP_MIN_W = 2 * CARD_W + GAP + 2 * PAD
/** The waits-on line and its arrowhead: one mid slate that reads on light and dark (#5777). */
export const EDGE_COLOR = '#94a3b8'
export const EDGE_WIDTH = 2

/** The node shape Vue Flow reads (kept local so the app needs no @vue-flow/core here). */
export interface FlowNode {
  id: string
  type: 'mapGroup' | 'mapTicket'
  position: { x: number, y: number }
  width?: number
  height?: number
  style?: { width: string, height: string }
  parentNode?: string
  data: MapViewNode & { statusText: string, parked?: true }
  draggable: false
  connectable: false
  selectable: false
}

export interface FlowEdge {
  id: string
  source: string
  target: string
  style: { stroke: string, strokeWidth: number }
  markerEnd: { type: 'arrowclosed', color: string }
}

type Counts = { parkedEpics: number, parkedTickets: number, other: number }

export interface MapLayout {
  nodes: FlowNode[]
  edges: FlowEdge[]
  counts: Counts
}

const RUNNING = new Set(['working', 'review', 'you'])
const newestFirst = (a: number, b: number) => b - a

/** The one-line status of a card: first matching rule wins. `shown` = the numbers on the map. */
export function mapStatusText(node: MapViewNode, shown: Set<number>): string {
  if (node.labels.blocked) return 'Blocked'
  const waits = node.blockedBy.filter(b => shown.has(b))
  if (waits.length) {
    const head = waits.slice(0, 2).map(b => `#${b}`).join(', ')
    return `Waits on ${head}${waits.length > 2 ? ` +${waits.length - 2}` : ''}`
  }
  if (node.stage) return stageLabel(node.stage)
  if (node.labels.chore) return 'Recurring chore'
  return 'Not started'
}

interface Placed { num: number, x: number, y: number }
interface GroupBox { w: number, h: number, inner: Placed[], cards: Placed[] }
type ByNum = Map<number, MapViewNode>

interface Ctx {
  byNum: ByNum
  shown: Set<number>
  children: Map<number, number[]>
  boxes: Map<number, GroupBox>
}

/** True when the node, or any ancestor (walking `parent`, loops end), is parked. */
function isParked(n: MapViewNode, byNum: ByNum): boolean {
  const seen = new Set<number>()
  let cur: MapViewNode | undefined = n
  while (cur && !seen.has(cur.number)) {
    if (cur.labels.parked) return true
    seen.add(cur.number)
    cur = cur.parent == null ? undefined : byNum.get(cur.parent)
  }
  return false
}

/** Splits the input into the not-parked nodes, the parked work nodes and the counts of the hidden ones. */
function partition(input: MapViewNode[], byNum: ByNum): { shownNodes: MapViewNode[], parkedNodes: MapViewNode[], counts: Counts } {
  const counts: Counts = { parkedEpics: 0, parkedTickets: 0, other: 0 }
  const shownNodes: MapViewNode[] = []
  const parkedNodes: MapViewNode[] = []
  for (const n of input) {
    if (n.work === false) counts.other++
    else if (!isParked(n, byNum)) shownNodes.push(n)
    else {
      parkedNodes.push(n)
      if (n.kind === 'epic') counts.parkedEpics++
      else counts.parkedTickets++
    }
  }
  return { shownNodes, parkedNodes, counts }
}

/** True when walking effective parents from `num` comes back to a node already met. */
function inParentLoop(num: number, eff: Map<number, number | null>): boolean {
  const seen = new Set<number>([num])
  let p = eff.get(num) ?? null
  while (p != null) {
    if (seen.has(p)) return true
    seen.add(p)
    p = eff.get(p) ?? null
  }
  return false
}

/** Effective parent: only a shown parent, never across a closed one; a loop of parents goes top level. */
function effectiveParents(shownNodes: MapViewNode[], shown: Set<number>): Map<number, number | null> {
  const eff = new Map<number, number | null>()
  for (const n of shownNodes) {
    const ok = n.parent != null && shown.has(n.parent) && n.closedParent == null
    eff.set(n.number, ok ? n.parent : null)
  }
  const looped = shownNodes.filter(n => inParentLoop(n.number, eff))
  for (const n of looped) eff.set(n.number, null)
  return eff
}

function childrenOf(eff: Map<number, number | null>): Map<number, number[]> {
  const children = new Map<number, number[]>()
  for (const [num, p] of eff) {
    if (p == null) continue
    const list = children.get(p) ?? []
    list.push(num)
    children.set(p, list)
  }
  return children
}

const isGroup = (ctx: Ctx, num: number) =>
  ctx.byNum.get(num)!.kind === 'epic' || (ctx.children.get(num)?.length ?? 0) > 0

/** Card rows: newest first as given, two per row, at x = x0 | x0+CARD_W+GAP. Returns the next free y. */
function rows(nums: number[], x0: number, y0: number, out: Placed[]): number {
  let y = y0
  for (let i = 0; i < nums.length; i += 2) {
    nums.slice(i, i + 2).forEach((num, j) => out.push({ num, x: x0 + j * (CARD_W + GAP), y }))
    y += CARD_H + GAP
  }
  return y
}

/** Groups the cards by level: a card waiting on another card here sits a level below it. A loop counts as 0. */
function cardLevels(cardNums: number[], byNum: ByNum): number[][] {
  const inGroup = new Set(cardNums)
  const level = new Map<number, number>()
  const visiting = new Set<number>()
  const levelOf = (num: number): number => {
    if (level.has(num)) return level.get(num)!
    if (visiting.has(num)) return 0
    visiting.add(num)
    const blockers = byNum.get(num)!.blockedBy.filter(b => b !== num && inGroup.has(b))
    const l = blockers.length ? 1 + Math.max(...blockers.map(levelOf)) : 0
    visiting.delete(num)
    level.set(num, l)
    return l
  }
  const byLevel: number[][] = []
  for (const num of cardNums) (byLevel[levelOf(num)] ??= []).push(num)
  return byLevel.filter(Boolean).map(l => l.sort(newestFirst))
}

/** Lays out one group (positions relative to it), inner groups first, then card rows by level. */
function layoutGroup(ctx: Ctx, g: number): GroupBox {
  const all = [...(ctx.children.get(g) ?? [])].sort(newestFirst)
  let y = HEADER
  let innerW = 0
  const inner: Placed[] = []
  for (const num of all.filter(n => isGroup(ctx, n))) {
    const box = layoutGroup(ctx, num)
    inner.push({ num, x: PAD, y })
    y += box.h + GAP
    innerW = Math.max(innerW, box.w)
  }
  const cards: Placed[] = []
  for (const level of cardLevels(all.filter(n => !isGroup(ctx, n)), ctx.byNum)) y = rows(level, PAD, y, cards)
  const placed = inner.length + cards.length > 0
  const box: GroupBox = { w: Math.max(GROUP_MIN_W, innerW + 2 * PAD), h: y - (placed ? GAP : 0) + PAD, inner, cards }
  ctx.boxes.set(g, box)
  return box
}

function anyRunning(ctx: Ctx, num: number): boolean {
  const n = ctx.byNum.get(num)!
  if ((n.stage && RUNNING.has(n.stage)) || n.labels.blocked) return true
  return (ctx.children.get(num) ?? []).some(c => anyRunning(ctx, c))
}

/** 0 = running, 1 = to test, 2 = the rest. */
function band(ctx: Ctx, num: number): number {
  if (anyRunning(ctx, num)) return 0
  return ctx.byNum.get(num)!.labels.toTest ? 1 : 2
}

function makeNode(ctx: Ctx, num: number, p: { x: number, y: number }, parent: number | null): FlowNode {
  const n = ctx.byNum.get(num)!
  const node: FlowNode = {
    id: String(num),
    type: isGroup(ctx, num) ? 'mapGroup' : 'mapTicket',
    position: { x: p.x, y: p.y },
    data: { ...n, statusText: mapStatusText(n, ctx.shown) },
    draggable: false,
    connectable: false,
    selectable: false
  }
  if (parent != null) node.parentNode = String(parent)
  return node
}

/** Depth-first: each group is followed by its contents, so a parent always precedes its children. */
function emitGroup(ctx: Ctx, out: FlowNode[], at: Placed, parent: number | null, w: number): void {
  const box = ctx.boxes.get(at.num)!
  const node = makeNode(ctx, at.num, at, parent)
  node.width = w
  node.height = box.h
  node.style = { width: `${w}px`, height: `${box.h}px` }
  out.push(node)
  for (const p of box.inner) emitGroup(ctx, out, p, at.num, ctx.boxes.get(p.num)!.w)
  for (const p of box.cards) out.push(makeNode(ctx, p.num, p, at.num))
}

function buildEdges(shownNodes: MapViewNode[], shown: Set<number>): FlowEdge[] {
  const edges: FlowEdge[] = []
  for (const n of shownNodes) {
    const blockers = [...new Set(n.blockedBy)].filter(b => b !== n.number && shown.has(b))
    for (const b of blockers) {
      edges.push({
        id: `e-${b}-${n.number}`,
        source: String(b),
        target: String(n.number),
        style: { stroke: EDGE_COLOR, strokeWidth: EDGE_WIDTH },
        markerEnd: { type: 'arrowclosed', color: EDGE_COLOR }
      })
    }
  }
  return edges.sort((a, b) => Number(a.id > b.id) - Number(a.id < b.id))
}

/**
 * Lays out one set of nodes from y0 down: top groups by band, then loose cards. A parent counts only
 * when it is in the set (`setNums`); `shown` (the numbers on the map) only feeds the status text.
 * Returns the next free y.
 */
function placeSet(byNum: ByNum, shown: Set<number>, setNodes: MapViewNode[], y0: number, out: FlowNode[]): number {
  const setNums = new Set(setNodes.map(n => n.number))
  const eff = effectiveParents(setNodes, setNums)
  const ctx: Ctx = { byNum, shown, children: childrenOf(eff), boxes: new Map() }

  const top = setNodes.map(n => n.number).filter(n => eff.get(n) == null)
  const topGroups = top.filter(n => isGroup(ctx, n))
  for (const g of topGroups) layoutGroup(ctx, g)
  topGroups.sort((a, b) => band(ctx, a) - band(ctx, b) || b - a)
  const topW = Math.max(0, ...topGroups.map(g => ctx.boxes.get(g)!.w))

  let y = y0
  for (const g of topGroups) {
    emitGroup(ctx, out, { num: g, x: 0, y }, null, topW)
    y += ctx.boxes.get(g)!.h + GAP
  }
  const loose: Placed[] = []
  y = rows(top.filter(n => !isGroup(ctx, n)).sort(newestFirst), 0, y, loose)
  for (const p of loose) out.push(makeNode(ctx, p.num, p, null))
  return y
}

/** Lays out the whole map: which issues show, where every group and card goes, and the connectors. */
export function mapLayout(input: MapViewNode[], opts: { showParked?: boolean } = {}): MapLayout {
  const byNum: ByNum = new Map(input.map(n => [n.number, n]))
  const { shownNodes, parkedNodes, counts } = partition(input, byNum)
  const on = opts.showParked === true
  const onMap = on ? [...shownNodes, ...parkedNodes] : shownNodes
  const shown = new Set(onMap.map(n => n.number))

  const nodes: FlowNode[] = []
  const y = placeSet(byNum, shown, shownNodes, 0, nodes)
  if (on) {
    const parked: FlowNode[] = []
    placeSet(byNum, shown, parkedNodes, y + GAP, parked)
    for (const n of parked) n.data.parked = true
    nodes.push(...parked)
  }

  return { nodes, edges: buildEdges(onMap, shown), counts }
}
