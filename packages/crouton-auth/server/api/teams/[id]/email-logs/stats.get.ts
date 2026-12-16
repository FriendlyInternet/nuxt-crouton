/**
 * GET /api/teams/[id]/email-logs/stats
 *
 * Get email log statistics for a team. Requires the `team:manage` action.
 * Returns counts by status and by email type, plus `problem` — rows
 * isEmailProblem flags (server/utils/email-problem.ts; 'no answer' is only
 * judged when the Resend webhook secret is set).
 */
import { requireCan } from '../../../../utils/permissions'
import { useDB, tables, count, and } from '../../../../utils/database'
import { teamEmailLogScope } from '../../../../utils/email-log-scope'
import { deliveryCallbacksConfigured, emailProblemCondition } from '../../../../utils/email-problem'

/** Statuses reported as their own count (0 when none) */
const STATUS_KEYS = ['sent', 'failed', 'pending', 'delivered', 'bounced', 'delayed', 'complained'] as const

const totalOf = (rows: Array<{ total: number }>) => rows[0]?.total ?? 0

function tally(rows: Array<{ key: string, count: number }>): Record<string, number> {
  return Object.fromEntries(rows.map(r => [r.key, r.count]))
}

export default defineEventHandler(async (event) => {
  const { team } = await requireCan(event, 'team:manage')

  const db = useDB()
  const now = new Date()
  const judgeNoAnswer = deliveryCallbacksConfigured(useRuntimeConfig(event))

  // This team's emails, plus team-less ones to its members (#3546)
  const emailFilter = teamEmailLogScope(db, team.id)

  // Total count
  const totalRows = await db
    .select({ total: count() })
    .from(tables.authEmailLog)
    .where(emailFilter)

  // Problem count (#3508), same team scope as the other counts
  const problemRows = await db
    .select({ total: count() })
    .from(tables.authEmailLog)
    .where(and(emailFilter, emailProblemCondition(now, undefined, judgeNoAnswer)))

  // Count by status
  const statusCounts = await db
    .select({
      key: tables.authEmailLog.status,
      count: count()
    })
    .from(tables.authEmailLog)
    .where(emailFilter)
    .groupBy(tables.authEmailLog.status)

  // Count by type
  const typeCounts = await db
    .select({
      key: tables.authEmailLog.emailType,
      count: count()
    })
    .from(tables.authEmailLog)
    .where(emailFilter)
    .groupBy(tables.authEmailLog.emailType)

  const statusMap = tally(statusCounts)
  const byStatus = Object.fromEntries(STATUS_KEYS.map(s => [s, statusMap[s] ?? 0])) as Record<typeof STATUS_KEYS[number], number>

  return {
    total: totalOf(totalRows),
    ...byStatus,
    problem: totalOf(problemRows),
    byType: tally(typeCounts)
  }
})
