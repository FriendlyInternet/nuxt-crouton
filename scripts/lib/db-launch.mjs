/**
 * db-launch.mjs — the "launch" rule set db-clone applies when the TARGET is production (#5381).
 *
 * A copy into production keeps the content, the teams and the real people, and never brings
 * staging-only data: open sessions, sign-in codes, signing keys, tokens, rate-limit rows,
 * invitations, passkeys, domain checks, or test accounts. Anything a test account (or the demo
 * seed) created is handed to a real owner/admin of the same team, or to the `--owner` user.
 *
 * Everything here runs on an in-memory `node:sqlite` copy of the source dump — nothing touches a
 * remote database. db-clone then imports ONLY the cleaned dump this module writes, so the target
 * can never receive a test account, session or key, even if the import stops partway.
 *
 * Node core only: the db-clone workflow runs no `pnpm install`.
 */
import { createRequire } from 'node:module'
import { isUserTable } from './wrangler-d1.mjs'

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')

/** Tables whose rows never reach production (the tables themselves stay — schema only). */
export const NEVER_COPY = [
  'session', 'verification', 'auth_email_log', 'jwks', 'rateLimit', 'invitation', 'passkey',
  'oauthAccessToken', 'oauthRefreshToken', 'oauthConsent', 'oauthClient', 'oauthClientAssertion',
  'oauthClientResource', 'oauthResource', 'scopedAccessToken', 'scopedAccessGrant', 'domain'
]

/** Per-user rows dropped together with a test account: table → the column holding the user id. */
const USER_ROWS = [['account', 'userId'], ['member', 'userId'], ['user_profile', 'userId'], ['twoFactor', 'userId'], ['subscription', 'referenceId']]

/** Columns that point a row at its team. */
const TEAM_COLS = ['teamId', 'team_id', 'organizationId']

/** The only columns the demo-data seed writes the literal `seed` into. */
const AUTHOR_COLS = new Set(['owner', 'createdBy', 'updatedBy'])

const q = name => `"${String(name).replace(/"/g, '""')}"`

/** Open the source dump in memory with foreign keys OFF, so it loads whatever order its rows come in. */
export function openSourceDb(dumpSql) {
  const db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: false })
  db.exec(dumpSql)
  return db
}

/** A staging-only test login: `@example.com` (review/clean-room logins), `@resend.dev` or an `email-probe:` id. */
export function isTestAccount(user) {
  const email = String(user?.email ?? '').trim().toLowerCase()
  return email.endsWith('@example.com') || email.endsWith('@resend.dev') || String(user?.id ?? '').startsWith('email-probe:')
}

/** A team a test login made: a `review-` slug, or a personal team owned by a dropped user. */
export function isTestTeam(org, droppedUserIds) {
  if (String(org?.slug ?? '').startsWith('review-')) return 'review- slug'
  if (Number(org?.personal) === 1 && droppedUserIds.has(org?.ownerId)) return 'personal team of a test account'
  return false
}

function userTables(db) {
  return db.prepare('SELECT name FROM sqlite_master WHERE type=\'table\' ORDER BY rowid').all().map(r => r.name).filter(isUserTable)
}

function columns(db, table) {
  return db.prepare(`PRAGMA table_info(${q(table)})`).all()
}

const isTextCol = c => !c.type || /TEXT/i.test(c.type)
const teamColOf = (table, cols) => (table === 'organization' ? 'id' : TEAM_COLS.find(t => cols.some(c => c.name === t)))
const count = (db, table) => Number(db.prepare(`SELECT COUNT(*) AS n FROM ${q(table)}`).get().n)
const readAll = (db, has, table) => (has.has(table) ? db.prepare(`SELECT * FROM ${q(table)}`).all() : [])
const isHandOverValue = (dropped, col, value) => dropped.has(value) || (AUTHOR_COLS.has(col) && value === 'seed')
const inList = col => `${q(col)} IN (SELECT value FROM json_each(?))`

const ROLE_RANK = { owner: 0, admin: 1 }
const rank = role => ROLE_RANK[role] ?? 2
/** Owner before admin, then the earliest join, then member.id so the pick is stable. */
const byAdminPreference = (a, b) => rank(a.role) - rank(b.role) || Number(a.createdAt) - Number(b.createdAt) || String(a.id).localeCompare(String(b.id))

