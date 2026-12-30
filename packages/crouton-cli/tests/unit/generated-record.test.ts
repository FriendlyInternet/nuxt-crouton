import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import {
  RECORD_FILE,
  CLI_VERSION,
  sha256,
  readRecord,
  applyWrites,
  removePrefix,
  serializeRecord,
  toRecordKey,
  generatorProvenance,
  saveGeneratedRecord,
  emptyRecord,
  planScaffoldWrites,
} from '../../lib/utils/generated-record.ts'

// #6035 — the per-file record module.

const A = 'layers/main/collections/pins/app/components/List.vue'
const B = 'layers/main/collections/pins/types.ts'
const C1 = 'a'.repeat(40)
const C2 = 'b'.repeat(40)

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'crouton-rec-unit-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks() })

describe('sha256 + applyWrites', () => {
  it('fingerprints the UTF-8 content', () => {
    expect(sha256('héllo')).toBe(createHash('sha256').update(Buffer.from('héllo', 'utf8')).digest('hex'))
  })

  it('same content with another commit changes nothing — serialized output is byte-identical', () => {
    const first = applyWrites(emptyRecord(), [{ rel: A, content: 'x' }, { rel: B, content: 'y' }], { cli: '1.0.0', commit: C1, dirty: false })
    expect(first.changed).toBe(2)
    const again = applyWrites(first.record, [{ rel: A, content: 'x' }, { rel: B, content: 'y' }], { cli: '2.0.0', commit: C2, dirty: true })
    expect(again.changed).toBe(0)
    expect(serializeRecord(again.record)).toBe(serializeRecord(first.record))
  })

  it('changed content updates only that entry, with the new cli/commit', () => {
    const first = applyWrites(emptyRecord(), [{ rel: A, content: 'x' }, { rel: B, content: 'y' }], { cli: '1.0.0', commit: C1, dirty: false })
    const next = applyWrites(first.record, [{ rel: A, content: 'x2' }, { rel: B, content: 'y' }], { cli: '2.0.0', commit: C2, dirty: true })
    expect(next.changed).toBe(1)
    expect(next.record.files[A]).toEqual({ sha256: sha256('x2'), cli: '2.0.0', commit: C2, dirty: true })
    expect(next.record.files[B]).toBe(first.record.files[B])
  })

  it('never deletes: stale entries survive', () => {
    const first = applyWrites(emptyRecord(), [{ rel: A, content: 'x' }, { rel: B, content: 'y' }], { cli: '1.0.0' })
    const next = applyWrites(first.record, [{ rel: A, content: 'x' }], { cli: '1.0.0' })
    expect(next.record.files[B]).toEqual({ sha256: sha256('y'), cli: '1.0.0' })
  })

  it('no commit in the provenance → no commit/dirty on the entry', () => {
    const { record } = applyWrites(emptyRecord(), [{ rel: A, content: 'x' }], { cli: '1.0.0' })
    expect(record.files[A]).toEqual({ sha256: sha256('x'), cli: '1.0.0' })
  })
})

describe('serializeRecord / toRecordKey / removePrefix', () => {
  it('sorts keys and ends with a newline', () => {
    const { record } = applyWrites(emptyRecord(), [{ rel: 'z/b.ts', content: '1' }, { rel: 'a/c.ts', content: '2' }], { cli: '1' })
    const out = serializeRecord(record)
    expect(Object.keys(JSON.parse(out).files)).toEqual(['a/c.ts', 'z/b.ts'])
    expect(out.endsWith('}\n')).toBe(true)
  })

  it('keys are app-relative with / separators', () => {
    expect(toRecordKey('/app', resolve('/app', 'layers', 'x', 'y.ts'))).toBe('layers/x/y.ts')
  })

  it('removePrefix drops only that collection', () => {
    const { record } = applyWrites(emptyRecord(), [{ rel: A, content: '1' }, { rel: 'layers/main/collections/pinsx/a.ts', content: '2' }], { cli: '1' })
    const out = removePrefix(record, 'layers/main/collections/pins/')
    expect(out.removed).toBe(1)
    expect(Object.keys(out.record.files)).toEqual(['layers/main/collections/pinsx/a.ts'])
  })
})

