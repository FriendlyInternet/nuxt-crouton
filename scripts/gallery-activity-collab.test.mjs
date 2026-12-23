// #5657 — the gallery page editor never opened an existing page and its activity reads 500'd,
// because gallery (1) never opted into the co-editing server and (2) never had the crouton-events
// tables. This test proves:
//   T1 exactly one gallery migration creates both tables, it only creates, and it is journalled
//      right after its predecessor (not required to be the newest);
//   T2 every gallery migration applies to an empty database and leaves both tables with columns;
//   T3 deploy.config.json opts into collab and its smoke covers the four new reads.
//
// Run: node --test scripts/gallery-activity-collab.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const APP = path.join(ROOT, 'pocs/gallery')
const DIR = path.join(APP, 'server/db/migrations/sqlite')
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'))
const pad = idx => String(idx).padStart(4, '0')

const statements = sql => sql.split('--> statement-breakpoint').map(s => s.trim()).filter(Boolean)
const journal = () => readJson(path.join(DIR, 'meta/_journal.json'))

function creatingFiles() {
  return fs.readdirSync(DIR).filter(f => f.endsWith('.sql')).filter((f) => {
    const sql = fs.readFileSync(path.join(DIR, f), 'utf8')
    return sql.includes('CREATE TABLE `crouton_events`') && sql.includes('CREATE TABLE `crouton_operations`')
  })
}

// covers: T1
test('T1: exactly one gallery migration creates the activity tables, only creates, and chains on', () => {
  const files = creatingFiles()
  assert.equal(files.length, 1, `expected exactly one migration creating both tables, found ${files.length}`)
  const file = files[0]
  for (const s of statements(fs.readFileSync(path.join(DIR, file), 'utf8'))) {
    assert.match(s, /^CREATE (TABLE|UNIQUE INDEX|INDEX)/, `only CREATE statements allowed, got: ${s.slice(0, 60)}`)
  }

  const j = journal()
  const tag = file.replace(/\.sql$/, '')
  // Not "the newest": later gallery migrations land after it.
  assert.equal(j.entries.filter(e => e.tag === tag).length, 1, 'it must be in the journal exactly once')
  const entry = j.entries.find(e => e.tag === tag)
  const prevEntry = j.entries.find(e => e.idx === entry.idx - 1)
  assert.ok(prevEntry, 'there must be a migration before it')
  const sorted = [...j.entries].sort((a, b) => a.idx - b.idx)
  assert.equal(sorted[sorted.indexOf(entry) - 1], prevEntry, 'it must come right after its predecessor')
  assert.equal(entry.idx, prevEntry.idx + 1)
  assert.ok(file.startsWith(`${pad(entry.idx)}_`))

  const snap = readJson(path.join(DIR, `meta/${pad(entry.idx)}_snapshot.json`))
  const prev = readJson(path.join(DIR, `meta/${pad(prevEntry.idx)}_snapshot.json`))
  assert.equal(snap.prevId, prev.id, 'snapshot must chain onto the previous one')
  assert.notEqual(snap.id, prev.id)
})

// covers: T2
test('T2: every gallery migration applies to an empty database and leaves both tables', () => {
  const db = new DatabaseSync(':memory:')
  for (const e of [...journal().entries].sort((a, b) => a.idx - b.idx)) {
    for (const s of statements(fs.readFileSync(path.join(DIR, `${e.tag}.sql`), 'utf8'))) db.exec(s)
  }
  const cols = table => db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name)
  const events = cols('crouton_events')
  for (const c of ['id', 'timestamp', 'operation', 'collection_name', 'item_id', 'team_id', 'user_id', 'user_name', 'changes', 'metadata']) {
    assert.ok(events.includes(c), `crouton_events.${c} missing`)
  }
  const ops = cols('crouton_operations')
  for (const c of ['id', 'timestamp', 'type', 'source', 'team_id', 'user_id', 'correlation_id', 'metadata']) {
    assert.ok(ops.includes(c), `crouton_operations.${c} missing`)
  }
  db.close()
})

// covers: T3
test('T3: gallery opts into co-editing and its smoke covers the activity, review and token reads', () => {
  const config = readJson(path.join(APP, 'deploy.config.json'))
  assert.equal(config.collab, true)
  const reads = config.smoke?.reads ?? []
  const byPath = p => reads.find(r => r.path === p)
  for (const p of ['/api/teams/{teamId}/crouton-events', '/api/teams/{teamId}/crouton-operations', '/__review']) {
    assert.ok(byPath(p), `smoke.reads must include ${p}`)
  }
  const token = byPath('/api/collab/token?teamId={teamId}&room={teamId}:pagesPages:smoke')
  assert.ok(token, 'smoke.reads must include the collab token read')
  assert.equal(token.expectIncludes, 'token')
})
