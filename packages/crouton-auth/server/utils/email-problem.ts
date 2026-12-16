/**
 * Which auth email log rows are a "problem" (#3508).
 *
 * Rule (one rule, exported twice — as a row check and as a Drizzle condition;
 * an agreement test keeps the two identical):
 * - failed | bounced | complained → problem, reason = the status
 * - delivered → fine
 * - sent | delayed, with a providerId, sentAt older than the threshold → 'no-answer'
 *   — only judged when delivery callbacks are configured (`judgeNoAnswer`);
 *   without a Resend webhook secret no event can ever arrive, so silence says nothing.
 *   Rows without a providerId (logged before #3439) are never judged.
 * - pending with createdAt older than the threshold → 'no-answer'
 *   (our own send never reported back — independent of provider callbacks)
 * - anything else → fine
 *
 * Imports only drizzle-orm and the schema, so it loads without the hub `db` global.
 */
import { and, eq, inArray, isNotNull, lt, or } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import { authEmailLog } from '../database/schema/auth'

export const EMAIL_PROBLEM_THRESHOLD_MS = 15 * 60_000

export type EmailProblemReason = 'failed' | 'bounced' | 'complained' | 'no-answer'

const HARD_FAILURES = ['failed', 'bounced', 'complained'] as const
const AWAITING_ANSWER = ['sent', 'delayed'] as const

type Rule = (row: EmailProblemRow, now: Date, thresholdMs: number, judgeNoAnswer: boolean) => EmailProblemReason | null

function olderThan(at: Date | null, now: Date, thresholdMs: number): boolean {
  return at !== null && now.getTime() - at.getTime() > thresholdMs
}

/** sent | delayed: silent past the threshold, only with a providerId and callbacks configured */
const awaitingAnswer: Rule = (row, now, thresholdMs, judgeNoAnswer) =>
  judgeNoAnswer && row.providerId && olderThan(row.sentAt, now, thresholdMs) ? 'no-answer' : null

/** One rule per status; a status missing here (delivered, unknown) is never a problem. */
const RULES: Record<string, Rule> = {
  failed: () => 'failed',
  bounced: () => 'bounced',
  complained: () => 'complained',
  sent: awaitingAnswer,
  delayed: awaitingAnswer,
  pending: (row, now, thresholdMs) => (olderThan(row.createdAt, now, thresholdMs) ? 'no-answer' : null)
}

/**
 * True only when the app has a Resend webhook secret — the same check the
 * receiver (crouton-email `webhooks/resend.post.ts`) uses before answering 503.
 * Reads a plain object so it's testable without Nitro; when crouton-email is
 * absent `email` is undefined and this is false.
 */
export function deliveryCallbacksConfigured(runtimeConfig: unknown): boolean {
  const secret = (runtimeConfig as { email?: { resendWebhookSecret?: unknown } } | null | undefined)?.email?.resendWebhookSecret
  return typeof secret === 'string' && secret.length > 0
}

export interface EmailProblemRow {
  status: string
  sentAt: Date | null
  createdAt: Date
  providerId: string | null
}

/** Is this email log row a problem, and why? (the rule at the top of this file) */
export function isEmailProblem(
  row: EmailProblemRow,
  now: Date,
  thresholdMs: number = EMAIL_PROBLEM_THRESHOLD_MS,
  judgeNoAnswer = true
): { problem: boolean, reason?: EmailProblemReason } {
  const rule = Object.hasOwn(RULES, row.status) ? RULES[row.status]! : () => null
  const reason = rule(row, now, thresholdMs, judgeNoAnswer)
  return reason ? { problem: true, reason } : { problem: false }
}

/** The same rule as `isEmailProblem`, as a Drizzle condition on `auth_email_log`. */
export function emailProblemCondition(
  now: Date,
  thresholdMs: number = EMAIL_PROBLEM_THRESHOLD_MS,
  judgeNoAnswer = true
): SQL {
  // Columns are stored as unix seconds; compare against a Date so Drizzle maps it.
  const cutoff = new Date(now.getTime() - thresholdMs)
  const list: SQL[] = [
    inArray(authEmailLog.status, [...HARD_FAILURES]),
    and(eq(authEmailLog.status, 'pending'), lt(authEmailLog.createdAt, cutoff))!
  ]
  if (judgeNoAnswer) {
    list.push(and(
      inArray(authEmailLog.status, [...AWAITING_ANSWER]),
      isNotNull(authEmailLog.providerId),
      isNotNull(authEmailLog.sentAt),
      lt(authEmailLog.sentAt, cutoff)
    )!)
  }
  return or(...list)!
}
