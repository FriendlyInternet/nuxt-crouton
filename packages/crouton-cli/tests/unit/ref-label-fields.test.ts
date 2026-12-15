/**
 * #5105 — the generated reference picker labels items by the target collection's label
 * field. `buildRefLabelFields` reads each target's schema (found through the config) and
 * maps refTarget → that field. Exercised against real schema files on disk.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { buildRefLabelFields } from '../../lib/generate-collection.ts'

let dir: string

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'ref-label-'))
  writeFileSync(path.join(dir, 'clients.json'), JSON.stringify({
    name: { type: 'string', meta: { required: true } },
    email: { type: 'string', meta: { required: true } }
  }))
  writeFileSync(path.join(dir, 'authors.json'), JSON.stringify({
    name: 'authors',
    fields: [
      { name: 'title', type: 'string', required: true },
      { name: 'bio', type: 'text' }
    ]
  }))
})

afterAll(() => rmSync(dir, { recursive: true, force: true }))

const invoiceFields = (refs: Array<[string, string]>) =>
  [{ name: 'number', type: 'string', meta: { required: true } }, ...refs.map(([name, refTarget]) => ({ name, type: 'string', refTarget, meta: {} }))]

describe('buildRefLabelFields (#5105)', () => {
  it('reads keyed and array-shaped target schemas from the config', async () => {
    const config = {
      _configDir: dir,
      collections: [
        { name: 'clients', fieldsFile: 'clients.json' },
        { name: 'authors', fieldsFile: './authors.json' }
      ]
    }
    const map = await buildRefLabelFields({ fields: invoiceFields([['clientId', 'clients'], ['authorId', 'authors']]), config, collection: 'invoices' })
    expect(map.get('clients')).toBe('name')
    expect(map.get('authors')).toBe('title')
  })

  it('matches a singular config name against a plural refTarget', async () => {
    const config = { _configDir: dir, collections: [{ name: 'client', fieldsFile: 'clients.json' }] }
    const map = await buildRefLabelFields({ fields: invoiceFields([['clientId', 'clients']]), config, collection: 'invoices' })
    expect(map.get('clients')).toBe('name')
  })

  it('adds nothing and does not throw for a missing fieldsFile or no config', async () => {
    const config = { _configDir: dir, collections: [{ name: 'clients', fieldsFile: 'missing.json' }] }
    const map = await buildRefLabelFields({ fields: invoiceFields([['clientId', 'clients']]), config, collection: 'invoices' })
    expect(map.has('clients')).toBe(false)
    const none = await buildRefLabelFields({ fields: invoiceFields([['clientId', 'clients']]), config: null, collection: 'invoices' })
    expect(none.size).toBe(0)
  })

  it('uses the collection\'s own fields for a self-reference', async () => {
    const fields = [
      { name: 'name', type: 'string', meta: { required: true } },
      { name: 'parentId', type: 'string', refTarget: 'categories', meta: {} }
    ]
    const map = await buildRefLabelFields({ fields, config: null, collection: 'category' })
    expect(map.get('categories')).toBe('name')
  })
})
