// db-clone launch rules (#5381) — fixture built from kdm's real migrations.
// Run: node --test scripts/db-clone.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  NEVER_COPY, openSourceDb, isTestAccount, applyLaunchRules, scanLaunchInvariants,
  tableOrder, cleanedDumpSql, cleanedDumpStatements, compareCounts
} from './lib/db-launch.mjs'
import { run } from './db-clone.mjs'

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const migDir = join(root, 'apps/kdm/server/db/migrations/sqlite')
const migrations = readdirSync(migDir).filter(f => /^000\d.*\.sql$/.test(f)).sort()

// ---------------------------------------------------------------------------
// fixture
// ---------------------------------------------------------------------------

let seq = 0
/** Insert a row, filling every NOT NULL column without a default. */
function ins(db, table, row) {
  const cols = db.prepare(`PRAGMA table_info("${table}")`).all()
  const full = { ...row }
  for (const c of cols) {
    if (c.name in full || !c.notnull || c.dflt_value != null) continue
    full[c.name] = /INT/i.test(c.type) ? 0 : `${c.name}-${++seq}`
  }
  const names = Object.keys(full)
  db.prepare(`INSERT INTO "${table}" (${names.map(n => `"${n}"`).join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).run(...names.map(n => full[n]))
}

/** kdm's schema + a generated person field (`tasks.assignee`); `seedFn` runs before the triggers exist. */
function buildFixture(seedFn) {
  const db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: false })
  for (const f of migrations) {
    for (const s of readFileSync(join(migDir, f), 'utf8').split('--> statement-breakpoint')) if (s.trim()) db.exec(s)
  }
  db.exec('CREATE TABLE `tasks` (`id` text PRIMARY KEY NOT NULL, `teamId` text NOT NULL, `assignee` text)')
  const triggers = db.prepare('SELECT name, sql FROM sqlite_master WHERE type=\'trigger\'').all()
  for (const t of triggers) db.exec(`DROP TRIGGER "${t.name}"`)
  seedFn(db)
  for (const t of triggers) db.exec(t.sql)
  return db
}

const lit = v => (v === null ? 'NULL' : typeof v === 'number' || typeof v === 'bigint' ? String(v) : `'${String(v).replace(/'/g, '\'\'')}'`)
/** A source dump in table-CREATION order (account rows before user rows), deferral on top — like an export. */
function creationOrderDump(db) {
  const master = db.prepare('SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY rowid').all()
  const out = ['PRAGMA defer_foreign_keys = TRUE;']
  const tables = master.filter(m => m.type === 'table')
  for (const t of tables) out.push(`${t.sql};`)
  for (const t of tables) {
    for (const r of db.prepare(`SELECT * FROM "${t.name}"`).all()) {
      const c = Object.keys(r)
      out.push(`INSERT INTO "${t.name}" (${c.map(x => `"${x}"`).join(',')}) VALUES (${c.map(x => lit(r[x])).join(',')});`)
    }
  }
  for (const m of master) if (m.type !== 'table') out.push(`${m.sql};`)
  return out.join('\n') + '\n'
}

const load = seedFn => openSourceDb(creationOrderDump(buildFixture(seedFn)))
const snapshot = db => creationOrderDump(db)
const get = (db, sql, ...p) => db.prepare(sql).get(...p)
const all = (db, sql, ...p) => db.prepare(sql).all(...p)

function user(db, id, email, extra = {}) {
  ins(db, 'user', { id, email, name: email, ...extra })
  ins(db, 'account', { id: `acc-${id}`, userId: id, accountId: id, providerId: 'credential' })
}
const team = (db, id, slug, extra = {}) => ins(db, 'organization', { id, name: slug, slug, ...extra })
const member = (db, userId, orgId, role, createdAt = 1) => ins(db, 'member', { id: `m-${userId}-${orgId}`, userId, organizationId: orgId, role, createdAt })
const page = (db, id, teamId, by, extra = {}) => ins(db, 'pages_pages', { id, teamId, owner: by, createdBy: by, updatedBy: by, slug: id, title: id, ...extra })

const REV = 'u-rev'
const CLEAN = 'u-clean'
const PROBE = 'email-probe:delivered+kdm@resend.dev'
function seedUsers(db) {
  user(db, 'u-real', 'kasper@real.test', { superAdmin: 1 })
  user(db, 'u-bob', 'bob@real.test')
  user(db, REV, 'review+kdm-main@example.com')
  user(db, CLEAN, 'clean-room-1@example.com')
  user(db, PROBE, 'delivered+kdm@resend.dev')
}