// ---------------------------------------------------------------------------
// planning (reads only — every stop is decided here, before any change)
// ---------------------------------------------------------------------------

/** Split users into kept and dropped (test accounts); returns the dropped ids. */
function planUsers(users, report) {
  const dropped = new Set()
  for (const u of users) {
    if (isTestAccount(u)) {
      dropped.add(u.id)
      report.skipped.push({ email: u.email, reason: 'test account' })
    } else {
      report.kept.push({ email: u.email, superAdmin: Number(u.superAdmin) === 1 })
    }
  }
  return dropped
}

/** Teams a test login made; returns their ids. */
function planTestTeams(orgs, dropped, report) {
  const testTeams = new Set()
  for (const o of orgs) {
    const why = isTestTeam(o, dropped)
    if (!why) continue
    testTeams.add(o.id)
    report.skippedTeams.push({ slug: o.slug, id: o.id, reason: why })
  }
  return testTeams
}

/** The `--owner` user: a kept user in the source (case-insensitive email), or a stop. */
function findOwner(ctx, owner) {
  if (!owner) return null
  const want = String(owner).trim().toLowerCase()
  const user = ctx.users.find(u => String(u.email ?? '').toLowerCase() === want && !ctx.dropped.has(u.id))
  if (!user) ctx.stops.push(`${owner} is not a kept user in the source`)
  return user ?? null
}

function teamLabel(ctx, id) {
  const o = ctx.orgs.find(x => x.id === id)
  return o ? `${o.slug} (${id})` : id
}

/** A team with no kept owner/admin falls to `--owner` (made the team's owner), or stops the run. */
function assignOwner(ctx, teamId) {
  if (!ctx.ownerUser) {
    ctx.stops.push(`team ${teamLabel(ctx, teamId)} has no kept owner or admin — pass --owner <email> (a real user in the source)`)
    return null
  }
  const userId = ctx.ownerUser.id
  const existing = ctx.members.find(m => m.organizationId === teamId && m.userId === userId)
  ctx.membershipPlan.push({ teamId, userId, action: existing ? 'raised' : 'added', memberId: existing?.id })
  ctx.report.admins.push({ team: teamLabel(ctx, teamId), user: ctx.ownerUser.email, role: 'owner (--owner)' })
  return userId
}

/** The user that receives a team's handed-over rows (cached per team). Never another team's admin. */
function resolveTeam(ctx, teamId) {
  if (ctx.adminOf.has(teamId)) return ctx.adminOf.get(teamId)
  const admin = ctx.members
    .filter(m => m.organizationId === teamId && ctx.keptById.has(m.userId) && rank(m.role) < 2)
    .sort(byAdminPreference)[0]
  let pick = null
  if (admin) {
    pick = admin.userId
    ctx.report.admins.push({ team: teamLabel(ctx, teamId), user: ctx.keptById.get(pick).email, role: admin.role })
  } else {
    pick = assignOwner(ctx, teamId)
  }
  ctx.adminOf.set(teamId, pick)
  return pick
}

/** True when the row is deleted anyway (a dropped user's own row, or a test team's row). */
function rowIsRemoved(ctx, table, row, meta) {
  if (table === 'user') return ctx.dropped.has(row.id)
  if (meta.userCol && ctx.dropped.has(row[meta.userCol])) return true
  return Boolean(meta.teamCol) && ctx.testTeams.has(row[meta.teamCol])
}

/** Who a row is handed to: its team's admin, else `--owner` for a row with no team, else a stop (null). */
function handOverTarget(ctx, table, row, meta) {
  const team = meta.teamCol ? row[meta.teamCol] : null
  if (team != null) return resolveTeam(ctx, team)
  if (ctx.ownerUser) return ctx.ownerUser.id
  ctx.noTeam.set(table, (ctx.noTeam.get(table) ?? 0) + 1)
  return null
}

