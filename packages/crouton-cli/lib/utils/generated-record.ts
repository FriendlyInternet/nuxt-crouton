// generated-record.ts — the committed per-file record of what the generator wrote (#6035).
//
// `.crouton-generated.json` in the app root lists every collection file the generator
// wrote: a sha256 of the exact content, the crouton-cli version, and (when the generator
// runs from a crouton git checkout) the checkout's commit and whether it was dirty.
// An entry changes only when a written file's fingerprint changes, so a re-run leaves the
// record byte-identical. A plain `crouton config` (no --force) reads it to tell files
// nobody edited since they were generated (updated) from edited ones (kept) — see
// planScaffoldWrites (#6046). `crouton generate` never reads it.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const RECORD_FILE = '.crouton-generated.json'

export interface RecordEntry { sha256: string; cli: string; commit?: string; dirty?: boolean }
export interface GeneratedRecord { version: 1; files: Record<string, RecordEntry> }
export interface Provenance { cli: string; commit?: string; dirty?: boolean }
export interface RecordWrite { rel: string; content: string }

const HERE = path.dirname(fileURLToPath(import.meta.url))

// crouton-cli's own version — one source for this record and scaffold-app's .crouton.json (#1233).
export const CLI_VERSION: string = (() => {
  try {
    return JSON.parse(readFileSync(path.join(HERE, '..', '..', 'package.json'), 'utf8')).version
  } catch { return 'unknown' }
})()

export function sha256(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex')
}

export function emptyRecord(): GeneratedRecord {
  return { version: 1, files: {} }
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)

const isEntry = (e: unknown): boolean =>
  isPlainObject(e) && typeof e.sha256 === 'string' && typeof e.cli === 'string'

function isRecord(value: unknown): value is GeneratedRecord {
  if (!isPlainObject(value) || value.version !== 1) return false
  return isPlainObject(value.files) && Object.values(value.files).every(isEntry)
}

/** Read the record. Missing → empty; unreadable or wrong shape → empty plus a warning. */
export function readRecord(appDir: string): { record: GeneratedRecord; exists: boolean; warning?: string } {
  const file = path.join(appDir, RECORD_FILE)
  if (!existsSync(file)) return { record: emptyRecord(), exists: false }
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'))
  } catch (err) {
    return { record: emptyRecord(), exists: true, warning: `${RECORD_FILE} unreadable (${(err as Error).message}), writing a fresh record` }
  }
  if (!isRecord(parsed)) {
    return { record: emptyRecord(), exists: true, warning: `${RECORD_FILE} unreadable (not a version 1 record), writing a fresh record` }
  }
  return { record: { version: 1, files: { ...parsed.files } }, exists: true }
}

/** Add or replace an entry only where the content's fingerprint differs. Never deletes. */
function toEntry(hash: string, prov: Provenance): RecordEntry {
  return { sha256: hash, cli: prov.cli, ...(prov.commit ? { commit: prov.commit, dirty: !!prov.dirty } : {}) }
}

export function applyWrites(record: GeneratedRecord, writes: RecordWrite[], prov: Provenance): { record: GeneratedRecord; changed: number } {
  const files = { ...record.files }
  const fresh = writes
    .map(w => ({ rel: w.rel, hash: sha256(w.content) }))
    .filter(w => files[w.rel]?.sha256 !== w.hash)
  for (const w of fresh) files[w.rel] = toEntry(w.hash, prov)
  return { record: { version: 1, files }, changed: fresh.length }
}

/** Drop every entry under `prefix` (an app-relative `/` path, e.g. `layers/main/collections/pins/`). */
export function removePrefix(record: GeneratedRecord, prefix: string): { record: GeneratedRecord; removed: number } {
  const files: Record<string, RecordEntry> = {}
  let removed = 0
  for (const [k, v] of Object.entries(record.files)) {
    if (k.startsWith(prefix)) removed++
    else files[k] = v
  }
  return { record: { version: 1, files }, removed }
}