/** The mixed fixture: team A (kdm) and B, a review- team, a personal test team, one row in every never-copied table. */
function seedMixed(db) {
  seedUsers(db)
  team(db, 'tA', 'kdm', { ownerId: REV })
  team(db, 'tB', 'other', { ownerId: 'u-bob' })
  team(db, 'tR', 'review-abcd', { ownerId: REV })
  team(db, 'tP', 'personal-clean', { personal: 1, ownerId: CLEAN })
  member(db, REV, 'tA', 'owner', 1)
  member(db, 'u-real', 'tA', 'admin', 2)
  member(db, 'u-bob', 'tB', 'owner', 1)
  member(db, CLEAN, 'tB', 'member', 2)
  member(db, REV, 'tR', 'owner')
  member(db, CLEAN, 'tP', 'owner')
  ins(db, 'user_profile', { id: 'up-rev', userId: REV })
  ins(db, 'twoFactor', { id: '2f-clean', userId: CLEAN, secret: 's' })
  ins(db, 'subscription', { id: 'sub-rev', referenceId: REV, plan: 'p' })
  ins(db, 'subscription', { id: 'sub-real', referenceId: 'u-real', plan: 'p' })
  page(db, 'p-a-rev', 'tA', REV)
  page(db, 'p-a-seed', 'tA', 'seed')
  page(db, 'p-a-title', 'tA', 'u-real', { title: 'seed' })
  page(db, 'p-a-real', 'tA', 'u-real')
  page(db, 'p-b-clean', 'tB', CLEAN)
  page(db, 'p-r', 'tR', REV)
  page(db, 'p-p', 'tP', CLEAN)
  ins(db, 'crouton_redirects', { id: 'r-a', teamId: 'tA', owner: REV, createdBy: REV, updatedBy: REV })
  ins(db, 'crouton_assets', { id: 'as-a', teamId: 'tA', owner: REV, userId: REV, createdBy: REV, updatedBy: REV })
  ins(db, 'translations_ui', { id: 'tr-a', team_id: 'tA', user_id: REV })
  ins(db, 'pages_versions', { id: 'v-a', teamId: 'tA', pageId: 'p-a-rev', createdBy: REV })
  ins(db, 'tasks', { id: 'task-a', teamId: 'tA', assignee: REV })
  ins(db, 'tasks', { id: 'task-b', teamId: 'tB', assignee: CLEAN })
  ins(db, 'team_settings', { id: 'ts-a', team_id: 'tA' })
  ins(db, 'team_settings', { id: 'ts-r', team_id: 'tR' })
  ins(db, 'organizationRole', { id: 'or-r', organizationId: 'tR' })
  for (const t of NEVER_COPY) ins(db, t, { id: `nc-${t}` })
}

// ---------------------------------------------------------------------------
// T1 — never-copied tables
// ---------------------------------------------------------------------------

// covers: T1
test('T1 every never-copied table is emptied; a listed table missing from the source is skipped', () => {
  const db = load(seedMixed)
  for (const t of NEVER_COPY) assert.equal(get(db, `SELECT COUNT(*) AS n FROM "${t}"`).n, 1, `${t} seeded`)
  db.exec('DROP TABLE "passkey"')
  const res = applyLaunchRules(db)
  assert.equal(res.ok, true, res.error)
  for (const t of NEVER_COPY.filter(t => t !== 'passkey')) {
    assert.equal(get(db, `SELECT COUNT(*) AS n FROM "${t}"`).n, 0, t)
    assert.equal(res.report.emptied.find(e => e.table === t).rows, 1)
  }
  assert.equal(res.report.emptied.some(e => e.table === 'passkey'), false)
  assert.equal(NEVER_COPY.length, 17)
})

// ---------------------------------------------------------------------------
// T2 — test accounts
// ---------------------------------------------------------------------------

// covers: T2
test('T2 test accounts are dropped with their rows and listed; real users kept with superAdmin', () => {
  assert.equal(isTestAccount({ id: PROBE, email: 'delivered+kdm@resend.dev' }), true)
  assert.equal(isTestAccount({ id: 'x', email: 'Review+KDM@Example.com' }), true)
  assert.equal(isTestAccount({ id: 'x', email: 'kasper@real.test' }), false)
  const db = load(seedMixed)
  const res = applyLaunchRules(db)
  assert.equal(res.ok, true, res.error)
  for (const id of [REV, CLEAN, PROBE]) {
    assert.equal(get(db, 'SELECT COUNT(*) AS n FROM "user" WHERE id = ?', id).n, 0)
    assert.equal(get(db, 'SELECT COUNT(*) AS n FROM "account" WHERE userId = ?', id).n, 0)
    assert.equal(get(db, 'SELECT COUNT(*) AS n FROM "member" WHERE userId = ?', id).n, 0)
  }
  assert.equal(get(db, 'SELECT COUNT(*) AS n FROM "user_profile"').n, 0)
  assert.equal(get(db, 'SELECT COUNT(*) AS n FROM "twoFactor"').n, 0)
  assert.deepEqual(res.report.skipped.map(s => s.email).sort(), ['clean-room-1@example.com', 'delivered+kdm@resend.dev', 'review+kdm-main@example.com'])
  assert.equal(get(db, 'SELECT COUNT(*) AS n FROM "account" WHERE userId = ?', 'u-real').n, 1)
  assert.equal(get(db, 'SELECT role FROM "member" WHERE userId = ?', 'u-real').role, 'admin')
  assert.deepEqual(res.report.kept.find(k => k.email === 'kasper@real.test'), { email: 'kasper@real.test', superAdmin: true })
  assert.deepEqual(res.report.kept.find(k => k.email === 'bob@real.test'), { email: 'bob@real.test', superAdmin: false })
})

