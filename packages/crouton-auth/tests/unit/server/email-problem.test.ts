// @vitest-environment node
/**
 * Email "problem" rule (#3508) — the helper, the webhook-secret guard, the SQL
 * condition agreeing with the helper on a real in-memory SQLite, and both
 * endpoints (list + stats) run through their real handlers.
 */
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import * as authSchema from '../../../server/database/schema/auth'
import {
  EMAIL_PROBLEM_THRESHOLD_MS,
  deliveryCallbacksConfigured,
  emailProblemCondition,
  isEmailProblem
} from '../../../server/utils/email-problem'

const NOW = new Date('2026-12-01T12:00:00.000Z')
const minAgo = (m: number) => new Date(NOW.getTime() - m * 60_000)

interface Case {
  id: string
  status: string
  sentAt: Date | null
  createdAt: Date
  providerId: string | null
  /** expected reason (or null = no problem) with callbacks configured */
  on: string | null
  /** expected reason (or null = no problem) without a webhook secret */
  off: string | null
}

// One table drives the helper test, the agreement test and the endpoint tests.
const CASES: Case[] = [
  { id: 'sent-14m', status: 'sent', sentAt: minAgo(14), createdAt: minAgo(14), providerId: 'p1', on: null, off: null },
  { id: 'sent-16m', status: 'sent', sentAt: minAgo(16), createdAt: minAgo(16), providerId: 'p2', on: 'no-answer', off: null },
  { id: 'delivered-2h', status: 'delivered', sentAt: minAgo(120), createdAt: minAgo(120), providerId: 'p3', on: null, off: null },
  { id: 'bounced', status: 'bounced', sentAt: minAgo(30), createdAt: minAgo(30), providerId: 'p4', on: 'bounced', off: 'bounced' },
  { id: 'complained', status: 'complained', sentAt: minAgo(40), createdAt: minAgo(40), providerId: 'p5', on: 'complained', off: 'complained' },
  { id: 'failed', status: 'failed', sentAt: null, createdAt: minAgo(1), providerId: null, on: 'failed', off: 'failed' },
  { id: 'pending-16m', status: 'pending', sentAt: null, createdAt: minAgo(16), providerId: null, on: 'no-answer', off: 'no-answer' },
  { id: 'pending-5m', status: 'pending', sentAt: null, createdAt: minAgo(5), providerId: null, on: null, off: null },
  { id: 'sent-2h-no-provider', status: 'sent', sentAt: minAgo(120), createdAt: minAgo(121), providerId: null, on: null, off: null },
  { id: 'delayed-16m', status: 'delayed', sentAt: minAgo(17), createdAt: minAgo(17), providerId: 'p6', on: 'no-answer', off: null },
  { id: 'delayed-3m', status: 'delayed', sentAt: minAgo(3), createdAt: minAgo(3), providerId: 'p7', on: null, off: null }
]

const expected = (c: Case, judge: boolean) => (judge ? c.on : c.off)
const problemIds = (judge: boolean) => CASES.filter(c => expected(c, judge) !== null).map(c => c.id).sort()

describe('isEmailProblem — callbacks configured (T1)', () => {
  for (const c of CASES) {
    it(`${c.id} → ${c.on ?? 'ok'}`, () => {
      const r = isEmailProblem(c, NOW)
      expect(r.problem).toBe(c.on !== null)
      expect(r.reason ?? null).toBe(c.on)
    })
  }

  it('uses a 15-minute default threshold', () => {
    expect(EMAIL_PROBLEM_THRESHOLD_MS).toBe(15 * 60_000)
  })

  it('an unknown status is never a problem', () => {
    expect(isEmailProblem({ status: 'weird', sentAt: minAgo(999), createdAt: minAgo(999), providerId: 'x' }, NOW)).toEqual({ problem: false })
  })
})

describe('webhook-secret guard (T2)', () => {
  for (const c of CASES) {
    it(`${c.id} without callbacks → ${c.off ?? 'ok'}`, () => {
      const r = isEmailProblem(c, NOW, undefined, false)
      expect(r.problem).toBe(c.off !== null)
      expect(r.reason ?? null).toBe(c.off)
    })
  }

  it('deliveryCallbacksConfigured is true only for a non-empty secret', () => {
    expect(deliveryCallbacksConfigured({})).toBe(false)
    expect(deliveryCallbacksConfigured(undefined)).toBe(false)
    expect(deliveryCallbacksConfigured({ email: {} })).toBe(false)
    expect(deliveryCallbacksConfigured({ email: { resendWebhookSecret: '' } })).toBe(false)
    expect(deliveryCallbacksConfigured({ email: { resendWebhookSecret: 'whsec_x' } })).toBe(true)
  })
})

// --- real SQLite ---------------------------------------------------------

const DDL = [
  'CREATE TABLE `user` (`id` text PRIMARY KEY NOT NULL, `email` text NOT NULL);',
  'CREATE TABLE `member` (`id` text PRIMARY KEY NOT NULL, `organizationId` text NOT NULL, `userId` text NOT NULL);',
  'CREATE TABLE `auth_email_log` (`id` text PRIMARY KEY NOT NULL, `organizationId` text, `emailType` text NOT NULL, `recipientEmail` text NOT NULL, `status` text DEFAULT \'pending\' NOT NULL, `error` text, `sentAt` integer, `metadata` text, `providerId` text, `createdAt` integer NOT NULL);'
]

let db: ReturnType<typeof drizzle>