/** Stable serialization: keys sorted, 2-space JSON, trailing newline. */
export function serializeRecord(record: GeneratedRecord): string {
  const files: Record<string, RecordEntry> = {}
  for (const k of Object.keys(record.files).sort()) {
    const e = record.files[k]
    files[k] = toEntry(e.sha256, e)
  }
  return JSON.stringify({ version: 1, files }, null, 2) + '\n'
}

export function toRecordKey(appDir: string, absPath: string): string {
  return path.relative(appDir, absPath).split(path.sep).join('/')
}

export type GitRunner = (args: string[]) => string

const defaultGit: GitRunner = args => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })

// What shapes the output: the generator itself and every package's crouton manifest.
const DIRTY_PATHSPEC = ['packages/crouton-cli/bin', 'packages/crouton-cli/lib', ':(glob)packages/*/crouton.manifest.ts']

/**
 * Where the generator itself comes from. From an installed package (under node_modules,
 * or no git work tree around it) → `{ cli }`. From a crouton checkout → also the full
 * HEAD commit and whether the generator's inputs have uncommitted changes.
 */
export function generatorProvenance(genDir: string = HERE, git: GitRunner = defaultGit): Provenance {
  if (genDir.split(/[\\/]/).includes('node_modules')) return { cli: CLI_VERSION }
  try {
    return checkoutProvenance(genDir, git)
  } catch {
    return { cli: CLI_VERSION }
  }
}

// The crouton checkout's HEAD + dirty flag; `{ cli }` when the answer isn't a real commit.
function checkoutProvenance(genDir: string, git: GitRunner): Provenance {
  const top = git(['-C', genDir, 'rev-parse', '--show-toplevel']).trim()
  const commit = top ? git(['-C', top, 'rev-parse', 'HEAD']).trim() : ''
  if (!/^[0-9a-f]{40}$/.test(commit)) return { cli: CLI_VERSION }
  const status = git(['-C', top, 'status', '--porcelain', '--', ...DIRTY_PATHSPEC])
  return { cli: CLI_VERSION, commit, dirty: status.trim().length > 0 }
}

/**
 * Read, apply this run's writes, and save. Prints one line; never throws — a record
 * failure must not fail the generation. Returns how many entries were added or replaced.
 */
export function saveGeneratedRecord(appDir: string, writes: RecordWrite[], prov: Provenance): number {
  try {
    return updateRecord(appDir, writes, prov)
  } catch (err) {
    console.warn(`  ⚠ could not write ${RECORD_FILE}: ${(err as Error).message}`)
    return 0
  }
}

// Write when an entry changed, or when there is no valid record yet and this run wrote files.
// An unreadable record is warned about only when this run writes (the only case where
// "writing a fresh record" is true) — a config run already said it once (#6046).
function updateRecord(appDir: string, writes: RecordWrite[], prov: Provenance): number {
  const current = readRecord(appDir)
  if (writes.length > 0) warnIfUnreadable(current.warning)
  const { record: next, changed } = applyWrites(current.record, writes, prov)
  if (changed > 0 || needsFreshRecord(current, writes)) writeRecord(appDir, next)
  console.log(recordedLine(changed))
  return changed
}

function needsFreshRecord(current: { exists: boolean; warning?: string }, writes: RecordWrite[]): boolean {
  return writes.length > 0 && (!current.exists || !!current.warning)
}

function recordedLine(changed: number): string {
  return changed > 0 ? `  recorded ${changed} file(s) in ${RECORD_FILE}` : `  recorded 0 file(s), record unchanged`
}

function warnIfUnreadable(warning: string | undefined, suffix = ''): void {
  if (warning) console.warn(`  ⚠ ${warning}${suffix}`)
}

function writeRecord(appDir: string, record: GeneratedRecord): void {
  writeFileSync(path.join(appDir, RECORD_FILE), serializeRecord(record), 'utf8')
}