// ---------------------------------------------------------------------------
// T3 — hand-over
// ---------------------------------------------------------------------------

// covers: T3
test('T3 everything a test account or the seed made goes to the team\'s kept admin; real content unchanged', () => {
  const db = load(seedMixed)
  const res = applyLaunchRules(db)
  assert.equal(res.ok, true, res.error)
  const pg = id => get(db, 'SELECT owner, createdBy, updatedBy, title FROM "pages_pages" WHERE id = ?', id)
  assert.deepEqual({ ...pg('p-a-rev') }, { owner: 'u-real', createdBy: 'u-real', updatedBy: 'u-real', title: 'p-a-rev' })
  assert.deepEqual({ ...pg('p-a-seed') }, { owner: 'u-real', createdBy: 'u-real', updatedBy: 'u-real', title: 'p-a-seed' })
  assert.equal(pg('p-a-title').title, 'seed')
  assert.deepEqual({ ...pg('p-a-real') }, { owner: 'u-real', createdBy: 'u-real', updatedBy: 'u-real', title: 'p-a-real' })
  assert.equal(get(db, 'SELECT userId FROM "crouton_assets" WHERE id = ?', 'as-a').userId, 'u-real')
  assert.equal(get(db, 'SELECT user_id FROM "translations_ui" WHERE id = ?', 'tr-a').user_id, 'u-real')
  assert.equal(get(db, 'SELECT createdBy FROM "pages_versions" WHERE id = ?', 'v-a').createdBy, 'u-real')
  assert.equal(get(db, 'SELECT ownerId FROM "organization" WHERE id = ?', 'tA').ownerId, 'u-real')
  assert.equal(get(db, 'SELECT assignee FROM "tasks" WHERE id = ?', 'task-a').assignee, 'u-real')
  assert.equal(get(db, 'SELECT owner FROM "crouton_redirects" WHERE id = ?', 'r-a').owner, 'u-real')
  assert.deepEqual(all(db, 'SELECT id FROM "subscription"').map(r => r.id), ['sub-real'])
  assert.ok(res.report.handedOver.some(h => h.table === 'pages_pages' && h.to === 'kasper@real.test' && h.rows === 2))
})

// ---------------------------------------------------------------------------
// T4 — team scoping
// ---------------------------------------------------------------------------

// covers: T4
test('T4 each team hands to its own admin; test teams are left out; a team without an admin stops by name', () => {
  const db = load(seedMixed)
  const res = applyLaunchRules(db)
  assert.equal(res.ok, true, res.error)
  assert.equal(get(db, 'SELECT owner FROM "pages_pages" WHERE id = ?', 'p-b-clean').owner, 'u-bob')
  assert.equal(get(db, 'SELECT assignee FROM "tasks" WHERE id = ?', 'task-b').assignee, 'u-bob')
  assert.equal(get(db, 'SELECT owner FROM "pages_pages" WHERE id = ?', 'p-a-rev').owner, 'u-real')
  // mixed real/test team B is copied
  assert.equal(get(db, 'SELECT COUNT(*) AS n FROM "organization" WHERE id = ?', 'tB').n, 1)
  // test teams gone with all their rows
  for (const id of ['tR', 'tP']) assert.equal(get(db, 'SELECT COUNT(*) AS n FROM "organization" WHERE id = ?', id).n, 0)
  assert.equal(get(db, 'SELECT COUNT(*) AS n FROM "pages_pages" WHERE teamId IN (\'tR\',\'tP\')').n, 0)
  assert.equal(get(db, 'SELECT COUNT(*) AS n FROM "team_settings" WHERE team_id = \'tR\'').n, 0)
  assert.equal(get(db, 'SELECT COUNT(*) AS n FROM "organizationRole"').n, 0)
  assert.deepEqual(res.report.skippedTeams.map(t => [t.slug, t.reason]).sort(), [['personal-clean', 'personal team of a test account'], ['review-abcd', 'review- slug']])

  // A without a kept admin while B has one → stops naming A, never borrows B's admin
  const db2 = load((d) => {
    seedMixed(d)
    d.exec('UPDATE member SET role = \'member\' WHERE userId = \'u-real\'')
  })
  const before = snapshot(db2)
  const res2 = applyLaunchRules(db2)
  assert.equal(res2.ok, false)
  assert.match(res2.error, /team kdm \(tA\) has no kept owner or admin/)
  assert.doesNotMatch(res2.error, /other/)
  assert.equal(snapshot(db2), before)
})

// ---------------------------------------------------------------------------
// T5 — no kept admin / --owner
// ---------------------------------------------------------------------------