function planTable(ctx, table) {
  const cols = columns(ctx.db, table)
  const meta = {
    textCols: cols.filter(isTextCol).map(c => c.name),
    teamCol: teamColOf(table, cols),
    userCol: USER_ROWS.find(([t]) => t === table)?.[1]
  }
  for (const row of ctx.db.prepare(`SELECT rowid AS __rid, * FROM ${q(table)}`).all()) {
    if (rowIsRemoved(ctx, table, row, meta)) continue
    const hits = meta.textCols.filter(c => isHandOverValue(ctx.dropped, c, row[c]))
    if (!hits.length) continue
    const to = handOverTarget(ctx, table, row, meta)
    if (!to) continue
    ctx.updates.push({ table, rid: row.__rid, set: Object.fromEntries(hits.map(c => [c, to])) })
    const key = `${table}\u0000${to}`
    ctx.handed.set(key, (ctx.handed.get(key) ?? 0) + 1)
  }
}

/** Hand-over over every text column of every remaining row. */
function planHandOver(ctx) {
  for (const t of ctx.tables) if (!NEVER_COPY.includes(t)) planTable(ctx, t)
  for (const [t, n] of ctx.noTeam) ctx.stops.push(`${n} row(s) in ${t} have no team and point at a test account or "seed" — pass --owner <email>`)
}

// ---------------------------------------------------------------------------
// mutation (only after a plan with no stops)
// ---------------------------------------------------------------------------

function deleteRows(ctx) {
  const { db, has } = ctx
  for (const t of NEVER_COPY) if (has.has(t)) db.exec(`DELETE FROM ${q(t)}`)
  const idsJson = JSON.stringify([...ctx.dropped])
  for (const [t, col] of USER_ROWS) if (has.has(t)) db.prepare(`DELETE FROM ${q(t)} WHERE ${inList(col)}`).run(idsJson)
  if (has.has('user')) db.prepare(`DELETE FROM "user" WHERE ${inList('id')}`).run(idsJson)
  const teamsJson = JSON.stringify([...ctx.testTeams])
  for (const t of ctx.tables.filter(x => x !== 'organization')) {
    const cols = columns(db, t).map(c => c.name)
    for (const tc of TEAM_COLS.filter(c => cols.includes(c))) db.prepare(`DELETE FROM ${q(t)} WHERE ${inList(tc)}`).run(teamsJson)
  }
  if (has.has('organization')) db.prepare(`DELETE FROM "organization" WHERE ${inList('id')}`).run(teamsJson)
}

function applyUpdates(ctx) {
  for (const u of ctx.updates) {
    const cols = Object.keys(u.set)
    ctx.db.prepare(`UPDATE ${q(u.table)} SET ${cols.map(c => `${q(c)} = ?`).join(', ')} WHERE rowid = ?`).run(...cols.map(c => u.set[c]), u.rid)
  }
}

function applyMemberships(ctx, now) {
  const { db } = ctx
  for (const m of ctx.membershipPlan) {
    if (m.action === 'raised') db.prepare('UPDATE "member" SET "role" = \'owner\' WHERE "id" = ?').run(m.memberId)
    else db.prepare('INSERT INTO "member" ("id", "userId", "organizationId", "role", "createdAt") VALUES (?, ?, ?, \'owner\', ?)').run(`launch-owner-${m.teamId}`, m.userId, m.teamId, Math.floor(now / 1000))
    const org = ctx.orgs.find(o => o.id === m.teamId)
    if (org && (org.ownerId == null || ctx.dropped.has(org.ownerId))) db.prepare('UPDATE "organization" SET "ownerId" = ? WHERE "id" = ?').run(m.userId, m.teamId)
    ctx.report.memberships.push({ team: teamLabel(ctx, m.teamId), user: ctx.keptById.get(m.userId)?.email, action: m.action })
  }
}

function mutate(ctx, now) {
  ctx.db.exec('BEGIN')
  try {
    deleteRows(ctx)
    applyUpdates(ctx)
    applyMemberships(ctx, now)
    ctx.db.exec('COMMIT')
  } catch (err) {
    ctx.db.exec('ROLLBACK')
    throw err
  }
}

function finishReport(ctx) {
  for (const [key, rows] of ctx.handed) {
    const [table, to] = key.split('\u0000')
    ctx.report.handedOver.push({ table, to: ctx.keptById.get(to)?.email ?? to, rows })
  }
  for (const t of ctx.tables) ctx.report.finalCounts[t] = count(ctx.db, t)
}

