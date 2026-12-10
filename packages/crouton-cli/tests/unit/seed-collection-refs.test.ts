import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { consola } from 'consola'
import { collectCollectionFixtureSql } from '../../lib/seed-app'
import { generateSeedFixture } from '../../lib/generators/collection-seed-fixture.ts'
import { buildUpsert, raw, sqlValue } from '../../../crouton-core/shared/seed/sql'
import { seedId } from '../../../crouton-core/shared/seed/id'
import { withManifest } from '../helpers/manifest-fields.ts'

// #5103 — the fixture generator always dropped reference fields, but a REQUIRED ref is a
// NOT NULL column, so seeding an invoices fixture (clientId → clients) failed with
// "NOT NULL constraint failed: crm_invoices.clientId" and took the rest of the fixture chunk
// with it. These cases run the real generator, the real runner and the real buildUpsert/seedId
// against sqlite tables shaped like the generated schema.

const core = { buildUpsert, raw, sqlValue, seedId }

const clientFields = withManifest([
  { name: 'name', type: 'string', meta: { required: true } },
])
const invoiceFields = withManifest([
  { name: 'number', type: 'string', meta: { required: true } },
  { name: 'clientId', type: 'string', meta: { required: true }, refTarget: 'clients' },
])
const noteFields = withManifest([
  { name: 'title', type: 'string', meta: { required: true } },
])

const SYS = 'teamId text NOT NULL, owner text, createdBy text, updatedBy text, createdAt integer, updatedAt integer'

let appDir: string
let db: DatabaseSync

function writeFixture(layer: string, collection: string, fields: any[]) {
  const fixture = generateSeedFixture({ layer, plural: collection, fields })!
  const dir = join(appDir, 'layers', layer, 'collections', collection)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'seed.json'), JSON.stringify(fixture, null, 2))
}

function seed() {
  db.exec(collectCollectionFixtureSql(appDir, core, 'team-a'))
}

beforeEach(() => {
  appDir = mkdtempSync(join(tmpdir(), 'seed-refs-'))
  db = new DatabaseSync(':memory:')
  for (const t of ['crm_clients', 'other_clients']) db.exec(`CREATE TABLE ${t} (id text PRIMARY KEY, name text NOT NULL, ${SYS})`)
  db.exec(`CREATE TABLE crm_invoices (id text PRIMARY KEY, number text NOT NULL, clientId text NOT NULL, ${SYS})`)
  db.exec(`CREATE TABLE crm_notes (id text PRIMARY KEY, title text NOT NULL, ${SYS})`)
})
afterEach(() => {
  db.close()
  rmSync(appDir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

const count = (t: string) => (db.prepare(`select count(*) as c from ${t}`).get() as any).c

describe('collection fixture required refs (#5103)', () => {
  // covers: T3
  it('fills a required ref with a seeded target row id — no NOT NULL error', () => {
    writeFixture('crm', 'clients', clientFields)
    writeFixture('crm', 'invoices', invoiceFields)
    seed()
    expect(count('crm_invoices')).toBe(3)
    const clientIds = new Set(db.prepare('select id from crm_clients').all().map((r: any) => r.id))
    const refs = db.prepare('select clientId from crm_invoices').all().map((r: any) => r.clientId)
    for (const ref of refs) expect(clientIds.has(ref)).toBe(true)
  })

  // covers: T4
  it('leaves out only the referring collection when the target has no fixture', () => {
    const warn = vi.spyOn(consola, 'warn').mockImplementation(() => {})
    writeFixture('crm', 'invoices', invoiceFields)
    writeFixture('crm', 'notes', noteFields)
    const sql = collectCollectionFixtureSql(appDir, core, 'team-a')
    expect(sql).not.toContain('crm_invoices')
    db.exec(sql)
    expect(count('crm_notes')).toBe(3)
    expect(count('crm_invoices')).toBe(0)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('crm/invoices: required clientId → clients has no seed fixture'))
  })

  // covers: T5
  it('is idempotent on re-seed and finds the target in another layer', () => {
    writeFixture('other', 'clients', clientFields)
    writeFixture('crm', 'invoices', invoiceFields)
    seed()
    const before = db.prepare('select id, clientId from crm_invoices order by id').all().map(r => ({ ...r }))
    seed()
    const after = db.prepare('select id, clientId from crm_invoices order by id').all().map(r => ({ ...r }))
    expect(count('crm_invoices')).toBe(3)
    expect(after).toEqual(before)
    const clientIds = new Set(db.prepare('select id from other_clients').all().map((r: any) => r.id))
    for (const r of after as any[]) expect(clientIds.has(r.clientId)).toBe(true)
  })
})