/** kdm-shaped: the site team's only member is the review login, which owns the pages and redirect. */
function seedSiteOnlyReview(db, pagesBy = REV) {
  seedUsers(db)
  team(db, 'tS', 'kdm', { ownerId: REV })
  member(db, REV, 'tS', 'owner')
  team(db, 'tB', 'other', { ownerId: 'u-bob' })
  member(db, 'u-bob', 'tB', 'owner')
  for (let i = 1; i <= 6; i++) page(db, `p${i}`, 'tS', pagesBy)
  ins(db, 'crouton_redirects', { id: 'r1', teamId: 'tS', owner: pagesBy, createdBy: pagesBy, updatedBy: pagesBy })
}

// covers: T5
test('T5 a site team whose only member is a review login stops; --owner takes it over as owner', () => {
  const db = load(d => seedSiteOnlyReview(d))
  const before = snapshot(db)
  const res = applyLaunchRules(db)
  assert.equal(res.ok, false)
  assert.match(res.error, /team kdm \(tS\) has no kept owner or admin/)
  assert.equal(snapshot(db), before)

  const ok = load(d => seedSiteOnlyReview(d))
  const res2 = applyLaunchRules(ok, { owner: 'KASPER@real.test' })
  assert.equal(res2.ok, true, res2.error)
  assert.equal(get(ok, 'SELECT COUNT(*) AS n FROM organization WHERE id = \'tS\'').n, 1)
  assert.equal(get(ok, 'SELECT COUNT(*) AS n FROM pages_pages WHERE teamId = \'tS\' AND owner = \'u-real\' AND createdBy = \'u-real\' AND updatedBy = \'u-real\'').n, 6)
  assert.equal(get(ok, 'SELECT owner FROM crouton_redirects WHERE id = \'r1\'').owner, 'u-real')
  assert.equal(get(ok, 'SELECT role FROM member WHERE userId = \'u-real\' AND organizationId = \'tS\'').role, 'owner')
  assert.equal(get(ok, 'SELECT ownerId FROM organization WHERE id = \'tS\'').ownerId, 'u-real')
  assert.deepEqual(res2.report.memberships, [{ team: 'kdm (tS)', user: 'kasper@real.test', action: 'added' }])
})

// covers: T5
test('T5 a plain real member named as --owner is raised; an owner from another team gets an owner row', () => {
  const seed = (d) => {
    seedUsers(d)
    team(d, 'tS', 'kdm', { ownerId: REV })
    member(d, REV, 'tS', 'owner')
    member(d, 'u-real', 'tS', 'member')
    team(d, 'tB', 'other', { ownerId: 'u-bob' })
    member(d, 'u-bob', 'tB', 'owner')
    page(d, 'p1', 'tS', REV)
  }
  const db = load(seed)
  const before = snapshot(db)
  assert.match(applyLaunchRules(db).error, /team kdm \(tS\)/)
  assert.equal(snapshot(db), before)

  const raised = load(seed)
  const r = applyLaunchRules(raised, { owner: 'kasper@real.test' })
  assert.equal(r.ok, true, r.error)
  assert.equal(get(raised, 'SELECT role FROM member WHERE userId = \'u-real\' AND organizationId = \'tS\'').role, 'owner')
  assert.equal(get(raised, 'SELECT COUNT(*) AS n FROM member WHERE organizationId = \'tS\'').n, 1)
  assert.equal(get(raised, 'SELECT ownerId FROM organization WHERE id = \'tS\'').ownerId, 'u-real')
  assert.equal(get(raised, 'SELECT owner FROM pages_pages WHERE id = \'p1\'').owner, 'u-real')
  assert.equal(r.report.memberships[0].action, 'raised')

  const other = load(seed)
  const o = applyLaunchRules(other, { owner: 'bob@real.test' })
  assert.equal(o.ok, true, o.error)
  assert.equal(get(other, 'SELECT role FROM member WHERE userId = \'u-bob\' AND organizationId = \'tS\'').role, 'owner')
  assert.equal(get(other, 'SELECT owner FROM pages_pages WHERE id = \'p1\'').owner, 'u-bob')
  assert.equal(get(other, 'SELECT ownerId FROM organization WHERE id = \'tS\'').ownerId, 'u-bob')
})

// covers: T5
test('T5 pages already owned by a kept admin need no --owner and stay unchanged', () => {
  const db = load((d) => {
    seedSiteOnlyReview(d, 'u-real')
    member(d, 'u-real', 'tS', 'admin')
  })
  const res = applyLaunchRules(db)
  assert.equal(res.ok, true, res.error)
  assert.equal(get(db, 'SELECT COUNT(*) AS n FROM pages_pages WHERE owner = \'u-real\'').n, 6)
  assert.equal(res.report.handedOver.some(h => h.table === 'pages_pages'), false)
})

// covers: T5
test('T5 --owner that is unknown or a test account stops before writing', () => {
  for (const owner of ['nobody@real.test', 'review+kdm-main@example.com', 'delivered+kdm@resend.dev']) {
    const db = load(d => seedSiteOnlyReview(d))
    const before = snapshot(db)
    const res = applyLaunchRules(db, { owner })
    assert.equal(res.ok, false)
    assert.match(res.error, new RegExp(`${owner.replace(/[+.]/g, '\\$&')} is not a kept user in the source`))
    assert.equal(snapshot(db), before, owner)
  }
})