/**
 * Apply the launch rules to the in-memory source. A planning pass collects every stop first;
 * when there is any, it returns `{ ok: false, error }` with the database untouched.
 */
export function applyLaunchRules(db, { owner, now = Date.now() } = {}) {
  const tables = userTables(db)
  const has = new Set(tables)
  const report = { emptied: [], kept: [], skipped: [], skippedTeams: [], admins: [], memberships: [], handedOver: [], finalCounts: {} }
  for (const t of NEVER_COPY) if (has.has(t)) report.emptied.push({ table: t, rows: count(db, t) })

  const users = readAll(db, has, 'user')
  const dropped = planUsers(users, report)
  const orgs = readAll(db, has, 'organization')
  const ctx = {
    db, tables, has, report, users, orgs, dropped,
    stops: [],
    keptById: new Map(users.filter(u => !dropped.has(u.id)).map(u => [u.id, u])),
    testTeams: planTestTeams(orgs, dropped, report),
    members: readAll(db, has, 'member'),
    adminOf: new Map(), // teamId → userId
    membershipPlan: [], // { teamId, userId, action, memberId? }
    updates: [], // { table, rid, set: { col: value } }
    handed: new Map(), // `${table}\u0000${to}` → rows
    noTeam: new Map() // table → rows needing --owner
  }
  ctx.ownerUser = findOwner(ctx, owner)
  for (const o of orgs) if (!ctx.testTeams.has(o.id)) resolveTeam(ctx, o.id)
  planHandOver(ctx)
  if (ctx.stops.length) return { ok: false, error: [...new Set(ctx.stops)].join('\n'), report }

  mutate(ctx, now)
  finishReport(ctx)
  return { ok: true, report, droppedIds: dropped }
}

// ---------------------------------------------------------------------------
// whole-database check
// ---------------------------------------------------------------------------

function scanRow(table, cols, row, dropped, out) {
  for (const c of cols) {
    if (dropped.has(row[c])) out.push(`${table}.${c}: still holds dropped user id ${row[c]}`)
    if (AUTHOR_COLS.has(c) && row[c] === 'seed') out.push(`${table}.${c}: still "seed"`)
  }
  if (table === 'user' && isTestAccount(row)) out.push(`user: test account ${row.email} still present`)
}

function scanTable(db, table, dropped, out) {
  if (NEVER_COPY.includes(table) && count(db, table) > 0) out.push(`${table}: has rows (never copied to production)`)
  const cols = columns(db, table).map(c => c.name)
  for (const row of db.prepare(`SELECT * FROM ${q(table)}`).all()) scanRow(table, cols, row, dropped, out)
}

function scanMembers(db, out) {
  const orphans = db.prepare('SELECT m."id" AS id, m."userId" AS userId FROM "member" m LEFT JOIN "user" u ON u."id" = m."userId" WHERE u."id" IS NULL').all()
  for (const r of orphans) out.push(`member ${r.id}: userId ${r.userId} has no user row`)
}

function scanForeignKeys(db, out) {
  for (const r of db.prepare('PRAGMA foreign_key_check').all()) {
    if (isUserTable(r.table)) out.push(`${r.table} row ${r.rowid}: foreign key to ${r.parent} points at a missing row`)
  }
}

/**
 * Whole-database check, independent of the hand-over: reads EVERY column of every table.
 * Returns a list of violations (empty = safe to write).
 */
export function scanLaunchInvariants(db, droppedIds) {
  const out = []
  const tables = userTables(db)
  const dropped = droppedIds instanceof Set ? droppedIds : new Set(droppedIds)
  for (const t of tables) scanTable(db, t, dropped, out)
  if (tables.includes('member')) scanMembers(db, out)
  scanForeignKeys(db, out)
  return out
}

