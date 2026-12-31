// Pure layout for the Map tab (#5744): turns GET /api/status/map's nodes into Vue Flow nodes and
// blocker→waiter edges. No Nuxt auto-imports and no @vue-flow import, so it unit-tests on its own.
// Same input → same output: every sort is by issue number, nothing reads the clock.
// The map is one column (#5918): one section per initiative, under each other. A top-level node's
// `initiative` picks its section (None last); each section opens with a heading, SECTION_GAP below the
// section above it. Every heading and top-level group is one width, the map's widest group.
// Parked work (#5777) is hidden and counted; with `showParked` it is laid out dimmed in a parked part at
// the bottom of the map, under its own initiative's heading (marked parked), so nothing already shown
// moves; each of its nodes is marked `data.parked: true`.
import type { MapViewNode } from './dashboard'
import { stageLabel } from './pipeline-columns'

export const CARD_W = 220
export const CARD_H = 118
export const GAP = 20
export const PAD = 16
export const HEADER = 116
/** A group always fits two cards side by side. */
export const GROUP_MIN_W = 2 * CARD_W + GAP + 2 * PAD
/** The waits-on line and its arrowhead: one mid neutral grey (neutral-400) that reads on light and dark (#5777, #6048). */
export const EDGE_COLOR = '#a3a3a3'
export const EDGE_WIDTH = 2
/** Empty space above every section's heading but the first, and the height of a heading (#5918). */
export const SECTION_GAP = 56
export const HEADING_H = 34

/** The node shape Vue Flow reads (kept local so the app needs no @vue-flow/core here). */
export interface FlowNode {
  id: string
  type: 'mapGroup' | 'mapTicket'
  position: { x: number, y: number }
  width?: number
  height?: number
  style?: { width: string, height: string }
  parentNode?: string
  data: MapViewNode & { status: MapStatus[], parked?: true }
  draggable: false
  connectable: false
  selectable: false
  focusable: false
}

export interface FlowEdge {
  id: string
  source: string
  target: string
  style: { stroke: string, strokeWidth: number }
  markerEnd: { type: 'arrowclosed', color: string }
  focusable: false
}

/** A section's heading: the initiative's title and what the section holds. Not clickable. */
export interface HeadingNode {
  id: string
  type: 'mapHeading'
  position: { x: number, y: number }
  width: number
  height: number
  style: { width: string, height: string }
  draggable: false
  connectable: false
  selectable: false
  focusable: false
  data: { title: string, epics: number, tickets: number, parked?: true }
}

type Counts = { parkedEpics: number, parkedTickets: number, other: number }

export interface MapLayout {
  nodes: FlowNode[]
  /** One per section, top to bottom (#5918): the live sections, then (switch on) the parked part's. */
  headings: HeadingNode[]
  edges: FlowEdge[]
  counts: Counts
}

const RUNNING = new Set(['working', 'review', 'you'])
const newestFirst = (a: number, b: number) => b - a

/**
 * Who the status badge says the node waits for (#5994): `you` = an open question card here (or the board's
 * `you` stage), `hold` = the stop mark with no card here, else `plain`. Queued and to test win over both,
 * as on the Pipeline tab. The three map components pick the badge colour from this.
 */
export type StatusTone = 'you' | 'hold' | 'plain'
export function statusTone(node: MapViewNode): StatusTone {
  const inLine = node.stage === 'queued' || node.labels.toTest
  if (node.stage === 'you' || (node.cards.length > 0 && !inLine)) return 'you'
  if (node.labels.blocked && !inLine) return 'hold'
  return 'plain'
}

/** "Waits on #a, #b +n" for the node's blockers on the map, or null when none is on it. */
function waitsOn(node: MapViewNode, shown: Set<number>): string | null {
  const waits = node.blockedBy.filter(b => shown.has(b))
  if (!waits.length) return null
  const head = waits.slice(0, 2).map(b => `#${b}`).join(', ')
  return `Waits on ${head}${waits.length > 2 ? ` +${waits.length - 2}` : ''}`
}

/** One status entry of a node (#6071): on the map a small grey icon, in the opened card its icon and word. */
export interface MapStatus {
  kind: 'running' | 'queued' | 'test' | 'done' | 'idle' | 'hold' | 'waits'
  icon: string | null
  label: string
}

const STAGE_STATUS: Record<string, Omit<MapStatus, 'label'>> = {
  working: { kind: 'running', icon: 'i-lucide-circle-dot' },
  review: { kind: 'running', icon: 'i-lucide-circle-dot' },
  queued: { kind: 'queued', icon: 'i-lucide-hourglass' },
  test: { kind: 'test', icon: 'i-lucide-flask-conical' },
  done: { kind: 'done', icon: 'i-lucide-check' }
}

/**
 * The node's status entries (#6071): at most one status (none for "Waits on you", which is the yellow line,
 * and none for a plain node that waits on another, which the lock says), then a lock when it waits on a
 * ticket on the map. `shown` = the numbers on the map.
 */