// covers: T5
test('T5 a translations_ui row with no team stops without --owner and goes to --owner with it', () => {
  const seed = (d) => {
    seedUsers(d)
    team(d, 'tB', 'other', { ownerId: 'u-bob' })
    member(d, 'u-bob', 'tB', 'owner')
    ins(d, 'translations_ui', { id: 'tr-null', team_id: null, user_id: REV })
  }
  const db = load(seed)
  const before = snapshot(db)
  const res = applyLaunchRules(db)
  assert.equal(res.ok, false)
  assert.match(res.error, /1 row\(s\) in translations_ui have no team/)
  assert.equal(snapshot(db), before)
  const ok = load(seed)
  assert.equal(applyLaunchRules(ok, { owner: 'kasper@real.test' }).ok, true)
  assert.equal(get(ok, 'SELECT user_id FROM translations_ui WHERE id = \'tr-null\'').user_id, 'u-real')
})

// ---------------------------------------------------------------------------
// T6 — whole-database check
// ---------------------------------------------------------------------------

// covers: T6
test('T6 the whole-database scan is clean after the rules and catches a planted id and a dangling row', () => {
  const db = load(seedMixed)
  const res = applyLaunchRules(db)
  assert.equal(res.ok, true, res.error)
  assert.deepEqual(scanLaunchInvariants(db, res.droppedIds), [])

  db.exec(`UPDATE pages_pages SET updatedBy = '${REV}' WHERE id = 'p-a-real'`)
  const planted = scanLaunchInvariants(db, res.droppedIds)
  assert.ok(planted.some(v => v.includes('pages_pages.updatedBy') && v.includes(REV)), planted.join('\n'))

  const db2 = load(seedMixed)
  const res2 = applyLaunchRules(db2)
  ins(db2, 'account', { id: 'acc-ghost', userId: 'ghost-user', accountId: 'g', providerId: 'credential' })
  const dangling = scanLaunchInvariants(db2, res2.droppedIds)
  assert.ok(dangling.some(v => v.startsWith('account row') && v.includes('user')), dangling.join('\n'))
})

// ---------------------------------------------------------------------------
// T7 — a partial import can't leak
// ---------------------------------------------------------------------------

function applyOneByOne(stmts) {
  const target = new DatabaseSync(':memory:') // foreign keys ON (node:sqlite default)
  for (let i = 0; i < stmts.length; i++) {
    try {
      target.exec(stmts[i])
    } catch (err) {
      return { target, failedAt: i, err }
    }
  }
  return { target, failedAt: -1 }
}

// covers: T7
test('T7 an import that stops partway leaves no test account, session, code or key; the full one loads parents-first', () => {
  const db = load(seedMixed)
  const res = applyLaunchRules(db)
  assert.equal(res.ok, true, res.error)
  const stmts = cleanedDumpStatements(db)
  assert.equal(cleanedDumpSql(db), stmts.join('\n') + '\n')

  // The plan's `SELECT RAISE(ABORT,'boom')` can't run outside a trigger in SQLite, so the planted failure is a missing table.
  const lastPage = stmts.findLastIndex(s => s.startsWith('INSERT INTO "pages_pages"'))
  assert.ok(lastPage > 0)
  const broken = [...stmts.slice(0, lastPage + 1), 'INSERT INTO "boom_missing_table" VALUES (1);', ...stmts.slice(lastPage + 1)]
  const { target, failedAt, err } = applyOneByOne(broken)
  assert.equal(failedAt, lastPage + 1, err?.message)
  assert.match(err.message, /boom/)
  const n = sql => target.prepare(sql).get().n
  assert.equal(n('SELECT COUNT(*) AS n FROM "user"'), res.report.kept.length)
  assert.ok(res.report.kept.length > 0)
  assert.ok(n('SELECT COUNT(*) AS n FROM "member"') > 0)
  assert.ok(n('SELECT COUNT(*) AS n FROM "pages_pages"') > 0)
  assert.equal(n('SELECT COUNT(*) AS n FROM "user" WHERE lower(email) LIKE \'%@example.com\' OR lower(email) LIKE \'%@resend.dev\''), 0)
  for (const t of ['session', 'verification', 'jwks']) assert.equal(n(`SELECT COUNT(*) AS n FROM "${t}"`), 0, t)

  const full = applyOneByOne(stmts)
  assert.equal(full.failedAt, -1, full.err?.message)
  for (const [t, planned] of Object.entries(res.report.finalCounts)) {
    assert.equal(full.target.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).get().n, planned, t)
  }
  const firstTrigger = stmts.findIndex(s => s.startsWith('CREATE TRIGGER'))
  const lastInsert = stmts.findLastIndex(s => s.startsWith('INSERT INTO'))
  assert.ok(firstTrigger > lastInsert)
  assert.equal(full.target.prepare('SELECT COUNT(*) AS n FROM sqlite_master WHERE type = \'trigger\'').get().n, 3)
})

