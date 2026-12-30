// Half-new-set guard for a regeneration WITHOUT --force (#4439).
//
// The #1260 write loop keeps every scaffold file that already exists and always
// writes the ones that are missing. That is right when a file was simply deleted —
// but when the collection's config changed (e.g. it became `sortable`), a newly
// written file can import something the KEPT file on disk was generated without
// (`reorder.patch.ts` needs `reorderSiblings…` from a `queries.ts` that predates
// sortable), leaving an app that no longer builds.
//
// This pure helper finds exactly that case: a new file's named import from a
// relative path that resolves to a kept file in the same set, where the kept
// file's on-disk text does not export the name. Everything else (imports from
// packages, from files outside the set, from files also being newly written)
// is left alone, so a plainly missing file is still re-created as before.
//
// Since #6046 a plain `crouton config` also UPDATES existing files nobody edited.
// `willWrite` tells findHalfNewConflicts which files this run writes (missing or
// updated), so an updated importer is checked and an updated target counts as
// consistent. findDroppedExportConflicts covers the other direction: a KEPT file
// (edited, or no longer generated) that imports a name an UPDATED file drops.

import path from 'node:path'

export interface HalfNewConflict {
  /** Absolute path of the file that would be newly written. */
  newFile: string
  /** Absolute path of the existing file that would be kept. */
  keptFile: string
  /** Names the new file imports that the kept file does not export. */
  missing: string[]
}

const IMPORT_RE = /import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*['"](\.{1,2}\/[^'"]+)['"]/g

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Named imports (original names, not local aliases) from relative specifiers. */
export function relativeNamedImports(content: string): { spec: string; names: string[] }[] {
  const out: { spec: string; names: string[] }[] = []
  for (const m of content.matchAll(IMPORT_RE)) {
    const names = m[1]!
      .split(',')
      .map(n => n.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]!.trim())
      .filter(Boolean)
    if (names.length) out.push({ spec: m[2]!, names })
  }
  return out
}

/** Whether `content` exports `name` (declaration export or an `export { … }` list). */
export function exportsName(content: string, name: string): boolean {
  const n = escapeRegExp(name)
  const decl = new RegExp(`export\\s+(?:declare\\s+)?(?:async\\s+)?(?:function\\*?|const|let|var|class|type|interface|enum)\\s+${n}\\b`)
  if (decl.test(content)) return true
  const listRe = /export\s*(?:type\s*)?\{([^}]*)\}/g
  for (const m of content.matchAll(listRe)) {
    const exported = m[1]!.split(',').map((part) => {
      const bits = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/)
      return (bits[1] ?? bits[0] ?? '').trim()
    })
    if (exported.includes(name)) return true
  }
  return false
}

type FileEntry = { path: string; content: string }

/** The file in the generated set a relative specifier points at (as-is, `.ts`, or `/index.ts`). */
function resolveInSet(fromFile: string, spec: string, byPath: Map<string, FileEntry>): FileEntry | undefined {
  const resolved = path.resolve(path.dirname(fromFile), spec)
  const hit = [resolved, `${resolved}.ts`, path.join(resolved, 'index.ts')].find(c => byPath.has(c))
  return hit ? byPath.get(hit) : undefined
}

function addMissing(into: Map<string, Set<string>>, keptPath: string, names: string[], onDisk: string): void {
  const bucket = into.get(keptPath) ?? new Set<string>()
  for (const name of names.filter(n => !exportsName(onDisk, n))) bucket.add(name)
  into.set(keptPath, bucket)
}

/** Conflicts for ONE newly written file: imported names a kept target doesn't export. */
function conflictsForNewFile(
  file: FileEntry,
  byPath: Map<string, FileEntry>,
  willWrite: (p: string) => boolean,
  readFile: (p: string) => string
): HalfNewConflict[] {
  const missingByTarget = new Map<string, Set<string>>()
  for (const { spec, names } of relativeNamedImports(file.content)) {
    const target = resolveInSet(file.path, spec, byPath)
    // Outside the generated set, or also written by this run (consistent by construction).
    if (!target || willWrite(target.path)) continue
    addMissing(missingByTarget, target.path, names, readFile(target.path))
  }
  return [...missingByTarget]
    .filter(([, missing]) => missing.size > 0)
    .map(([keptFile, missing]) => ({ newFile: file.path, keptFile, missing: [...missing] }))
}

export function findHalfNewConflicts(
  files: FileEntry[],
  exists: (p: string) => boolean,
  readFile: (p: string) => string,
  /** Which files this run writes; default: the missing ones (#6046). */
  willWrite: (p: string) => boolean = p => !exists(p)
): HalfNewConflict[] {
  const byPath = new Map(files.map(f => [path.resolve(f.path), f]))
  return files
    .filter(file => willWrite(file.path)) // only written files can be half-new
    .flatMap(file => conflictsForNewFile(file, byPath, willWrite, readFile))
}

