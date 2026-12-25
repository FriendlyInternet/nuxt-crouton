/**
 * The four questions Loop Station asks (#5683). Pure — unit-tested; no Vue, and every
 * text on the question cards comes from here.
 *
 * Reads only what scripts/epic-blocks.mjs saved in epic-blocks.json (one period per 10
 * finished epics) and never recounts it. A number that was not measured is `null` and
 * says so on the page — never 0. "Better", "worse" and "about the same" come from
 * `direction`, nothing else.
 */
import type { EpicPeriod, EpicStage } from '../composables/useLoopData'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "15 to 18 Dec", or "19 Nov to 1 Dec" across a month — UTC, fixed English months. */
export function periodLabel(from: string, to: string): string {
  const a = new Date(from)
  const b = new Date(to)
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return `${from} to ${to}`
  const sameMonth = a.getUTCMonth() === b.getUTCMonth() && a.getUTCFullYear() === b.getUTCFullYear()
  const start = sameMonth ? `${a.getUTCDate()}` : `${a.getUTCDate()} ${MONTHS[a.getUTCMonth()]}`
  return `${start} to ${b.getUTCDate()} ${MONTHS[b.getUTCMonth()]}`
}

// ── direction ────────────────────────────────────────────────────────────────

export type Direction = 'better' | 'worse' | 'same' | 'too-early'
export interface DirectionRule { kind: 'pct' | 'number'; higherIsBetter: boolean }

const EARLIER = 3
const PCT_POINTS = 5
const NUMBER_SHARE = 0.2
const EPS = 1e-9 // so 75 − 70 counts as exactly 5 points despite floating point

/**
 * `values` oldest → newest, `null` = not measured. The newest compared, unrounded, with the
 * average of the last three earlier values that were measured. A percentage counts from 5
 * points, another number from 20% of that average. Newest not measured → null.
 */
export function direction(values: (number | null)[], rule: DirectionRule): Direction | null {
  const newest = values[values.length - 1]
  if (newest == null) return null
  const earlier = values.slice(0, -1).filter((v): v is number => v != null).slice(-EARLIER)
  if (earlier.length < EARLIER) return 'too-early'
  const avg = earlier.reduce((s, v) => s + v, 0) / earlier.length
  const diff = newest - avg
  let counts: boolean
  if (rule.kind === 'pct') counts = Math.abs(diff) >= PCT_POINTS - EPS
  else if (avg === 0) counts = newest !== 0
  else counts = Math.abs(diff) / avg >= NUMBER_SHARE - EPS
  if (!counts) return 'same'
  return (diff > 0) === rule.higherIsBetter ? 'better' : 'worse'
}

export function directionText(d: Direction | null): string | null {
  switch (d) {
    case 'better': return 'better than the 30 epics before'
    case 'worse': return 'worse than the 30 epics before'
    case 'same': return 'about the same as the 30 epics before'
    case 'too-early': return 'too early to compare'
    default: return null
  }
}

// ── names and what to do ─────────────────────────────────────────────────────

export const NOT_MEASURED = 'Not measured before 22 December.'

interface Named { name: string; todo: string }

/** The seven build-review checklist points a first review can fail on (#5682). */
export const REASONS: Record<string, Named> = {
  '1': { name: 'The rule in the ticket was broken or not tested', todo: 'Write the rule as one clear sentence, with a test for it.' },
  '2': { name: 'Something was copied instead of moved, or left behind', todo: 'Name in the ticket what must be removed.' },
  '3': { name: 'A quality setting was changed without being asked', todo: 'If the setting must change, say so in the ticket.' },
  '4': { name: 'It did more or something else than asked', todo: 'Say in the ticket what is not part of it.' },
  '5': { name: 'The approved plan was not followed', todo: 'Compare the plan with what was built: was the plan wrong, or the build?' },
  '6': { name: 'Not every step of the ticket was done', todo: 'Make tickets smaller, with fewer steps.' },
  '7': { name: 'The documentation was not updated', todo: 'Name the document in the ticket.' }
}

/** The kinds of repair run, in table order (used to break ties). */
export const REPAIRS: Record<string, Named> = {
  'revise': { name: 'Changing a PR after feedback', todo: 'Look at the reasons under the first question: those cause most of these changes.' },
  'fix-ci': { name: 'Fixing a failed check', todo: 'Look at which check fails most, and let the worker run it before it opens the PR.' },
  'ticket-revise': { name: 'Rewriting a ticket', todo: 'Look at why tickets are sent back before they start.' },
  'conflict': { name: 'Solving a merge conflict', todo: 'Start fewer tickets at once that touch the same files.' }
}