describe('readRecord', () => {
  it('missing → empty, no warning', () => {
    expect(readRecord(dir)).toEqual({ record: emptyRecord(), exists: false })
  })

  it('invalid JSON → empty record + warning', () => {
    writeFileSync(join(dir, RECORD_FILE), '{ nope')
    const r = readRecord(dir)
    expect(r.record).toEqual(emptyRecord())
    expect(r.warning).toMatch(/unreadable \(.+\), writing a fresh record/)
  })

  it('wrong shape → empty record + warning', () => {
    writeFileSync(join(dir, RECORD_FILE), JSON.stringify([{ collection: 'x' }]))
    expect(readRecord(dir).warning).toMatch(/unreadable/)
    writeFileSync(join(dir, RECORD_FILE), JSON.stringify({ version: 2, files: {} }))
    expect(readRecord(dir).warning).toMatch(/unreadable/)
  })
})

describe('saveGeneratedRecord', () => {
  it('writes a fresh valid record over an unreadable one and returns the count', () => {
    writeFileSync(join(dir, RECORD_FILE), 'garbage')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    expect(saveGeneratedRecord(dir, [{ rel: A, content: 'x' }], { cli: '1' })).toBe(1)
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/unreadable/))
    expect(log).toHaveBeenCalledWith(`  recorded 1 file(s) in ${RECORD_FILE}`)
    expect(JSON.parse(readFileSync(join(dir, RECORD_FILE), 'utf8')).files[A].sha256).toBe(sha256('x'))
  })

  it('does not throw when the record cannot be written', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    expect(saveGeneratedRecord(join(dir, 'does-not-exist'), [{ rel: A, content: 'x' }], { cli: '1' })).toBe(0)
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/could not write \.crouton-generated\.json: /))
  })

  // covers: T2
  it('unreadable record and zero writes → no warning, record left as is (#6046)', () => {
    writeFileSync(join(dir, RECORD_FILE), 'garbage')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    saveGeneratedRecord(dir, [], { cli: '1' })
    expect(warn).not.toHaveBeenCalled()
    expect(readFileSync(join(dir, RECORD_FILE), 'utf8')).toBe('garbage')
  })

  it('no writes and no record → no file', () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    saveGeneratedRecord(dir, [], { cli: '1' })
    expect(existsSync(join(dir, RECORD_FILE))).toBe(false)
  })
})

