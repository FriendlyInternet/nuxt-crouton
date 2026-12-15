/**
 * GET /api/teams/[id]/email-logs
 *
 * List auth email logs for a team. Requires the `team:manage` action.
 * Scoped by teamEmailLogScope: this team's emails, plus team-less ones to its members (#3546).
 *
 * Query params:
 * - type: filter by email type (verification, password-reset, invitation, magic-link)
 * - status: filter by status (pending, sent, failed, delivered, bounced, delayed, complained)
 * - problem: `true` → only rows isEmailProblem flags (see server/utils/email-problem.ts;
 *   'no answer' only when the Resend webhook secret is set)
 * - limit: max results (default 50, max 200)
 * - offset: pagination offset (default 0)
 *
 * Each item carries `problem` (boolean) and `problemReason` (reason or null).
 */
import { requireCan } from '../../../../utils/permissions'
import { useDB, tables, eq, and, desc, count } from '../../../../utils/database'
import { teamEmailLogScope } from '../../../../utils/email-log-scope'
import { deliveryCallbacksConfigured, emailProblemCondition, isEmailProblem } from '../../../../utils/email-problem'

export default defineEventHandler(async (event) => {
  const { team } = await requireCan(event, 'team:manage')

  const query = getQuery(event)
  const emailType = query.type as string | undefined
  const status = query.status as string | undefined
  const limit = Math.min(Number(query.limit) || 50, 200)
  const offset = Number(query.offset) || 0
  const onlyProblems = query.problem === 'true'

  // One clock + one guard per request, so the filter and the per-item flag agree
  const now = new Date()
  const judgeNoAnswer = deliveryCallbacksConfigured(useRuntimeConfig(event))

  const db = useDB()

  // Build where conditions
  const conditions: any[] = [teamEmailLogScope(db, team.id)]

  if (emailType) {
    conditions.push(eq(tables.authEmailLog.emailType, emailType))
  }
  if (status) {
    conditions.push(eq(tables.authEmailLog.status, status))
  }
  if (onlyProblems) {
    conditions.push(emailProblemCondition(now, undefined, judgeNoAnswer))
  }

  const whereClause = conditions.length > 1 ? and(...conditions) : conditions[0]

  // Get total count
  const [countResult] = await db
    .select({ total: count() })
    .from(tables.authEmailLog)
    .where(whereClause)

  // Get paginated results (flagged per row below)
  const rows = await db
    .select()
    .from(tables.authEmailLog)
    .where(whereClause)
    .orderBy(desc(tables.authEmailLog.createdAt))
    .limit(limit)
    .offset(offset)

  const items = rows.map((row: any) => {
    const { problem, reason } = isEmailProblem(row, now, undefined, judgeNoAnswer)
    return { ...row, problem, problemReason: reason ?? null }
  })

  return {
    items,
    total: countResult?.total ?? 0
  }
})