export interface DroppedExportConflict {
  /** Absolute path of the kept file (edited, or no longer generated). */
  keptFile: string
  /** Absolute path of the file the update rewrites. */
  updatedFile: string
  /** Names the kept file imports that the updated content no longer exports. */
  missing: string[]
}

/**
 * Kept files (`content` = on disk) importing a name an updated file (`content` = new
 * output) no longer exports (#6046). Imports from packages or from files that are not
 * being updated are ignored.
 */
export function findDroppedExportConflicts(kept: FileEntry[], updated: FileEntry[]): DroppedExportConflict[] {
  const byPath = new Map(updated.map(f => [path.resolve(f.path), f]))
  return kept.flatMap(file => droppedForKeptFile(file, byPath))
}

/** Conflicts for ONE kept file: imported names an updated target no longer exports. */
function droppedForKeptFile(file: FileEntry, byPath: Map<string, FileEntry>): DroppedExportConflict[] {
  const missingByTarget = new Map<string, Set<string>>()
  for (const { spec, names } of relativeNamedImports(file.content)) {
    const target = resolveInSet(file.path, spec, byPath)
    if (target) addMissing(missingByTarget, target.path, names, target.content)
  }
  return [...missingByTarget]
    .filter(([, missing]) => missing.size > 0)
    .map(([updatedFile, missing]) => ({ keptFile: file.path, updatedFile, missing: [...missing] }))
}

// ── Field-drift guard (#5172) ────────────────────────────────────────────────
// A regeneration WITHOUT --force keeps every existing file (#1260). When the
// schema's field names changed, keeping the files silently drops that change.
// The generated `types.ts` header carries `* - Fields: <names>`, written from the
// same fields the generator receives and independent of generator version, so it
// is the stable record of what the kept files were generated for.

export interface FieldDrift {
  /** In the schema, not in the kept files. */
  added: string[]
  /** In the kept files, no longer in the schema. */
  removed: string[]
}

/** The field names from a generated `types.ts` `* - Fields:` header line, or null. */
export function parseTypesFieldsLine(content: string): string[] | null {
  const m = content.match(/^\s*\*\s*-\s*Fields:(.*)$/m)
  if (!m) return null
  return m[1]!.split(',').map(n => n.trim()).filter(Boolean)
}

/**
 * Compare the schema's field names with the kept `types.ts` header (as sets).
 * Null when `types.ts` is missing, has no `Fields:` line, or the names match.
 */
export function findFieldDrift(
  typesPath: string,
  schemaFieldNames: string[],
  exists: (p: string) => boolean,
  readFile: (p: string) => string
): FieldDrift | null {
  const onDisk = exists(typesPath) ? parseTypesFieldsLine(readFile(typesPath)) : null
  return onDisk ? setDiff(new Set(schemaFieldNames), new Set(onDisk)) : null
}

/** `{ added, removed }` between two name sets, or null when they are equal. */
function setDiff(schema: Set<string>, disk: Set<string>): FieldDrift | null {
  const added = [...schema].filter(n => !disk.has(n))
  const removed = [...disk].filter(n => !schema.has(n))
  return added.length + removed.length > 0 ? { added, removed } : null
}

/** The stop message: one block per drifted collection. */
export function formatFieldDriftError(drifts: Array<FieldDrift & { layer: string; collection: string }>): string {
  return drifts.map((d) => {
    const parts: string[] = []
    if (d.added.length) parts.push(`has fields its files don't have (added: ${d.added.join(', ')})`)
    if (d.removed.length) parts.push(`its files have fields the schema no longer has (removed: ${d.removed.join(', ')})`)
    return `The schema for ${d.layer}/${d.collection} ${parts.join(', and ')},\n`
      + 'so nothing was applied (no form field, no column, no migration).\n'
      + `To apply it: commit your work, run \`crouton config --only ${d.collection} --force\`,\n`
      + 'then use `git diff` to put back any hand edits. To keep a custom form or list across\n'
      + 'regenerations, eject it: /customization/eject'
  }).join('\n\n')
}

/**
 * Which of `paths` have uncommitted changes, via `git status --porcelain -- <paths>`.
 * `run` executes git with the given args and returns stdout. Null when it throws
 * (git missing or not a repo).
 */
export function gitDirtyPaths(paths: string[], run: (args: string[]) => string): string[] | null {
  let out: string
  try {
    out = run(['status', '--porcelain', '--', ...paths])
  } catch {
    return null
  }
  return out
    .split('\n')
    .filter(line => line.trim().length > 0)
    .map((line) => {
      let p = line.slice(3).trim()
      if (p.includes(' -> ')) p = p.split(' -> ').pop()!.trim()
      if (p.startsWith('"') && p.endsWith('"')) p = p.slice(1, -1)
      return p
    })
}
