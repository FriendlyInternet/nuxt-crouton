// Pure rules for the Map tab's data (#5704). No Nitro globals, so it unit-tests.
// The card sync (cards-sync-run.ts `writeMap`) turns the full open-issue list (#5700) plus the chat
// claims into one snapshot per team (KV `status-map:<teamId>`), with no extra GitHub read.
// GET /api/status/map (`mapView`) joins it with the live board rows for stage, PR and red checks.
import { parseBlockers } from '../../../../scripts/lib/parse-blockers.mjs'
import { CHAT_COLORS } from '../../app/utils/claim-badge'
import type { CardClaim } from './claim-core'
import { boardView, cardOwner, ms, type BoardCard, type BoardItem, type Stage } from './board-core'

/** An inbox card as the map reads it: the board's card plus its row id (#5890). */
export type MapCard = BoardCard & { id?: string | null }

/** One entry of GitHub's open-issue list, as far as the map reads it. */
export interface MapIssue {
  number: number
  title: string
  html_url: string
  body: string | null
  labels?: Array<{ name?: string, description?: string | null }>
  pull_request?: unknown
  parent_issue_url?: string | null
  sub_issues_summary?: { total?: number, completed?: number } | null
}

/** An initiative an issue serves (#5854): the `initiative:<slug>` label and its description as the title. */
export interface MapInitiative { slug: string, title: string }

export interface MapNode {
  number: number
  title: string
  url: string
  kind: 'epic' | 'ticket'
  /** The open epic this is a sub-issue of, else null. */
  parent: number | null
  /** Set when the parent exists but is closed / not in the open list. */
  closedParent?: number
  /** Open issues named on a `Blocked-by:` line. */
  blockedBy: number[]
  labels: { parked: boolean, toTest: boolean, blocked: boolean, chore: boolean, area: string | null }
  /** Epic only: its sub-issues done / total. */
  progress: { done: number, total: number } | null
  /** The claiming chat's colour, only when it is one of CHAT_COLORS. */
  chat: string | null
  /** The claiming chat's hex id. */
  chatId: string | null
  /** False for an issue with no `type:*` and no `epic` label (the tab hides it and counts it). */
  work: boolean
  /**
   * The initiative it serves (#5854): its single `initiative:<slug>` label, else (tickets only) its nearest open
   * epic's; two or more such labels, a closed parent or a parent loop → null.
   */
  initiative: MapInitiative | null
}

export interface MapSnapshot { nodes: MapNode[], draftPrs: number[], updatedAt: string }

export interface MapViewNode extends MapNode {
  stage: Stage | null
  checksRed: boolean
  prNumber: number | null
  prDraft: boolean
  /** Ids of the waiting inbox cards on this issue or its PR, oldest askedAt first (#5890). */
  cards: string[]
}

/** The KV key of a team's map snapshot. */
export const mapKey = (teamId: string) => `status-map:${teamId}`

const AREA_RE = /^(?:pkg|app|poc):(.+)$/
const COLORS = new Set<string>(CHAT_COLORS)

/** The number at the end of `…/issues/<n>`, else null. */
const urlNumber = (url: string | null | undefined) => {
  const m = /\/issues\/(\d+)\/?$/.exec(url ?? '')
  return m ? Number(m[1]) : null
}

const labelNames = (i: MapIssue) => (i.labels ?? []).map(l => l.name ?? '').filter(Boolean)

/** The labels the map shows. */
function mapLabels(names: string[]): MapNode['labels'] {
  return {
    parked: names.includes('parked'),
    toTest: names.includes('status:to-test'),
    blocked: names.includes('status:blocked'),
    chore: names.includes('deps'),
    area: names.map(n => AREA_RE.exec(n)?.[1]).find(Boolean) ?? null
  }
}

/** An epic's sub-issues done / total (missing counts → 0). */
function progressOf(i: MapIssue): { done: number, total: number } {
  const s = i.sub_issues_summary
  return { done: s?.completed ?? 0, total: s?.total ?? 0 }
}

/** The claim as colour (only a CHAT_COLORS name) + chat id; no claim → both null. */
function chatOf(claim: CardClaim | undefined): { chat: string | null, chatId: string | null } {
  if (!claim) return { chat: null, chatId: null }
  const name = (claim.name ?? '').trim().toLowerCase()
  return { chat: COLORS.has(name) ? name : null, chatId: claim.chat || null }
}

/** The open parent, or `closedParent` when the parent exists but is not open. */
function parentOf(i: MapIssue, openSet: Set<number>): { parent: number | null, closedParent?: number } {
  const p = urlNumber(i.parent_issue_url)
  if (p === null) return { parent: null }
  return openSet.has(p) ? { parent: p } : { parent: null, closedParent: p }
}

function toNode(i: MapIssue, openSet: Set<number>, claims: Record<number, CardClaim> | null): MapNode {
  const names = labelNames(i)
  const epic = names.includes('epic')
  return {
    number: i.number,
    title: i.title,
    url: i.html_url,
    kind: epic ? 'epic' : 'ticket',
    ...parentOf(i, openSet),
    blockedBy: (parseBlockers(i.body) as number[]).filter(n => openSet.has(n)),
    labels: mapLabels(names),
    progress: epic ? progressOf(i) : null,
    ...chatOf(claims?.[i.number]),
    work: epic || names.some(n => n.startsWith('type:')),
    initiative: null
  }
}

