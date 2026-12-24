// Pure rules for the Map tab's data (#5704). No Nitro globals, so it unit-tests.
// The card sync (cards-sync-run.ts `writeMap`) turns the full open-issue list (#5700) plus the chat
// claims into one snapshot per team (KV `status-map:<teamId>`), with no extra GitHub read.
// GET /api/status/map (`mapView`) joins it with the live board rows for stage, PR and red checks.
import { parseBlockers } from '../../../../scripts/lib/parse-blockers.mjs'
import { CHAT_COLORS } from '../../app/utils/claim-badge'
import type { CardClaim } from './claim-core'
import { boardView, type BoardCard, type BoardItem, type Stage } from './board-core'

/** One entry of GitHub's open-issue list, as far as the map reads it. */
export interface MapIssue {
  number: number
  title: string
  html_url: string
  body: string | null
  labels?: Array<{ name?: string }>
  pull_request?: unknown
  parent_issue_url?: string | null
  sub_issues_summary?: { total?: number, completed?: number } | null
}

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
}

export interface MapSnapshot { nodes: MapNode[], draftPrs: number[], updatedAt: string }

export interface MapViewNode extends MapNode {
  stage: Stage | null
  checksRed: boolean
  prNumber: number | null
  prDraft: boolean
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
    work: epic || names.some(n => n.startsWith('type:'))
  }
}

/** Every open issue (PRs left out) as a map node. `claims` = `claimsByTicket` (null → no chat). */
export function mapNodes({ open, claims }: { open: MapIssue[], claims: Record<number, CardClaim> | null }): MapNode[] {
  const issues = open.filter(i => !i.pull_request)
  const openSet = new Set(issues.map(i => i.number))
  return issues.map(i => toNode(i, openSet, claims))
}

/** The endpoint's answer: the snapshot joined with the board as shown now (`boardView`) and the raw rows' PR. */
export function mapView(snapshot: MapSnapshot | null, rows: BoardItem[], cards: BoardCard[], now: number = Date.now()):
{ data: { nodes: MapViewNode[], updatedAt: string } | null, error: string | null } {
  if (!snapshot) return { data: null, error: 'No map yet: it is built by the next card sync.' }
  const view = new Map(boardView(rows, cards, now).map(r => [r.number, r]))
  const raw = new Map(rows.map(r => [r.number, r]))
  const drafts = new Set(snapshot.draftPrs ?? [])
  const nodes = (snapshot.nodes ?? []).map((n): MapViewNode => {
    const v = view.get(n.number)
    const prNumber = raw.get(n.number)?.prNumber ?? null
    return { ...n, stage: v?.column ?? null, checksRed: v?.checksRed ?? false, prNumber, prDraft: prNumber !== null && drafts.has(prNumber) }
  })
  return { data: { nodes, updatedAt: snapshot.updatedAt }, error: null }
}