// ---------------------------------------------------------------------------
// T8 — CLI
// ---------------------------------------------------------------------------

function stubDeps(fixtureDump) {
  const calls = []
  const logs = []
  return {
    calls,
    logs,
    deps: {
      wrangler: (args) => {
        calls.push(args)
        if (args[1] === 'export') {
          const out = args[args.indexOf('--output') + 1]
          if (args[2] !== 'kdm-db') writeFileSync(out, fixtureDump)
          else writeFileSync(out, '')
        }
        return ''
      },
      queryJson: (db, sql) => {
        calls.push(['query', db, sql])
        return [{ name: 'user' }]
      },
      confirmTyped: async () => true,
      isTTY: () => false,
      log: (...a) => logs.push(a.join(' ')),
      error: (...a) => logs.push(a.join(' ')),
      now: () => new Date('2026-12-17T00:00:00Z')
    }
  }
}

// covers: T8
test('T8 --launch-report on a prod target prints the report and writes nothing', async () => {
  const dump = creationOrderDump(buildFixture(seedMixed))
  const s = stubDeps(dump)
  const code = await run(['--app', 'kdm', '--from', 'staging', '--to', 'prod', '--launch-report'], s.deps)
  assert.equal(code, 0, s.logs.join('\n'))
  const out = s.logs.join('\n')
  assert.match(out, /Launch report/)
  assert.match(out, /review\+kdm-main@example\.com — test account/)
  assert.match(out, /launch report: nothing was written/)
  assert.equal(s.calls.some(c => c[1] === 'execute' && c.includes('--file')), false)
  assert.equal(s.calls.some(c => c.includes('kdm-db')), false)
  assert.ok(s.calls.some(c => c[1] === 'export' && c[2] === 'kdm-staging-db'))

  // a stop exits 1 and still writes nothing
  const s2 = stubDeps(creationOrderDump(buildFixture(d => seedSiteOnlyReview(d))))
  assert.equal(await run(['--app=kdm', '--from=staging', '--to=prod', '--launch-report'], s2.deps), 1)
  assert.match(s2.logs.join('\n'), /has no kept owner or admin/)
  assert.equal(s2.calls.some(c => c.includes('kdm-db')), false)
  const s3 = stubDeps(creationOrderDump(buildFixture(d => seedSiteOnlyReview(d))))
  assert.equal(await run(['--app=kdm', '--from=staging', '--to=prod', '--launch-report', '--owner=kasper@real.test'], s3.deps), 0)
})

// covers: T8
test('T8 --launch-report with a staging target says the rules do not apply and calls no wrangler', async () => {
  const s = stubDeps('')
  assert.equal(await run(['--app', 'kdm', '--from', 'prod', '--to', 'staging', '--launch-report'], s.deps), 0)
  assert.match(s.logs.join('\n'), /launch rules apply only to a prod target — nothing to report/)
  assert.equal(s.calls.length, 0)
})

// covers: T8
test('T8 --dry-run with a prod target makes no wrangler call and prints the launch steps', async () => {
  const s = stubDeps('')
  assert.equal(await run(['--app', 'kdm', '--from', 'staging', '--to', 'prod', '--dry-run'], s.deps), 0)
  assert.equal(s.calls.length, 0)
  assert.match(s.logs.join('\n'), /launch rules: empty 17 staging-only tables · drop test accounts · hand over their rows · import cleaned rows only · compare row counts/)
})

// covers: T8
test('T8 a staging target still drops and imports the raw dump', async () => {
  const s = stubDeps('')
  assert.equal(await run(['--app', 'kdm', '--from', 'prod', '--to', 'staging'], s.deps), 0)
  const writes = s.calls.filter(c => c[1] === 'execute' && c.includes('--file'))
  assert.equal(writes.length, 2)
  const exportOut = s.calls.find(c => c[1] === 'export')
  assert.equal(exportOut[2], 'kdm-db')
  const dumpPath = exportOut[exportOut.indexOf('--output') + 1]
  assert.match(writes[0].at(-1), /db-clone-drop-/)
  assert.equal(writes[1].at(-1), dumpPath)
  assert.equal(writes[1][2], 'kdm-staging-db')
})

/**
 * A stub wrangler whose prod target is a real in-memory SQLite db (foreign keys ON, like D1):
 * every `execute --file` runs that file against it, and `queryJson` queries it. `afterImport`
 * can tamper with the target right after the import (a failed statement, a trigger).
 * Like D1, a compound SELECT with more than 4 `UNION ALL` is refused (#5406); `failCountFor`
 * makes the per-table COUNT of that one table throw.
 */