const INITIATIVE_PREFIX = 'initiative:'

/** The issue's own `initiative:<slug>` labels (the bare `initiative` label is not one). */
function ownInitiatives(i: MapIssue): MapInitiative[] {
  const out: MapInitiative[] = []
  for (const l of i.labels ?? []) {
    const name = l.name ?? ''
    if (!name.startsWith(INITIATIVE_PREFIX)) continue
    const slug = name.slice(INITIATIVE_PREFIX.length).trim()
    if (!slug) continue
    const desc = (l.description ?? '').replace(/^Goal:\s*/i, '').trim()
    out.push({ slug, title: desc ? desc.charAt(0).toUpperCase() + desc.slice(1) : slug })
  }
  return out
}

/** Exactly one own initiative → it; none or several → null. */
const ownResult = (list: MapInitiative[]) => (list.length === 1 ? list[0]! : null)

/**
 * The issue's initiative: an epic → its own result (never inherits); a ticket with own labels → its own result;
 * a ticket without → walk open parents, skipping tickets with 0–1 labels, until the first epic (its own result).
 * A ticket in between with 2+ labels, no / closed parent, or a loop → null.
 */
function resolveInitiative(issue: MapIssue, byNum: Map<number, MapIssue>, nodes: Map<number, MapNode>): MapInitiative | null {
  const own = ownInitiatives(issue)
  const self = nodes.get(issue.number)!
  if (self.kind === 'epic' || own.length > 0) return ownResult(own)
  const seen = new Set<number>([issue.number])
  let p = self.parent
  while (p !== null) {
    if (seen.has(p)) return null
    seen.add(p)
    const node = nodes.get(p)
    const parentIssue = byNum.get(p)
    if (!node || !parentIssue) return null
    const list = ownInitiatives(parentIssue)
    if (node.kind === 'epic') return ownResult(list)
    if (list.length >= 2) return null
    p = node.parent
  }
  return null
}

/** Every open issue (PRs left out) as a map node. `claims` = `claimsByTicket` (null → no chat). */
export function mapNodes({ open, claims }: { open: MapIssue[], claims: Record<number, CardClaim> | null }): MapNode[] {
  const issues = open.filter(i => !i.pull_request)
  const openSet = new Set(issues.map(i => i.number))
  const nodes = issues.map(i => toNode(i, openSet, claims))
  const byNum = new Map(issues.map(i => [i.number, i]))
  const nodeByNum = new Map(nodes.map(n => [n.number, n]))
  return nodes.map((n, idx) => ({ ...n, initiative: resolveInitiative(issues[idx]!, byNum, nodeByNum) }))
}

/**
 * Issue number → ids of its waiting inbox cards (#5890), oldest `askedAt` first; cards with no readable time last,
 * ties keep input order. A card belongs to an issue by `cardOwner` (the board's waits-on-you rule); cards with no
 * id or no owning issue are dropped.
 */
export function cardsByIssue(rows: BoardItem[], cards: MapCard[]): Map<number, string[]> {
  const owner = cardOwner(rows)
  const grouped = new Map<number, Array<{ id: string, at: number | null }>>()
  for (const c of cards) {
    if (c.state !== 'waiting' || typeof c.id !== 'string' || !c.id) continue
    const n = owner(c)
    if (n === undefined) continue
    const list = grouped.get(n) ?? []
    list.push({ id: c.id, at: ms(c.askedAt) })
    grouped.set(n, list)
  }
  const out = new Map<number, string[]>()
  for (const [n, list] of grouped) {
    list.sort((a, b) => {
      const x = a.at ?? Infinity
      const y = b.at ?? Infinity
      return x === y ? 0 : x - y
    })
    out.set(n, list.map(e => e.id))
  }
  return out
}

/** The endpoint's answer: the snapshot joined with the board as shown now (`boardView`) and the raw rows' PR. */
export function mapView(snapshot: MapSnapshot | null, rows: BoardItem[], cards: MapCard[], now: number = Date.now()):
{ data: { nodes: MapViewNode[], updatedAt: string } | null, error: string | null } {
  if (!snapshot) return { data: null, error: 'No map yet: it is built by the next card sync.' }
  const view = new Map(boardView(rows, cards, now).map(r => [r.number, r]))
  const raw = new Map(rows.map(r => [r.number, r]))
  const drafts = new Set(snapshot.draftPrs ?? [])
  const byIssue = cardsByIssue(rows, cards)
  const nodes = (snapshot.nodes ?? []).map((n): MapViewNode => {
    const v = view.get(n.number)
    const prNumber = raw.get(n.number)?.prNumber ?? null
    return { ...n, initiative: n.initiative ?? null, stage: v?.column ?? null, checksRed: v?.checksRed ?? false, prNumber, prDraft: prNumber !== null && drafts.has(prNumber), cards: byIssue.get(n.number) ?? [] }
  })
  return { data: { nodes, updatedAt: snapshot.updatedAt }, error: null }
}