beforeEach(() => {
  const sqlite = new Database(':memory:')
  for (const s of DDL) sqlite.exec(s)
  db = drizzle(sqlite, { schema: authSchema })
  // Written through Drizzle so timestamps are stored as unix seconds, like production.
  db.insert(authSchema.authEmailLog).values(CASES.map(c => ({
    id: c.id,
    organizationId: 'team-a',
    emailType: 'invitation',
    recipientEmail: `${c.id}@example.com`,
    status: c.status,
    sentAt: c.sentAt,
    providerId: c.providerId,
    createdAt: c.createdAt
  }))).run()
  db.insert(authSchema.authEmailLog).values({
    id: 'team-b-failed',
    organizationId: 'team-b',
    emailType: 'invitation',
    recipientEmail: 'b@example.com',
    status: 'failed',
    createdAt: minAgo(2)
  }).run()
})

describe('emailProblemCondition agrees with isEmailProblem (T3)', () => {
  for (const judge of [true, false]) {
    it(`selects exactly the helper's problem rows (judgeNoAnswer=${judge})`, () => {
      const rows = db.select().from(authSchema.authEmailLog).all()
      const byHelper = rows.filter(r => isEmailProblem(r, NOW, undefined, judge).problem).map(r => r.id).sort()
      const bySql = db.select({ id: authSchema.authEmailLog.id }).from(authSchema.authEmailLog)
        .where(emailProblemCondition(NOW, undefined, judge)).all().map(r => r.id).sort()
      expect(bySql).toEqual(byHelper)
      expect(byHelper).toEqual([...problemIds(judge), 'team-b-failed'].sort())
    })
  }
})

// --- real handlers --------------------------------------------------------

vi.mock('../../../server/utils/permissions', () => ({
  requireCan: async (_e: unknown, action: string) => {
    if (action !== 'team:manage') throw new Error(`unexpected action ${action}`)
    return { team: { id: 'team-a' } }
  }
}))
vi.mock('../../../server/utils/database', async () => {
  const orm = await import('drizzle-orm')
  const schema = await import('../../../server/database/schema/auth')
  return { ...orm, useDB: () => db, tables: schema }
})

let runtimeConfig: unknown = {}
let query: Record<string, string> = {}
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getQuery', () => query)
vi.stubGlobal('useRuntimeConfig', () => runtimeConfig)
afterAll(() => vi.unstubAllGlobals())

const WITH_SECRET = { email: { resendWebhookSecret: 'whsec_x' } }

async function list(q: Record<string, string>) {
  query = q
  const handler = (await import('../../../server/api/teams/[id]/email-logs/index.get')).default as any
  return handler({})
}
async function stats() {
  const handler = (await import('../../../server/api/teams/[id]/email-logs/stats.get')).default as any
  return handler({})
}

describe('GET /email-logs (T4)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
  })

  for (const [label, cfg, judge] of [['with secret', WITH_SECRET, true], ['without secret', {}, false]] as const) {
    it(`flags every item like the helper (${label})`, async () => {
      runtimeConfig = cfg
      const res = await list({})
      expect(Object.keys(res).sort()).toEqual(['items', 'total'])
      expect(res.total).toBe(CASES.length)
      for (const item of res.items) {
        const c = CASES.find(x => x.id === item.id)!
        expect(item.problem, item.id).toBe(expected(c, judge) !== null)
        expect(item.problemReason, item.id).toBe(expected(c, judge))
      }
      expect(res.items.map((i: any) => i.id)).not.toContain('team-b-failed')
    })

    it(`problem=true lists only problem rows, paginated (${label})`, async () => {
      runtimeConfig = cfg
      const all = await list({ problem: 'true' })
      expect(all.total).toBe(problemIds(judge).length)
      expect(all.items.map((i: any) => i.id).sort()).toEqual(problemIds(judge))
      expect(all.items.every((i: any) => i.problem)).toBe(true)

      const p1 = await list({ problem: 'true', limit: '2', offset: '0' })
      const p2 = await list({ problem: 'true', limit: '2', offset: '2' })
      expect(p1.total).toBe(problemIds(judge).length)
      expect(p1.items).toHaveLength(2)
      const ids1 = p1.items.map((i: any) => i.id)
      const ids2 = p2.items.map((i: any) => i.id)
      expect(ids1.filter((id: string) => ids2.includes(id))).toEqual([])
    })
  }

  it('without a secret, a sent row silent for 16 min is not a problem', async () => {
    runtimeConfig = {}
    const all = await list({})
    expect(all.items.find((i: any) => i.id === 'sent-16m')).toMatchObject({ problem: false, problemReason: null })
    const problems = await list({ problem: 'true' })
    expect(problems.items.map((i: any) => i.id)).not.toContain('sent-16m')
  })
})

describe('GET /email-logs/stats (T5)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
  })

  for (const [label, cfg, judge] of [['with secret', WITH_SECRET, true], ['without secret', {}, false]] as const) {
    it(`counts problems like the helper and keeps today's keys (${label})`, async () => {
      runtimeConfig = cfg
      const res = await stats()
      const by = (s: string) => CASES.filter(c => c.status === s).length
      expect(res).toEqual({
        total: CASES.length,
        sent: by('sent'),
        failed: by('failed'),
        pending: by('pending'),
        delivered: by('delivered'),
        bounced: by('bounced'),
        delayed: by('delayed'),
        complained: by('complained'),
        problem: problemIds(judge).length,
        byType: { invitation: CASES.length }
      })
    })
  }

  it('the guard lowers the problem count by exactly the sent/delayed no-answer rows', async () => {
    runtimeConfig = WITH_SECRET
    const on = (await stats()).problem
    runtimeConfig = {}
    const off = (await stats()).problem
    expect(on - off).toBe(2)
  })
})