// ── Write plan for a regeneration (#6046) ────────────────────────────────────

export interface PlannedFile { path: string; content: string }

export interface ScaffoldPlan<F extends PlannedFile> {
  /** Files to write: missing ones, updated ones, or all under --force. */
  toWrite: F[]
  /** Existing files nobody edited since they were generated — rewritten (absolute paths). */
  updated: string[]
  /** Existing files whose content no longer matches their record entry — kept. */
  keptEdited: string[]
  /** Existing files with no record entry — kept. */
  keptNoRecord: string[]
  /** Existing files kept because there is no readable record (or `crouton generate`). */
  preserved: string[]
}

export interface PlanOptions {
  force: boolean
  /** The app's record, or null: keep every existing file (generate, no/unreadable record). */
  updateFrom: GeneratedRecord | null
  appDir: string
  exists: (p: string) => boolean
  read: (p: string) => string
}

type Bucket = 'write' | 'updated' | 'keptEdited' | 'keptNoRecord' | 'preserved' | 'skip'

// One file's fate, in the table's order: force/missing → write; no record → preserved.
function classify(file: PlannedFile, opts: PlanOptions): Bucket {
  if (opts.force || !opts.exists(file.path)) return 'write'
  return opts.updateFrom ? classifyAgainstRecord(file, opts.updateFrom, opts) : 'preserved'
}

// With a record: seed.json and content equal to today's output are skipped, the rest by entry.
function classifyAgainstRecord(file: PlannedFile, record: GeneratedRecord, opts: PlanOptions): Bucket {
  if (path.basename(file.path) === 'seed.json') return 'skip' // example content, never updated (#6017)
  const disk = opts.read(file.path)
  if (disk === file.content) return 'skip'
  return entryBucket(record.files[toRecordKey(opts.appDir, file.path)], disk)
}

// Only `sha256` of the entry decides.
function entryBucket(entry: RecordEntry | undefined, disk: string): Bucket {
  if (!entry) return 'keptNoRecord'
  return sha256(disk) === entry.sha256 ? 'updated' : 'keptEdited'
}

const WRITTEN_BUCKETS = new Set<Bucket>(['write', 'updated'])

// The list a bucket is reported in, or undefined for written-new / skipped files.
function listFor<F extends PlannedFile>(plan: ScaffoldPlan<F>, bucket: Bucket): string[] | undefined {
  return bucket === 'write' || bucket === 'skip' ? undefined : plan[bucket]
}

/** Which of this run's files to write, update, keep or preserve (#6046). Pure apart from `exists`/`read`. */
export function planScaffoldWrites<F extends PlannedFile>(files: F[], opts: PlanOptions): ScaffoldPlan<F> {
  const plan: ScaffoldPlan<F> = { toWrite: [], updated: [], keptEdited: [], keptNoRecord: [], preserved: [] }
  for (const file of files) {
    const bucket = classify(file, opts)
    if (WRITTEN_BUCKETS.has(bucket)) plan.toWrite.push(file)
    listFor(plan, bucket)?.push(file.path)
  }
  return plan
}

/** Rollback hook: drop a collection's keys when its files were really removed. Never throws. */
export function removeCollectionFromRecord(appDir: string, prefix: string): number {
  try {
    return dropFromRecord(appDir, prefix)
  } catch (err) {
    console.warn(`  ⚠ could not update ${RECORD_FILE}: ${(err as Error).message}`)
    return 0
  }
}

// A missing record is left missing; an unreadable one is left as is (rollback never rewrites it).
function dropFromRecord(appDir: string, prefix: string): number {
  const { record, exists, warning } = readRecord(appDir)
  warnIfUnreadable(warning?.replace(', writing a fresh record', ''), ', left as is')
  if (!exists || warning) return 0
  const { record: next, removed } = removePrefix(record, prefix)
  if (removed > 0) writeRecord(appDir, next)
  return removed
}
