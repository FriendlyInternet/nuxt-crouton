// #3141 — turning on e-mail verification would lock out every existing password user
// (the column defaults to false and sign-up never sent a verification e-mail). Each
// app/POC/fixture migration history therefore carries a data-only backfill that marks
// existing users verified. This test proves (1) every folder has exactly one, journaled
// with a chained data-only snapshot (later schema migrations may follow it), and (2) the
// real SQL, run on a real sqlite DB, verifies everyone.
//
// Run: node --test scripts/verify-existing-users-migration.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// Every app/POC/fixture with a sqlite migration history (#3141 plan, Fix 5).
const FOLDERS = [
  'apps/kassa', 'apps/velo',
  'pocs/alexdeforce', 'pocs/booking-demo', 'pocs/collection-pages', 'pocs/crate', 'pocs/crouton-builder', 'pocs/devframe-spike', 'pocs/gallery',
  'pocs/kvr', 'pocs/notes', 'pocs/pins', 'pocs/sintlukas', 'pocs/snippets', 'pocs/status',
  'fixtures/minimal', 'fixtures/with-assets', 'fixtures/with-bookings', 'fixtures/with-collab',
  'fixtures/with-devtools', 'fixtures/with-maps', 'fixtures/with-mcp-oauth', 'fixtures/with-pages', 'fixtures/with-relations', 'fixtures/with-sales'
]

// Brand-new apps whose first migration creates `user` (#4526): no user predates e-mail
// verification, so there is nothing to backfill and no backfill migration.
const FRESH = ['apps/kdm', 'fixtures/with-page-tools']

const migrationsDir = folder => path.join(ROOT, folder, 'server/db/migrations/sqlite')

function backfillFile(folder) {
  const files = fs.readdirSync(migrationsDir(folder)).filter(f => f.endsWith('_verify_existing_users.sql'))
  assert.equal(files.length, 1, `${folder}: expected exactly one *_verify_existing_users.sql, found ${files.length}`)
  return files[0]
}

test('the list covers every sqlite migration folder in the repo', () => {
  const found = []
  for (const top of ['apps', 'pocs', 'fixtures']) {
    for (const name of fs.readdirSync(path.join(ROOT, top))) {
      if (fs.existsSync(migrationsDir(`${top}/${name}`))) found.push(`${top}/${name}`)
    }
  }
  assert.deepEqual(found.sort(), [...FOLDERS, ...FRESH].sort())
})

/** Why a folder is not a fresh baseline (user created in journal idx 0, no backfill), or null. */
function freshProblem(dir, label) {
  const sqls = fs.readdirSync(dir).filter(f => f.endsWith('.sql'))
  if (sqls.some(f => f.endsWith('_verify_existing_users.sql'))) return `${label}: a fresh app needs no backfill migration`
  const journal = JSON.parse(fs.readFileSync(path.join(dir, 'meta/_journal.json'), 'utf8'))
  const first = journal.entries.find(e => e.idx === 0)
  if (!first) return `${label}: journal has no first migration`
  const sql = fs.readFileSync(path.join(dir, `${first.tag}.sql`), 'utf8')
  if (!/CREATE TABLE `user`[^;]*`emailVerified`/.test(sql)) return `${label}: the first migration must create user with emailVerified`
  return null
}

// covers: T10 (#4526)
for (const folder of FRESH) {
  test(`${folder}: a fresh baseline — user is created in the first migration, nothing to backfill`, () => {
    assert.equal(freshProblem(migrationsDir(folder), folder), null)
  })
}

// covers: T10 (#4526)
test('a fresh-app folder with a backfill, or whose user table comes later, is not a fresh baseline', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fresh-'))
  fs.mkdirSync(path.join(dir, 'meta'))
  fs.writeFileSync(path.join(dir, '0000_init.sql'), 'CREATE TABLE `team` (`id` text);')
  fs.writeFileSync(path.join(dir, '0001_users.sql'), 'CREATE TABLE `user` (`id` text, `emailVerified` integer);')
  fs.writeFileSync(path.join(dir, 'meta/_journal.json'), JSON.stringify({ entries: [{ idx: 0, tag: '0000_init' }, { idx: 1, tag: '0001_users' }] }))
  assert.match(freshProblem(dir, 'x') ?? '', /first migration must create user/)
  fs.writeFileSync(path.join(dir, '0002_verify_existing_users.sql'), 'UPDATE `user` SET `emailVerified` = 1;')
  assert.match(freshProblem(dir, 'x') ?? '', /needs no backfill/)
})

for (const folder of FOLDERS) {
  test(`${folder}: the backfill is a journal entry, with a chained snapshot`, () => {
    const file = backfillFile(folder)
    const dir = migrationsDir(folder)
    const journal = JSON.parse(fs.readFileSync(path.join(dir, 'meta/_journal.json'), 'utf8'))
    // The backfill was the newest migration when it landed (#3141); schema migrations added
    // later (e.g. pocs/status 0005_thin_the_spike #3776, kassa/velo #3956) may follow it.
    // What must hold: it is a journal entry, directly after its predecessor, and data-only.
    const pos = journal.entries.findIndex(e => e.tag === file.replace(/\.sql$/, ''))
    assert.ok(pos !== -1, `${folder}: backfill must be a journal entry`)
    assert.ok(pos > 0, `${folder}: backfill must be in the journal, after the schema migrations`)
    const last = journal.entries[pos]
    assert.ok(last.idx > 0)
    assert.equal(last.idx, journal.entries[pos - 1].idx + 1)
    if (pos < journal.entries.length - 1) {
      assert.equal(journal.entries[pos + 1].idx, last.idx + 1, `${folder}: journal idx must stay contiguous`)
    }

    const nnnn = String(last.idx).padStart(4, '0')
    const prevNnnn = String(last.idx - 1).padStart(4, '0')
    const snap = JSON.parse(fs.readFileSync(path.join(dir, `meta/${nnnn}_snapshot.json`), 'utf8'))
    const prev = JSON.parse(fs.readFileSync(path.join(dir, `meta/${prevNnnn}_snapshot.json`), 'utf8'))
    assert.equal(snap.prevId, prev.id, `${folder}: snapshot must chain onto the previous one`)
    assert.notEqual(snap.id, prev.id)
    // Data-only: the schema body is unchanged.
    assert.deepEqual({ ...snap, id: 0, prevId: 0 }, { ...prev, id: 0, prevId: 0 })
  })

  test(`${folder}: applying the backfill marks every existing user verified`, () => {
    const sql = fs.readFileSync(path.join(migrationsDir(folder), backfillFile(folder)), 'utf8')
    const db = new DatabaseSync(':memory:')
    db.exec('CREATE TABLE `user` (`id` text PRIMARY KEY, `email` text, `emailVerified` integer DEFAULT false NOT NULL)')
    db.exec("INSERT INTO `user` VALUES ('a', 'a@example.com', 0), ('b', 'b@example.com', 0), ('c', 'c@example.com', 1)")
    for (const statement of sql.split('--> statement-breakpoint')) {
      if (statement.trim()) db.exec(statement)
    }
    const rows = db.prepare('SELECT `emailVerified` AS v FROM `user` ORDER BY `id`').all()
    assert.deepEqual(rows.map(r => r.v), [1, 1, 1])
    db.close()
  })
}
