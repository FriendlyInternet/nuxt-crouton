// T1–T5 (#4596) — kdm's site admin address (`kdm@maartenlauwaert.eu`, rule `<site>@maartenlauwaert.eu`)
// becomes team admin when the default-team join inserts its member row, and nothing else changes role.
// Applies kdm's committed migrations (journal order) to an in-memory SQLite with foreign keys on, then
// inserts member rows the way crouton-auth's addUserToDefaultOrg does (a plain INSERT, role 'member').
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// createRequire so vite does not try to resolve the node:sqlite builtin.
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')

const dir = resolve(__dirname, '../server/db/migrations/sqlite')
const tags: string[] = JSON.parse(readFileSync(resolve(dir, 'meta/_journal.json'), 'utf8'))
  .entries.sort((a: { idx: number }, b: { idx: number }) => a.idx - b.idx)
  .map((e: { tag: string }) => e.tag)

const SITE_ADMIN = '0002_kdm_site_admin'
const KDM = 'okdm'
const OTHER = 'oother'

function apply(db: any, tag: string) {
  const sql = readFileSync(resolve(dir, `${tag}.sql`), 'utf8')
  for (const stmt of sql.split('--> statement-breakpoint')) {
    if (stmt.trim()) db.exec(stmt)
  }
}

/** Fresh database with the given migrations applied, plus team kdm and another team. */
function freshDb(upTo = tags.length) {
  expect(tags).toContain(SITE_ADMIN)
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  for (const tag of tags.slice(0, upTo)) apply(db, tag)
  db.exec(`INSERT INTO organization (id, name, slug, createdAt) VALUES ('${KDM}', 'kdm', 'kdm', 0), ('${OTHER}', 'other', 'other', 0)`)
  return db
}

const upTo0002 = () => tags.indexOf(SITE_ADMIN)

function user(db: any, id: string, email: string) {
  db.exec(`INSERT INTO user (id, name, email, createdAt, updatedAt) VALUES ('${id}', '${id}', '${email}', 0, 0)`)
}
function join(db: any, id: string, userId: string, orgId: string, role = 'member') {
  db.exec(`INSERT INTO member (id, userId, organizationId, role, createdAt) VALUES ('${id}', '${userId}', '${orgId}', '${role}', 0)`)
}
function session(db: any, id: string, userId: string) {
  db.exec(`INSERT INTO session (id, userId, token, expiresAt, createdAt, updatedAt) VALUES ('${id}', '${userId}', 'tok-${id}', 9999999999, 0, 0)`)
}
const rows = (db: any, userId: string) =>
  db.prepare('SELECT id, organizationId, role FROM member WHERE userId = ? ORDER BY id').all(userId)
const count = (db: any, table: string, userId: string) =>
  (db.prepare(`SELECT count(*) AS n FROM ${table} WHERE userId = ?`).get(userId) as { n: number }).n

describe('kdm — site admin account (#4596)', () => {
  // covers: T1
  it('T1 a member row for KDM@maartenlauwaert.eu in team kdm becomes admin (case-insensitive)', () => {
    const db = freshDb()
    user(db, 'u1', 'KDM@maartenlauwaert.eu')
    join(db, 'm1', 'u1', KDM)
    expect(rows(db, 'u1')).toEqual([{ id: 'm1', organizationId: KDM, role: 'admin' }])
  })

  // covers: T2
  it('T2 another address in kdm, and the owner address in another team, stay member', () => {
    const db = freshDb()
    user(db, 'ux', 'someone@example.com')
    user(db, 'u1', 'kdm@maartenlauwaert.eu')
    join(db, 'mx', 'ux', KDM)
    join(db, 'mo', 'u1', OTHER)
    expect(rows(db, 'ux')).toEqual([{ id: 'mx', organizationId: KDM, role: 'member' }])
    expect(rows(db, 'u1')).toEqual([{ id: 'mo', organizationId: OTHER, role: 'member' }])
  })

  // covers: T3
  it('T3 existing owner and admin rows for the owner address are neither lowered nor deleted', () => {
    const db = freshDb(upTo0002())
    user(db, 'uo', 'kdm@maartenlauwaert.eu')
    join(db, 'mo', 'uo', KDM, 'owner')
    apply(db, SITE_ADMIN)
    expect(rows(db, 'uo')).toEqual([{ id: 'mo', organizationId: KDM, role: 'owner' }])

    const db2 = freshDb()
    user(db2, 'ua', 'kdm@maartenlauwaert.eu')
    join(db2, 'ma', 'ua', KDM, 'admin')
    join(db2, 'mo2', 'ua', KDM, 'owner')
    expect(rows(db2, 'ua')).toEqual([
      { id: 'ma', organizationId: KDM, role: 'admin' },
      { id: 'mo2', organizationId: KDM, role: 'owner' }
    ])
  })

  // covers: T4
  it('T4 the review login keeps its owner row and its session', () => {
    const db = freshDb(upTo0002())
    user(db, 'urev', 'review+kdm-main@example.com')
    join(db, 'mrev', 'urev', KDM, 'owner')
    session(db, 'srev', 'urev')
    apply(db, SITE_ADMIN)
    expect(rows(db, 'urev')).toEqual([{ id: 'mrev', organizationId: KDM, role: 'owner' }])
    expect(count(db, 'session', 'urev')).toBe(1)
  })

  // covers: T5
  it('T5 a pre-existing owner-address account loses its plain row and is signed out; its next sign-in re-joins as admin', () => {
    const db = freshDb(upTo0002())
    user(db, 'upre', 'kdm@maartenlauwaert.eu')
    user(db, 'uother', 'someone@example.com')
    join(db, 'mpre', 'upre', KDM)
    session(db, 'spre', 'upre')
    session(db, 'sother', 'uother')
    db.exec(`INSERT INTO oauthClient (id, clientId, redirectUris) VALUES ('c1', 'client1', '[]')`)
    db.exec(`INSERT INTO oauthRefreshToken (id, token, clientId, sessionId, userId, expiresAt, createdAt, scopes)
      VALUES ('rt1', 'rtok', 'client1', 'spre', 'upre', 9999999999, 0, '[]')`)
    db.exec(`INSERT INTO oauthAccessToken (id, token, clientId, sessionId, userId, refreshId, expiresAt, createdAt, scopes)
      VALUES ('at1', 'atok', 'client1', 'spre', 'upre', 'rt1', 9999999999, 0, '[]')`)
    expect(rows(db, 'upre')).toEqual([{ id: 'mpre', organizationId: KDM, role: 'member' }])

    apply(db, SITE_ADMIN)
    expect(rows(db, 'upre')).toEqual([])
    expect(count(db, 'session', 'upre')).toBe(0)
    expect(count(db, 'oauthAccessToken', 'upre')).toBe(0)
    expect(count(db, 'oauthRefreshToken', 'upre')).toBe(0)
    expect(count(db, 'session', 'uother')).toBe(1)

    // Running the one-off DELETEs again changes nothing.
    const again = readFileSync(resolve(dir, `${SITE_ADMIN}.sql`), 'utf8').split('--> statement-breakpoint')
      .map(s => s.trim()).filter(s => s.startsWith('DELETE'))
    expect(again).toHaveLength(4)
    for (const stmt of again) db.exec(stmt)
    expect(count(db, 'session', 'uother')).toBe(1)

    // The next sign-in's default-team join inserts a plain row; the trigger makes it admin.
    join(db, 'mpre2', 'upre', KDM)
    expect(rows(db, 'upre')).toEqual([{ id: 'mpre2', organizationId: KDM, role: 'admin' }])
  })
})