// covers: T2
describe('planScaffoldWrites (#6046)', () => {
  const APP = '/app'
  const abs = (rel: string) => `${APP}/${rel}`
  const SEED = 'layers/main/collections/pins/seed.json'
  const ORIG = 'generated v1'
  const NEW = 'generated v2'
  // A record that says A and B were generated as ORIG.
  const record = () => ({ version: 1 as const, files: { [A]: { sha256: sha256(ORIG), cli: '1' }, [B]: { sha256: sha256(ORIG), cli: '1' } } })
  const plan = (disk: Record<string, string>, files: { path: string; content: string }[], opts: { force?: boolean; updateFrom?: ReturnType<typeof record> | null } = {}) =>
    planScaffoldWrites(files, {
      force: opts.force ?? false,
      updateFrom: opts.updateFrom === undefined ? record() : opts.updateFrom,
      appDir: APP,
      exists: p => p in disk,
      read: p => disk[p]!,
    })

  it('--force writes every file', () => {
    const files = [{ path: abs(A), content: NEW }, { path: abs(B), content: NEW }]
    const r = plan({ [abs(A)]: 'edited', [abs(B)]: ORIG }, files, { force: true })
    expect(r.toWrite).toEqual(files)
    expect(r.updated).toEqual([])
  })

  it('missing file → written, not listed', () => {
    const r = plan({}, [{ path: abs(A), content: NEW }])
    expect(r.toWrite.map(f => f.path)).toEqual([abs(A)])
    expect([...r.updated, ...r.keptEdited, ...r.keptNoRecord, ...r.preserved]).toEqual([])
  })

  it('no record → every existing file preserved, even one equal to today\'s output', () => {
    const r = plan({ [abs(A)]: NEW, [abs(B)]: ORIG }, [{ path: abs(A), content: NEW }, { path: abs(B), content: NEW }], { updateFrom: null })
    expect(r.toWrite).toEqual([])
    expect(r.preserved).toEqual([abs(A), abs(B)])
  })

  it('with a record: content equal to today\'s output → skipped, not listed', () => {
    const r = plan({ [abs(A)]: NEW }, [{ path: abs(A), content: NEW }])
    expect(r).toEqual({ toWrite: [], updated: [], keptEdited: [], keptNoRecord: [], preserved: [] })
  })

  it('untouched since generated (sha matches) → updated and written', () => {
    const r = plan({ [abs(A)]: ORIG }, [{ path: abs(A), content: NEW }])
    expect(r.updated).toEqual([abs(A)])
    expect(r.toWrite.map(f => f.path)).toEqual([abs(A)])
  })

  it('edited (sha differs) → kept as edited, not written', () => {
    const r = plan({ [abs(A)]: `${ORIG}!` }, [{ path: abs(A), content: NEW }])
    expect(r.keptEdited).toEqual([abs(A)])
    expect(r.toWrite).toEqual([])
  })

  it('no entry → kept without a record', () => {
    const C = 'layers/main/collections/pins/other.ts'
    const r = plan({ [abs(C)]: ORIG }, [{ path: abs(C), content: NEW }])
    expect(r.keptNoRecord).toEqual([abs(C)])
    expect(r.toWrite).toEqual([])
  })

  it('an existing seed.json is never updated, even with a matching entry', () => {
    const upd = { version: 1 as const, files: { [SEED]: { sha256: sha256(ORIG), cli: '1' } } }
    const r = plan({ [abs(SEED)]: ORIG }, [{ path: abs(SEED), content: NEW }], { updateFrom: upd })
    expect(r).toEqual({ toWrite: [], updated: [], keptEdited: [], keptNoRecord: [], preserved: [] })
  })
})

describe('generatorProvenance', () => {
  it('installed package (under node_modules) → cli only', () => {
    const git = vi.fn(() => { throw new Error('must not be called') })
    expect(generatorProvenance('/x/node_modules/@fyit/crouton-cli/lib/utils', git)).toEqual({ cli: CLI_VERSION })
    expect(git).not.toHaveBeenCalled()
  })

  it('no git work tree around the generator → cli only', () => {
    expect(generatorProvenance('/x/crouton-cli/lib/utils', () => { throw new Error('not a git repository') })).toEqual({ cli: CLI_VERSION })
  })

  it('uncommitted generator changes → dirty: true', () => {
    const git = (args: string[]) => args.includes('--show-toplevel') ? '/repo\n'
      : args.includes('HEAD') ? `${C1}\n`
      : ' M packages/crouton-cli/lib/generate-collection.ts\n'
    expect(generatorProvenance('/repo/packages/crouton-cli/lib/utils', git)).toEqual({ cli: CLI_VERSION, commit: C1, dirty: true })
  })

  it('clean checkout → dirty: false', () => {
    const git = (args: string[]) => args.includes('--show-toplevel') ? '/repo\n' : args.includes('HEAD') ? `${C1}\n` : ''
    expect(generatorProvenance('/repo/packages/crouton-cli/lib/utils', git)).toEqual({ cli: CLI_VERSION, commit: C1, dirty: false })
  })

  it('real call from this checkout → a 40-hex commit and the package version', () => {
    const prov = generatorProvenance()
    expect(prov.commit).toMatch(/^[0-9a-f]{40}$/)
    expect(typeof prov.dirty).toBe('boolean')
    expect(prov.cli).toBe(JSON.parse(readFileSync(resolve(__dirname, '../../package.json'), 'utf8')).version)
  })
})
