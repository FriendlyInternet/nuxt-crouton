// #5844 T3 — the venue-bundle migrator (apps/kassa/deploy/migrate.mjs) on a temp
// database. A *.deps-test.mjs because it needs @libsql/client installed.
//
//   node --test scripts/venue-migrate.deps-test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const MIGRATOR = join(ROOT, 'apps/kassa/deploy/migrate.mjs')
const { migrate } = await import(pathToFileURL(MIGRATOR).href)
// The same client the migrator uses, resolved from kassa (no root dependency).
const { createClient } = await import(pathToFileURL(createRequire(MIGRATOR).resolve('@libsql/client')).href.replace(/lib-cjs\/node\.js$/, 'lib-esm/node.js'))

const BP = '\n--> statement-breakpoint\n'

function setup(files) {
  const root = mkdtempSync(join(tmpdir(), 'venue-migrate-'))
  const dir = join(root, 'migrations')
  mkdirSync(dir)
  for (const [name, sql] of Object.entries(files)) writeFileSync(join(dir, name), sql)
  // Nested folder that doesn't exist yet: the migrator must create it.
  const url = 'file:' + join(root, '.data/db/sqlite.db')
  return { root, dir, url, done: () => rmSync(root, { recursive: true, force: true }) }
}
async function query(url, sql, args = []) {
  const c = createClient({ url })
  try { return (await c.execute({ sql, args })).rows } finally { c.close() }
}
const recorded = async url => (await query(url, 'select name from _hub_migrations order by id')).map(r => r.name)
const tables = async url => (await query(url, "select name from sqlite_master where type='table' and name not like 'sqlite_%' and name != '_hub_migrations' order by name")).map(r => r.name)

test('first run applies all (creating .data/db), second run applies 0, a new file is applied alone', async () => {
  const t = setup({
    '0000_a.sql': `CREATE TABLE a (id integer primary key)${BP}CREATE INDEX a_id ON a (id)`,
    '0001_b.sql': 'CREATE TABLE b (id integer primary key)'
  })
  try {
    assert.deepEqual(await migrate(t.dir, t.url), { applied: 2 })
    assert.deepEqual(await recorded(t.url), ['0000_a', '0001_b'])
    assert.deepEqual(await migrate(t.dir, t.url), { applied: 0 })
    writeFileSync(join(t.dir, '0002_c.sql'), 'CREATE TABLE c (id integer primary key)')
    assert.deepEqual(await migrate(t.dir, t.url), { applied: 1 })
    assert.deepEqual(await recorded(t.url), ['0000_a', '0001_b', '0002_c'])
    assert.deepEqual(await tables(t.url), ['a', 'b', 'c'])
  } finally { t.done() }
})

test('a broken file leaves no half-made table, is not recorded, and the CLI exits 1', async () => {
  const t = setup({
    '0000_ok.sql': 'CREATE TABLE ok (id integer primary key)',
    '0001_half.sql': `CREATE TABLE half (id integer primary key)${BP}THIS IS NOT SQL`
  })
  try {
    const r = await migrate(t.dir, t.url)
    assert.equal(r.applied, 1)
    assert.ok(r.error, 'returns the error')
    assert.deepEqual(await tables(t.url), ['ok'])
    assert.deepEqual(await recorded(t.url), ['0000_ok'])
    // The CLI, run from the folder like the systemd unit does.
    const cli = spawnSync(process.execPath, [MIGRATOR, t.dir, t.url], { cwd: t.root, encoding: 'utf8' })
    assert.equal(cli.status, 1)
    assert.match(cli.stderr, /migration 0001_half\.sql failed/)
    assert.deepEqual(await tables(t.url), ['ok'])
  } finally { t.done() }
})

test('a database NuxtHub already migrated (rows in _hub_migrations) is not migrated again', async () => {
  const t = setup({
    '0000_a.sql': 'CREATE TABLE a (id integer primary key)',
    '0001_b.sql': 'CREATE TABLE b (id integer primary key)'
  })
  try {
    mkdirSync(join(t.root, '.data/db'), { recursive: true })
    const c = createClient({ url: t.url })
    // NuxtHub's own DDL + rows (@nuxthub/core dist/db/lib/utils.mjs, migrations.mjs).
    await c.batch([
      'CREATE TABLE _hub_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)',
      'CREATE TABLE a (id integer primary key)',
      "INSERT INTO _hub_migrations (name) VALUES ('0000_a')"
    ])
    c.close()
    assert.deepEqual(await migrate(t.dir, t.url), { applied: 1 })
    assert.deepEqual(await recorded(t.url), ['0000_a', '0001_b'])
  } finally { t.done() }
})

test('a migration that rebuilds a parent table keeps the rows of an on-delete-cascade child', async () => {
  const t = setup({
    '0000_init.sql': [
      'CREATE TABLE p (id text primary key, name text)',
      'CREATE TABLE c (id text primary key, p_id text references p(id) on delete cascade)'
    ].join(BP)
  })
  try {
    assert.deepEqual(await migrate(t.dir, t.url), { applied: 1 })
    const c = createClient({ url: t.url })
    await c.execute('PRAGMA foreign_keys=ON')
    await c.batch(["INSERT INTO p VALUES ('p1', 'one')", "INSERT INTO c VALUES ('c1', 'p1')"])
    c.close()
    // Drizzle's table-rebuild shape.
    writeFileSync(join(t.dir, '0001_rebuild.sql'), [
      'PRAGMA foreign_keys=OFF',
      'CREATE TABLE __new_p (id text primary key, name text, extra text)',
      'INSERT INTO __new_p (id, name) SELECT id, name FROM p',
      'DROP TABLE p',
      'ALTER TABLE __new_p RENAME TO p',
      'PRAGMA foreign_keys=ON'
    ].join(BP))
    assert.deepEqual(await migrate(t.dir, t.url), { applied: 1 })
    assert.equal(Number((await query(t.url, 'select count(*) as n from c'))[0].n), 1)
    assert.equal(Number((await query(t.url, 'select count(*) as n from p'))[0].n), 1)
  } finally { t.done() }
})
