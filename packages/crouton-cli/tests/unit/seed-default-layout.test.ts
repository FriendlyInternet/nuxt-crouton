import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { collectDefaultLayoutSql } from '../../lib/seed-app'
import { buildUpsert } from '../../../crouton-core/shared/seed/sql'

// #2249 — the generator used to write crouton.layout.json for every app (now only for
// apps that extend crouton-layout, #2282), but the table it
// seeds (`layout_configs`) only exists when the app extends @fyit/crouton-layout.
// kassa has the file and not the package, so every staging deploy logged
// "no such table: layout_configs" and skipped the chunk. The layout is now seeded
// only for an app that extends crouton-layout (directly or through another layer).

const core = { buildUpsert: (table: string) => `INSERT INTO "${table}" …;` }
const layout = JSON.stringify({ id: 'default', pattern: 'master-detail', tree: { type: 'pane' } })

let appDir: string

function app(extendsList: string[]) {
  writeFileSync(join(appDir, 'nuxt.config.ts'), `export default defineNuxtConfig({ extends: ${JSON.stringify(extendsList)} })\n`)
  writeFileSync(join(appDir, 'crouton.layout.json'), layout)
}

beforeEach(() => {
  appDir = mkdtempSync(join(tmpdir(), 'seed-layout-'))
})
afterEach(() => rmSync(appDir, { recursive: true, force: true }))

describe('default layout seed (#2249)', () => {
  it('seeds the layout when the app extends crouton-layout', () => {
    app(['@fyit/crouton-core', '@fyit/crouton-layout'])
    expect(collectDefaultLayoutSql(appDir, core, 'team')).toContain('layout_configs')
  })

  it('skips the layout when the app does not extend crouton-layout (kassa)', () => {
    app(['@fyit/crouton-core', '@fyit/crouton-sales'])
    expect(collectDefaultLayoutSql(appDir, core, 'team')).toBe('')
  })

  it('seeds nothing when there is no crouton.layout.json', () => {
    writeFileSync(join(appDir, 'nuxt.config.ts'), 'export default defineNuxtConfig({ extends: [\'@fyit/crouton-layout\'] })\n')
    expect(collectDefaultLayoutSql(appDir, core, 'team')).toBe('')
  })
})

// #5102 — #2543 re-keyed `layout_configs` to `(teamId, id)` but the seed kept `{ id }`
// as its conflict target, so SQLite rejected the statement ("ON CONFLICT clause does not
// match any PRIMARY KEY or UNIQUE constraint") and the default layout was never seeded.
// These cases run the REAL buildUpsert against a table built like the shipped migration.
describe('default layout seed key (#5102)', () => {
  const realCore = { buildUpsert }
  let db: DatabaseSync

  beforeEach(() => {
    db = new DatabaseSync(':memory:')
    db.exec(`CREATE TABLE layout_configs (
      id text NOT NULL, teamId text NOT NULL, name text NOT NULL, renderer text NOT NULL,
      tree text, createdAt integer NOT NULL, updatedAt integer NOT NULL,
      PRIMARY KEY(teamId, id))`)
  })
  afterEach(() => db.close())

  // covers: T1
  it('runs on a (teamId, id)-keyed table and inserts the team\'s default row', () => {
    app(['@fyit/crouton-core', '@fyit/crouton-layout'])
    db.exec(collectDefaultLayoutSql(appDir, realCore, 'team-a'))
    expect(db.prepare('select id, teamId from layout_configs').all().map(r => ({ ...r })))
      .toEqual([{ id: 'default', teamId: 'team-a' }])
  })

  // covers: T1
  it('is idempotent on re-seed and gives each team its own row', () => {
    app(['@fyit/crouton-core', '@fyit/crouton-layout'])
    db.exec(collectDefaultLayoutSql(appDir, realCore, 'team-a'))
    db.exec(collectDefaultLayoutSql(appDir, realCore, 'team-a'))
    expect(db.prepare('select count(*) as c from layout_configs').get()).toMatchObject({ c: 1 })
    db.exec(collectDefaultLayoutSql(appDir, realCore, 'team-b'))
    expect(db.prepare('select teamId from layout_configs order by teamId').all().map(r => r.teamId))
      .toEqual(['team-a', 'team-b'])
  })
})