export function mapStatus(node: MapViewNode, shown: Set<number>): MapStatus[] {
  const waits = waitsOn(node, shown)
  const head = statusEntry(node, statusTone(node), waits !== null)
  const lock: MapStatus[] = waits ? [{ kind: 'waits', icon: 'i-lucide-lock', label: waits }] : []
  return head ? [head, ...lock] : lock
}

/** The one status entry before the lock, or null ("Waits on you", or a plain node the lock speaks for). */
function statusEntry(node: MapViewNode, tone: StatusTone, waits: boolean): MapStatus | null {
  if (tone === 'hold') return { kind: 'hold', icon: 'i-lucide-pause', label: 'On hold' }
  if (tone === 'you' || waits) return null
  return stageEntry(node)
}

/** A plain node's entry from its stage (`labels.toTest` counts as `test`); no stage → idle, no icon. */
function stageEntry(node: MapViewNode): MapStatus {
  const stage = node.stage ?? (node.labels.toTest ? 'test' : null)
  const hit = stage ? STAGE_STATUS[stage] : undefined
  if (stage && hit) return { ...hit, label: stageLabel(stage) }
  return { kind: 'idle', icon: null, label: node.labels.chore ? 'Recurring chore' : 'Not started' }
}

/** The node's blockers that are on the map, in `blockedBy` order, with their titles (the opened card's list). */
export function mapWaits(node: MapViewNode, byNum: Map<number, { title: string }>): { number: number, title: string }[] {
  const out: { number: number, title: string }[] = []
  for (const b of new Set(node.blockedBy)) {
    const hit = b === node.number ? undefined : byNum.get(b)
    if (hit) out.push({ number: b, title: hit.title })
  }
  return out
}

/** A node's rectangle on the canvas: its position plus every parent group's (a child's is relative). */
export function boxOf(nodes: FlowNode[], id: string): { x: number, y: number, width: number, height: number } | null {
  const byId = new Map(nodes.map(n => [n.id, n]))
  const node = byId.get(id)
  if (!node) return null
  let x = 0
  let y = 0
  const seen = new Set<string>()
  let cur: FlowNode | undefined = node
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id)
    x += cur.position.x
    y += cur.position.y
    cur = cur.parentNode == null ? undefined : byId.get(cur.parentNode)
  }
  return { x, y, width: node.width ?? CARD_W, height: node.height ?? CARD_H }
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
  if ((n.stage && RUNNING.has(n.stage)) || n.labels.blocked || statusTone(n) === 'you') return true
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
    data: { ...n, status: mapStatus(n, ctx.shown) },
    draggable: false,
    connectable: false,
    selectable: false,
    focusable: false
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
        markerEnd: { type: 'arrowclosed', color: EDGE_COLOR },
        focusable: false
      })
    }
  }
  return edges.sort((a, b) => Number(a.id > b.id) - Number(a.id < b.id))
}

interface PreparedSet {
  ctx: Ctx
  /** The set's top-level numbers (groups and loose cards). */
  top: number[]
  /** Top-level groups, laid out, sorted by band then newest first. */
  topGroups: number[]
  /** Top-level cards, newest first. */
  loose: number[]
  /** The widest top group's box width (0 when there is none). */
  width: number
}

/**
 * Prepares one set of nodes: effective parents, group boxes, top groups by band, loose cards. A parent
 * counts only when it is in the set (`setNums`); `shown` (the numbers on the map) only feeds the status text.
 */
function prepareSet(byNum: ByNum, shown: Set<number>, setNodes: MapViewNode[]): PreparedSet {
  const setNums = new Set(setNodes.map(n => n.number))
  const eff = effectiveParents(setNodes, setNums)
  const ctx: Ctx = { byNum, shown, children: childrenOf(eff), boxes: new Map() }

  const top = setNodes.map(n => n.number).filter(n => eff.get(n) == null)
  const topGroups = top.filter(n => isGroup(ctx, n))
  for (const g of topGroups) layoutGroup(ctx, g)
  topGroups.sort((a, b) => band(ctx, a) - band(ctx, b) || b - a)
  const loose = top.filter(n => !isGroup(ctx, n)).sort(newestFirst)
  const width = Math.max(0, ...topGroups.map(g => ctx.boxes.get(g)!.w))
  return { ctx, top, topGroups, loose, width }
}

/** Emits top groups (each `width` wide) then loose card rows from (x, y0) down. Returns the next free y. */
function emitSet(ctx: Ctx, part: Part, x: number, y0: number, out: FlowNode[], width: number): number {
  let y = y0
  for (const g of part.groups) {
    emitGroup(ctx, out, { num: g, x, y }, null, width)
    y += ctx.boxes.get(g)!.h + GAP
  }
  const loose: Placed[] = []
  y = rows(part.loose, x, y, loose)
  for (const p of loose) out.push(makeNode(ctx, p.num, p, null))
  return y
}