/** User tables sorted parents-first over their foreign keys. A self-reference is ignored; a cycle throws. */
export function tableOrder(db) {
  const tables = userTables(db)
  const set = new Set(tables)
  const parents = new Map(tables.map(t => [t, [...new Set(db.prepare(`PRAGMA foreign_key_list(${q(t)})`).all().map(f => f.table))].filter(p => p !== t && set.has(p))]))
  const done = new Set()
  const onPath = []
  const order = []
  const visit = (t) => {
    if (done.has(t)) return
    const i = onPath.indexOf(t)
    if (i >= 0) throw new Error(`foreign-key cycle between ${onPath[i]} and ${onPath[onPath.length - 1]}`)
    onPath.push(t)
    for (const p of parents.get(t)) visit(p)
    onPath.pop()
    done.add(t)
    order.push(t)
  }
  for (const t of tables) visit(t)
  return order
}

function sqlValue(v) {
  if (v === null || v === undefined) return 'NULL'
  if (typeof v === 'bigint') return v.toString()
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : (v > 0 ? '9e999' : '-9e999')
  if (v instanceof Uint8Array) return `X'${Buffer.from(v).toString('hex')}'`
  return `'${String(v).replace(/'/g, '\'\'')}'`
}

/**
 * The cleaned dump as a list of statements: tables, then rows parents-first, then indexes, views
 * and triggers LAST (so an app trigger can't skip or change rows during the import).
 */
export function cleanedDumpStatements(db) {
  const order = tableOrder(db)
  const master = db.prepare('SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY rowid').all()
  const stmts = ['PRAGMA defer_foreign_keys = TRUE;']
  for (const t of order) stmts.push(`${master.find(m => m.type === 'table' && m.name === t).sql};`)
  for (const t of order) {
    const stmt = db.prepare(`SELECT * FROM ${q(t)}`)
    stmt.setReadBigInts(true)
    for (const row of stmt.all()) {
      const cols = Object.keys(row)
      stmts.push(`INSERT INTO ${q(t)} (${cols.map(q).join(', ')}) VALUES (${cols.map(c => sqlValue(row[c])).join(', ')});`)
    }
  }
  for (const type of ['index', 'view', 'trigger']) {
    for (const m of master) if (m.type === type && isUserTable(m.name) && isUserTable(m.tbl_name)) stmts.push(`${m.sql};`)
  }
  return stmts
}

/** The cleaned dump as SQL text (what db-clone writes to the file it imports into production). */
export function cleanedDumpSql(db) {
  return cleanedDumpStatements(db).join('\n') + '\n'
}

/** Tables whose row count after the import differs from the planned count. */
export function compareCounts(planned, actual) {
  const names = [...new Set([...Object.keys(planned ?? {}), ...Object.keys(actual ?? {})])]
  return names
    .map(table => ({ table, planned: Number(planned?.[table] ?? 0), actual: Number(actual?.[table] ?? 0) }))
    .filter(d => d.planned !== d.actual)
}

/** One report section: a heading, one line per item, `(none)` when empty (unless `hideEmpty`). */
function section(lines, title, items, fmt, hideEmpty = false) {
  if (!items.length && hideEmpty) return
  lines.push(`  ${title}:`)
  for (const item of items) lines.push(`    ${fmt(item)}`)
  if (!items.length) lines.push('    (none)')
}

/** The report as printable lines. */
export function formatLaunchReport(report) {
  const lines = ['Launch report']
  section(lines, 'Emptied (never copied)', report.emptied, e => `${e.table}: ${e.rows} row(s)`)
  section(lines, 'Users kept', report.kept, u => `${u.email}${u.superAdmin ? '  (superAdmin)' : ''}`)
  section(lines, 'Users skipped', report.skipped, u => `${u.email} — ${u.reason}`)
  section(lines, 'Test teams skipped', report.skippedTeams, t => `${t.slug} (${t.id}) — ${t.reason}`)
  section(lines, 'Team admin chosen', report.admins, a => `${a.team} → ${a.user} (${a.role})`)
  section(lines, 'Memberships', report.memberships, m => `${m.user} ${m.action} as owner of ${m.team}`, true)
  section(lines, 'Rows handed over', report.handedOver, h => `${h.table}: ${h.rows} row(s) → ${h.to}`)
  section(lines, 'Final row count per table', Object.entries(report.finalCounts), ([t, n]) => `${t}: ${n}`)
  return lines
}