function prodCopyDeps(fixtureDump, { afterImport, failCountFor } = {}) {
  const target = new DatabaseSync(':memory:')
  target.exec('CREATE TABLE "old_prod_table" ("id" text PRIMARY KEY); INSERT INTO "old_prod_table" VALUES (\'x\');')
  const imports = []
  const s = stubDeps(fixtureDump)
  s.deps.wrangler = (args) => {
    s.calls.push(args)
    if (args[1] === 'export' && args[2] === 'kdm-staging-db') writeFileSync(args[args.indexOf('--output') + 1], fixtureDump)
    if (args[1] === 'execute' && args[2] === 'kdm-db') {
      const file = args[args.indexOf('--file') + 1]
      const sql = readFileSync(file, 'utf8')
      if (!/db-clone-drop-/.test(file)) imports.push({ file, sql })
      target.exec(sql)
      if (!/db-clone-drop-/.test(file) && afterImport) afterImport(target)
    }
    return ''
  }
  s.deps.queryJson = (db, sql) => {
    s.calls.push(['query', db, sql])
    assert.equal(db, 'kdm-db')
    if ((sql.match(/UNION ALL/gi) || []).length > 4) throw new Error('too many terms in compound SELECT: SQLITE_ERROR [code: 7500]')
    if (failCountFor && sql === `SELECT COUNT(*) AS n FROM "${failCountFor}"`) throw new Error(`no such table: ${failCountFor}`)
    return target.prepare(sql).all()
  }
  return { ...s, target, imports }
}

const PROD_COPY = ['--app', 'kdm', '--from', 'staging', '--to', 'prod', '--confirm', 'kdm-db']
const prodWrites = calls => calls.filter(c => c[1] === 'execute' && c[2] === 'kdm-db')

// covers: T8, T7
test('T8 a real prod copy imports the CLEANED dump — no test account, session, code or key reaches the target', async () => {
  const dump = creationOrderDump(buildFixture(seedMixed))
  assert.match(dump, /@example\.com/)
  const s = prodCopyDeps(dump)
  const code = await run(PROD_COPY, s.deps)
  assert.equal(code, 0, s.logs.join('\n'))

  // exactly one import, and it is not the raw export
  assert.equal(s.imports.length, 1)
  const exportCall = s.calls.find(c => c[1] === 'export' && c[2] === 'kdm-staging-db')
  assert.notEqual(s.imports[0].file, exportCall[exportCall.indexOf('--output') + 1])
  assert.match(s.imports[0].file, /db-clone-cleaned-/)
  const imported = s.imports[0].sql
  assert.doesNotMatch(imported, /@example\.com|@resend\.dev/)
  for (const t of ['session', 'verification', 'jwks', ...NEVER_COPY]) {
    assert.doesNotMatch(imported, new RegExp(`INSERT INTO "${t}"`), t)
  }

  // backup taken before the drop; drop before the import
  const order = s.calls.filter(c => c[2] === 'kdm-db' || c[1] === 'kdm-db').map(c => (c[1] === 'export' ? 'backup' : c[0] === 'query' ? 'query' : /db-clone-drop-/.test(c.at(-1)) ? 'drop' : 'import'))
  assert.ok(order.indexOf('backup') < order.indexOf('drop'), order.join(','))
  assert.ok(order.indexOf('drop') < order.indexOf('import'), order.join(','))

  // the target really holds the cleaned rows
  const n = sql => s.target.prepare(sql).get().n
  assert.equal(n('SELECT COUNT(*) AS n FROM sqlite_master WHERE name = \'old_prod_table\''), 0)
  assert.equal(n('SELECT COUNT(*) AS n FROM "user" WHERE lower(email) LIKE \'%@example.com\' OR lower(email) LIKE \'%@resend.dev\''), 0)
  assert.ok(n('SELECT COUNT(*) AS n FROM "user"') > 0)
  for (const t of NEVER_COPY) assert.equal(n(`SELECT COUNT(*) AS n FROM "${t}"`), 0, t)
  assert.equal(n(`SELECT COUNT(*) AS n FROM "pages_pages" WHERE createdBy = '${REV}' OR updatedBy = '${REV}' OR owner = '${REV}'`), 0)
  assert.match(s.logs.join('\n'), /row counts match/)
})

// covers: T8, T6
test('T8 a real prod copy stops before any write when the whole-database scan finds a problem', async () => {
  // a dangling account row (its user is not in the source) passes the rules but fails the scan
  const dump = creationOrderDump(buildFixture((db) => {
    seedMixed(db)
    ins(db, 'account', { id: 'acc-ghost', userId: 'ghost-user', accountId: 'g', providerId: 'credential' })
  }))
  const s = prodCopyDeps(dump)
  assert.equal(await run(PROD_COPY, s.deps), 1)
  const out = s.logs.join('\n')
  assert.match(out, /whole-database check failed — nothing written/)
  assert.match(out, /account row .*user/)
  assert.equal(prodWrites(s.calls).length, 0)
  assert.equal(s.calls.some(c => c[1] === 'export' && c[2] === 'kdm-db'), false)
  assert.equal(s.target.prepare('SELECT COUNT(*) AS n FROM "old_prod_table"').get().n, 1)
})