const STAGE_LABELS: Record<string, string> = {
  'work': 'Building a ticket',
  'ticket-review': 'Checking a ticket before it starts',
  'plan': 'Writing a plan',
  'plan-review': 'Reviewing a plan',
  'build-review': 'Reviewing the finished code',
  'revise': 'Changing a PR after feedback',
  'ticket-revise': 'Rewriting a ticket',
  'decompose': 'Splitting an epic',
  'conflict': 'Solving a merge conflict',
  'fix-ci': 'Fixing a failed check'
}

/** Plain name for a kind of run; an unknown one keeps its own name. */
export const stageLabel = (stage: string): string => STAGE_LABELS[stage] ?? stage

/** 1,540,000 → "1.5M", 440,000 → "440k", 950 → "950". */
export function compactTokens(n: number): string {
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`
  return String(Math.round(n))
}

export interface CountRow { id: string; name: string; count: number; todo: string | null }

const idOrder = (a: string, b: string) => {
  const na = Number(a)
  const nb = Number(b)
  if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb
  return a.localeCompare(b)
}

/** The three reasons that failed most; on a tie the lowest id first. An unknown id keeps its own name and has no sentence. */
export function reasonRows(failed: Record<string, number> | null | undefined): CountRow[] {
  return Object.entries(failed ?? {})
    .filter(([, n]) => n > 0)
    .sort(([a, x], [b, y]) => y - x || idOrder(a, b))
    .slice(0, 3)
    .map(([id, count]) => ({ id, name: REASONS[id]?.name ?? id, count, todo: REASONS[id]?.todo ?? null }))
}

/** Every kind of repair with a count, biggest first; on a tie the table order, unknown kinds last. */
export function repairRows(repairBy: Record<string, number> | null | undefined): CountRow[] {
  const order = Object.keys(REPAIRS)
  const rank = (s: string) => (order.includes(s) ? order.indexOf(s) : order.length)
  return Object.entries(repairBy ?? {})
    .filter(([, n]) => n > 0)
    .sort(([a, x], [b, y]) => y - x || rank(a) - rank(b) || a.localeCompare(b))
    .map(([id, count]) => ({ id, name: REPAIRS[id]?.name ?? id, count, todo: REPAIRS[id]?.todo ?? null }))
}

/** One line of a list under a question card (the component's shape). */
export interface QuestionListRow { key: string; name: string; text: string; muted: boolean }

export interface StageRow { stage: string; name: string; median: number | null; text: string }

/** Kinds of run by median tokens, heaviest first; one that saved no tokens says "not measured", last. */
export function stageRows(stages: EpicStage[] | null | undefined): StageRow[] {
  return [...(stages ?? [])]
    .sort((a, b) => {
      if (a.median == null && b.median == null) return stageLabel(a.stage).localeCompare(stageLabel(b.stage))
      if (a.median == null) return 1
      if (b.median == null) return -1
      return b.median - a.median || stageLabel(a.stage).localeCompare(stageLabel(b.stage))
    })
    .map((s) => ({
      stage: s.stage,
      name: stageLabel(s.stage),
      median: s.median ?? null,
      text: s.median == null ? 'not measured' : `${compactTokens(s.median)} tokens`
    }))
}

// ── the four cards ───────────────────────────────────────────────────────────

export type QuestionId = 'first-time' | 'repair' | 'cost' | 'sent-back'

export interface ChartPoint { label: string; value: number; tooltip: string }

export interface QuestionCardModel {
  id: QuestionId
  question: string
  /** The big number, e.g. "75%"; null when the newest period has no value. */
  value: string | null
  sentence: string
  direction: Direction | null
  directionText: string | null
  todo: string | null
  /** Percent cards draw their chart from 0 to 100. */
  pct: boolean
  points: ChartPoint[]
  notMeasured: boolean
  reasons?: CountRow[]
  repairs?: CountRow[]
  stages?: StageRow[]
}

const share = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : null)

interface QuestionDef {
  id: QuestionId
  question: string
  rule: DirectionRule
  value: (p: EpicPeriod) => number | null
  big: (v: number, p: EpicPeriod) => string
  sentence: (p: EpicPeriod) => string
  tooltip: (v: number, p: EpicPeriod) => string
  notMeasured: string
}

const DEFS: QuestionDef[] = [
  {
    id: 'first-time',
    question: 'Is the work right the first time?',
    rule: { kind: 'pct', higherIsBetter: true },
    value: (p) => share(p.approved, p.reviewed),
    big: (v) => `${Math.round(v)}%`,
    sentence: (p) => `${p.approved} of ${p.reviewed} PRs passed their first review. The others went back to the worker, which costs an extra round.`,
    tooltip: (v, p) => `${Math.round(v)}%, ${p.approved} of ${p.reviewed} PRs`,
    notMeasured: 'No PR had a first review in this period.'
  },
  {
    id: 'repair',
    question: 'How much of the work is repair?',
    rule: { kind: 'pct', higherIsBetter: false },
    value: (p) => share(p.repair, p.runs),
    big: (v) => `${Math.round(v)}%`,
    sentence: (p) => `${p.repair} of ${p.runs} runs fixed or redid earlier work.`,
    tooltip: (v, p) => `${Math.round(v)}%, ${p.repair} of ${p.runs} runs`,
    notMeasured: 'No runs were saved in this period.'
  },
  {
    id: 'cost',
    question: 'What does a finished ticket cost?',
    rule: { kind: 'number', higherIsBetter: false },
    value: (p) => (typeof p.tickets?.median === 'number' ? p.tickets.median : null),
    big: (v) => `${compactTokens(v)} tokens`,
    sentence: () => 'Half of the tickets used more, half used less. Counted: planning, building and reviewing. Not counted: the check before a ticket starts, and fixing failed checks.',
    tooltip: (v, p) => `${compactTokens(v)} tokens, ${p.tickets.count} tickets`,
    notMeasured: NOT_MEASURED
  },
  {
    id: 'sent-back',
    question: 'How often was finished work sent back?',
    rule: { kind: 'number', higherIsBetter: false },
    value: (p) => share(p.sentBack, p.reviewed),
    big: (v) => `${Math.round(v)} per 100 PRs`,
    sentence: (p) => `${p.sentBack} times, you or one of your chats asked for a change on something the pipeline had made.`,
    tooltip: (v, p) => `${Math.round(v)} per 100 PRs, ${p.sentBack} times`,
    notMeasured: 'No PR had a first review in this period.'
  }
]

function todoFor(id: QuestionId, p: EpicPeriod): string | null {
  switch (id) {
    case 'first-time': return reasonRows(p.failed)[0]?.todo ?? null
    case 'repair': return repairRows(p.repairBy)[0]?.todo ?? null
    case 'cost': return 'The kind of run at the top of the list uses the most. Saving there helps most.'
    case 'sent-back': return 'Look at what was asked for more than once: that belongs in a rule or in the ticket.'
  }
}

/** The four question cards for the saved periods (oldest first); the newest period is the one shown. */
export function questionCards(periods: EpicPeriod[]): QuestionCardModel[] {
  const list = periods ?? []
  const newest = list[list.length - 1]
  return DEFS.map((def) => {
    const values = list.map((p) => def.value(p))
    const points = list.flatMap((p, i) => {
      const v = values[i]
      if (v == null) return []
      const label = periodLabel(p.from, p.to)
      return [{ label, value: v, tooltip: `${label}: ${def.tooltip(v, p)}` }]
    })
    const v = newest ? values[values.length - 1] ?? null : null
    const base = { id: def.id, question: def.question, pct: def.rule.kind === 'pct', points }
    if (!newest || v == null) {
      return { ...base, value: null, sentence: def.notMeasured, direction: null, directionText: null, todo: null, notMeasured: true }
    }
    const d = direction(values, def.rule)
    const card: QuestionCardModel = {
      ...base,
      value: def.big(v, newest),
      sentence: def.sentence(newest),
      direction: d,
      directionText: directionText(d),
      todo: todoFor(def.id, newest),
      notMeasured: false
    }
    if (def.id === 'first-time') card.reasons = reasonRows(newest.failed)
    if (def.id === 'repair') card.repairs = repairRows(newest.repairBy)
    if (def.id === 'cost') card.stages = stageRows(newest.stages)
    return card
  })
}

/** "In the last period (15 to 18 Dec): 1 better, 2 about the same, 0 worse. 1 can't be compared yet." */
export function summaryLine(cards: QuestionCardModel[], label: string | null): string {
  if (!label) return 'No period of 10 finished epics is saved yet.'
  const count = (d: Direction) => cards.filter((c) => c.direction === d).length
  const cant = cards.filter((c) => c.direction === 'too-early' || c.direction == null).length
  const head = `In the last period (${label}): ${count('better')} better, ${count('same')} about the same, ${count('worse')} worse.`
  return cant ? `${head} ${cant} can't be compared yet.` : head
}

/** The summary line for the saved periods. */
export function summaryFor(periods: EpicPeriod[]): string {
  const list = periods ?? []
  const newest = list[list.length - 1]
  return summaryLine(questionCards(list), newest ? periodLabel(newest.from, newest.to) : null)
}