interface Part { groups: number[], loose: number[] }
interface Column { key: string | null, title: string, live: Part, parked: Part }

const isEmpty = (p: Part) => p.groups.length + p.loose.length === 0

/** Files a set's top-level nodes into sections by their own `initiative` (missing = None). */
function fileColumns(cols: Map<string | null, Column>, prep: PreparedSet, which: 'live' | 'parked'): void {
  const file = (num: number, into: 'groups' | 'loose') => {
    const ini = prep.ctx.byNum.get(num)!.initiative ?? null
    const key = ini?.slug ?? null
    let col = cols.get(key)
    if (!col) {
      col = { key, title: ini?.title ?? 'None', live: { groups: [], loose: [] }, parked: { groups: [], loose: [] } }
      cols.set(key, col)
    }
    col[which][into].push(num)
  }
  for (const g of prep.topGroups) file(g, 'groups')
  for (const c of prep.loose) file(c, 'loose')
}

/** The node and everything laid out inside it. */
function subtree(ctx: Ctx, num: number): number[] {
  return [num, ...(ctx.children.get(num) ?? []).flatMap(c => subtree(ctx, c))]
}

const byTitle = (a: Column, b: Column) =>
  Number(a.key === null) - Number(b.key === null) || a.title.localeCompare(b.title) || (a.key ?? '').localeCompare(b.key ?? '')

/** Lays out the whole map: which issues show, where every group and card goes, and the connectors. */
export function mapLayout(input: MapViewNode[], opts: { showParked?: boolean } = {}): MapLayout {
  const byNum: ByNum = new Map(input.map(n => [n.number, n]))
  const { shownNodes, parkedNodes, counts } = partition(input, byNum)
  const on = opts.showParked === true
  const onMap = on ? [...shownNodes, ...parkedNodes] : shownNodes
  const shown = new Set(onMap.map(n => n.number))

  // Both sets are always prepared, so the map's width is the same with the switch on or off.
  const live = prepareSet(byNum, shown, shownNodes)
  const park = prepareSet(byNum, shown, parkedNodes)
  const cols = new Map<string | null, Column>()
  fileColumns(cols, live, 'live')
  fileColumns(cols, park, 'parked')

  const liveTops = (c: Column) => [...c.live.groups, ...c.live.loose]
  const waitsOnYou = (c: Column) => liveTops(c).flatMap(n => subtree(live.ctx, n))
    .some(n => statusTone(byNum.get(n)!) === 'you' || byNum.get(n)!.labels.toTest)
  const running = (c: Column) => liveTops(c).some(n => anyRunning(live.ctx, n))
  const liveCols = [...cols.values()].filter(c => !isEmpty(c.live)).sort((a, b) =>
    Number(a.key === null) - Number(b.key === null)
    || Number(waitsOnYou(b)) - Number(waitsOnYou(a))
    || Number(running(b)) - Number(running(a))
    || byTitle(a, b))
  // The parked part (switch on): the live sections' order, then parked-only initiatives by title; None last.
  const parkedPart = on
    ? [
        ...liveCols.filter(c => c.key !== null),
        ...[...cols.values()].filter(c => isEmpty(c.live)).sort(byTitle)
      ].filter(c => c.key !== null && !isEmpty(c.parked))
    : []
  const noneParked = on ? cols.get(null) : undefined
  if (noneParked && !isEmpty(noneParked.parked)) parkedPart.push(noneParked)

  // One width for the whole map, live and parked alike, so the switch never changes it.
  const w = Math.max(GROUP_MIN_W, live.width, park.width)
  const nodes: FlowNode[] = []
  const headings: HeadingNode[] = []
  let bottom = 0
  const section = (c: Column, which: 'live' | 'parked') => {
    const y = headings.length ? bottom + SECTION_GAP : 0
    const out: FlowNode[] = []
    // emitSet's next free y includes one trailing GAP; the section ends at its lowest node.
    bottom = emitSet((which === 'live' ? live : park).ctx, c[which], 0, y + HEADING_H, out, w) - GAP
    if (which === 'parked') for (const n of out) n.data.parked = true
    const epics = out.filter(n => n.data.kind === 'epic').length
    const slug = c.key === null ? 'none' : c.key
    headings.push({
      id: which === 'parked' ? `h-${slug}-parked` : `h-${slug}`,
      type: 'mapHeading',
      position: { x: 0, y },
      width: w,
      height: HEADING_H,
      style: { width: `${w}px`, height: `${HEADING_H}px` },
      draggable: false,
      connectable: false,
      selectable: false,
      focusable: false,
      data: { title: c.title, epics, tickets: out.length - epics, ...(which === 'parked' ? { parked: true as const } : {}) }
    })
    nodes.push(...out)
  }
  for (const c of liveCols) section(c, 'live')
  for (const c of parkedPart) section(c, 'parked')

  return { nodes, headings, edges: buildEdges(onMap, shown), counts }
}

