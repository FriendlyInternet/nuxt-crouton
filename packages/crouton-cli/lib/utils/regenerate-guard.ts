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
  exists: (p: string) => boolean,
  readFile: (p: string) => string
): HalfNewConflict[] {
  const missingByTarget = new Map<string, Set<string>>()
  for (const { spec, names } of relativeNamedImports(file.content)) {
    const target = resolveInSet(file.path, spec, byPath)
    // Outside the generated set, or also newly written (consistent by construction).
    if (!target || !exists(target.path)) continue
    addMissing(missingByTarget, target.path, names, readFile(target.path))
  }
  return [...missingByTarget]
    .filter(([, missing]) => missing.size > 0)
    .map(([keptFile, missing]) => ({ newFile: file.path, keptFile, missing: [...missing] }))
}

export function findHalfNewConflicts(
  files: FileEntry[],
  exists: (p: string) => boolean,
  readFile: (p: string) => string
): HalfNewConflict[] {
  const byPath = new Map(files.map(f => [path.resolve(f.path), f]))
  return files
    .filter(file => !exists(file.path)) // only newly written files can be half-new
    .flatMap(file => conflictsForNewFile(file, byPath, exists, readFile))
}
