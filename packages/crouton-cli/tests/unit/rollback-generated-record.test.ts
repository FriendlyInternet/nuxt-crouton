import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import consola from 'consola'
import { rollbackCollection } from '../../lib/rollback-collection.ts'
import { RECORD_FILE, applyWrites, emptyRecord, serializeRecord } from '../../lib/utils/generated-record.ts'

// #6035 — a rollback drops the collection's entries from .crouton-generated.json,
// only when the files are really removed (not --keep-files, not --dry-run).

const PINS = 'layers/main/collections/pins'
const ITEMS = 'layers/main/collections/items'

let dir: string
let cwd0: string
let original: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'crouton-rollback-rec-'))
  cwd0 = process.cwd()
  for (const base of [PINS, ITEMS]) {
    mkdirSync(join(dir, base), { recursive: true })
    writeFileSync(join(dir, base, 'types.ts'), 'export {}\n')
  }
  const { record } = applyWrites(emptyRecord(), [
    { rel: `${PINS}/types.ts`, content: 'export {}\n' },
    { rel: `${PINS}/app/components/List.vue`, content: '<template />' },
    { rel: `${ITEMS}/types.ts`, content: 'export {}\n' },
  ], { cli: '1.0.0' })
  original = serializeRecord(record)
  writeFileSync(join(dir, RECORD_FILE), original)
  process.chdir(dir)
  for (const m of ['log', 'warn', 'success', 'info', 'error'] as const) vi.spyOn(consola, m).mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  process.chdir(cwd0)
  rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

const recordNow = () => readFileSync(join(dir, RECORD_FILE), 'utf8')

describe('rollback updates the per-file record (#6035)', () => {
  it('removes only the rolled-back collection\'s keys', async () => {
    await rollbackCollection({ layer: 'main', collection: 'pins', silent: true })
    expect(Object.keys(JSON.parse(recordNow()).files)).toEqual([`${ITEMS}/types.ts`])
  })

  it('--keep-files leaves the record byte-identical', async () => {
    await rollbackCollection({ layer: 'main', collection: 'pins', keepFiles: true, silent: true })
    expect(recordNow()).toBe(original)
  })

  it('--dry-run leaves the record byte-identical', async () => {
    await rollbackCollection({ layer: 'main', collection: 'pins', dryRun: true, silent: true })
    expect(recordNow()).toBe(original)
  })
})