// covers: T8, T9
test('T8 a real prod copy whose row counts differ after the import returns 1 and names the table', async () => {
  const dump = creationOrderDump(buildFixture(seedMixed))
  const s = prodCopyDeps(dump, { afterImport: t => t.exec('DELETE FROM "pages_pages" WHERE id = \'p-a-real\'') })
  assert.equal(await run(PROD_COPY, s.deps), 1)
  const out = s.logs.join('\n')
  assert.match(out, /Row counts after the import differ from the plan/)
  assert.match(out, /pages_pages: planned \d+, got \d+/)
  assert.doesNotMatch(out, /user: planned/)
  assert.doesNotMatch(out, /✅ Done/)
})

const countQueries = calls => calls.filter(c => c[0] === 'query' && /^SELECT COUNT\(\*\) AS n FROM "/.test(c[2]))

// covers: T12
test('T12 a launch copy of kdm\'s full schema under a D1-like UNION ALL cap counts each table on its own and matches', async () => {
  const dump = creationOrderDump(buildFixture(seedMixed))
  const s = prodCopyDeps(dump)
  const code = await run(PROD_COPY, s.deps)
  assert.equal(code, 0, s.logs.join('\n'))
  assert.match(s.logs.join('\n'), /row counts match/)
  const m = s.logs.join('\n').match(/\((\d+) table\(s\), row counts match\)/)
  const planned = Number(m[1])
  assert.ok(planned > 4, `fixture plans ${planned} tables — must exceed the cap to prove anything`)
  const counts = countQueries(s.calls)
  assert.equal(counts.length, planned)
  assert.equal(new Set(counts.map(c => c[2])).size, planned)
  for (const c of s.calls.filter(c => c[0] === 'query')) assert.doesNotMatch(c[2], /UNION/i)
})

// covers: T13
test('T13 under the cap, one table that differs after the import exits 1 and names it', async () => {
  const dump = creationOrderDump(buildFixture(seedMixed))
  const s = prodCopyDeps(dump, { afterImport: t => t.exec('DELETE FROM "pages_pages" WHERE id = \'p-a-real\'') })
  assert.equal(await run(PROD_COPY, s.deps), 1)
  const out = s.logs.join('\n')
  const m = out.match(/pages_pages: planned (\d+), got (\d+)/)
  assert.ok(m, out)
  assert.equal(Number(m[2]), Number(m[1]) - 1)
  assert.doesNotMatch(out, /✅ Done/)
  assert.doesNotMatch(out, /too many terms/)
})

// covers: T14
test('T14 a COUNT that fails for one table exits 1 naming the table and its error, never as a count of 0', async () => {
  const dump = creationOrderDump(buildFixture(seedMixed))
  const s = prodCopyDeps(dump, { failCountFor: 'pages_versions' })
  assert.equal(await run(PROD_COPY, s.deps), 1)
  const out = s.logs.join('\n')
  assert.match(out, /Could not count 1 table\(s\) after the import/)
  assert.match(out, /pages_versions: no such table: pages_versions/)
  assert.doesNotMatch(out, /pages_versions: planned/)
  assert.doesNotMatch(out, /row counts match/)
  assert.doesNotMatch(out, /✅ Done/)
})

// ---------------------------------------------------------------------------
// T9 — row-count comparison
// ---------------------------------------------------------------------------

// covers: T9
test('T9 compareCounts names exactly the table that differs', () => {
  assert.deepEqual(compareCounts({ user: 2, pages_pages: 6 }, { user: 2, pages_pages: 5 }), [{ table: 'pages_pages', planned: 6, actual: 5 }])
  assert.deepEqual(compareCounts({ user: 2, member: 1 }, { user: 2, member: 1 }), [])
})

// ---------------------------------------------------------------------------
// T11 — loading the source dump; parents-first order
// ---------------------------------------------------------------------------

// covers: T11
test('T11 a creation-order dump loads through openSourceDb but not with foreign keys on; tableOrder is parents-first', () => {
  const dump = creationOrderDump(buildFixture(seedMixed))
  assert.ok(dump.indexOf('INSERT INTO "account"') < dump.indexOf('INSERT INTO "user"'))
  assert.ok(dump.startsWith('PRAGMA defer_foreign_keys = TRUE;'))
  assert.throws(() => new DatabaseSync(':memory:').exec(dump), /FOREIGN KEY constraint failed/)
  const db = openSourceDb(dump)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM "user"').get().n, 5)
  const order = tableOrder(db)
  assert.ok(order.indexOf('user') < order.indexOf('account'))
  assert.ok(order.indexOf('organization') < order.indexOf('member'))

  const cyc = new DatabaseSync(':memory:', { enableForeignKeyConstraints: false })
  cyc.exec('CREATE TABLE a (id TEXT PRIMARY KEY, b TEXT REFERENCES b(id)); CREATE TABLE b (id TEXT PRIMARY KEY, a TEXT REFERENCES a(id)); CREATE TABLE s (id TEXT PRIMARY KEY, p TEXT REFERENCES s(id));')
  assert.throws(() => tableOrder(cyc), /foreign-key cycle between a and b/)
  assert.throws(() => cleanedDumpSql(cyc), /foreign-key cycle/)
})
