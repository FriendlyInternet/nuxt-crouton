import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import ts from 'typescript'

// #4950 — `npx @fyit/crouton-cli` installs only the CLI; its package.json lists no other
// @fyit/* package. A runtime import of e.g. @fyit/crouton-core works inside the monorepo
// (the workspace hoists it) and throws MODULE_NOT_FOUND everywhere else. This scans the
// CLI's real source (lib/ minus templates, bin/) for runtime @fyit/* module specifiers.

const PKG = resolve(import.meta.dirname, '../..')
const SKIP_DIRS = new Set([join(PKG, 'lib', 'templates')])
const SOURCE = /^(?!.*\.d\.ts$).*\.(ts|js|mjs)$/

// Known, deliberate exceptions: "file → specifier" (file relative to the package).
const ALLOW = new Set([
  // Lazy import inside a try/catch (generate-collection.ts) that only runs when collections
  // exist; a standalone app soft-fails to "Could not compose default layout". Separate
  // follow-up — delete this entry once that path stops importing crouton-layout (#4950 Debt).
  'lib/compose-layout.ts → @fyit/crouton-layout/app/utils/layout-compose'
])

/** Every source file under `dir`, recursively, minus SKIP_DIRS. */
function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) return SKIP_DIRS.has(full) ? [] : walk(full)
    return SOURCE.test(entry.name) ? [full] : []
  })
}

/** The text of a string-literal module specifier, else undefined. */
function literalText(spec?: ts.Expression): string | undefined {
  return spec && ts.isStringLiteralLike(spec) ? spec.text : undefined
}

/** `import { type A, type B } from 'x'` — every named specifier is type-only. */
function allNamedAreTypes(clause: ts.ImportClause): boolean {
  const bindings = clause.namedBindings
  const elements = bindings && ts.isNamedImports(bindings) ? bindings.elements : []
  return elements.length > 0 && elements.every(e => e.isTypeOnly)
}

function isTypeOnlyImport(node: ts.ImportDeclaration): boolean {
  const clause = node.importClause
  if (!clause) return false
  return clause.isTypeOnly || (!clause.name && allNamedAreTypes(clause))
}

function importSpecifier(node: ts.Node): string | undefined {
  if (!ts.isImportDeclaration(node) || isTypeOnlyImport(node)) return undefined
  return literalText(node.moduleSpecifier)
}

function exportSpecifier(node: ts.Node): string | undefined {
  if (!ts.isExportDeclaration(node) || node.isTypeOnly) return undefined
  return literalText(node.moduleSpecifier)
}

function dynamicImportSpecifier(node: ts.Node): string | undefined {
  if (!ts.isCallExpression(node) || node.expression.kind !== ts.SyntaxKind.ImportKeyword) return undefined
  return literalText(node.arguments[0])
}

/** Every runtime module specifier in a source file (type-only imports/exports skipped). */
function runtimeSpecifiers(file: string, text: string): string[] {
  const out: string[] = []
  const visit = (node: ts.Node): void => {
    const spec = importSpecifier(node) ?? exportSpecifier(node) ?? dynamicImportSpecifier(node)
    if (spec !== undefined) out.push(spec)
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true))
  return out
}

const isSelf = (spec: string): boolean => spec === '@fyit/crouton-cli' || spec.startsWith('@fyit/crouton-cli/')

/** "file → specifier" for every runtime @fyit/* import that is neither self nor allowlisted. */
function undeclaredImports(file: string): string[] {
  const rel = relative(PKG, file).split('\\').join('/')
  return runtimeSpecifiers(file, readFileSync(file, 'utf8'))
    .filter(spec => spec.startsWith('@fyit/') && !isSelf(spec))
    .map(spec => `${rel} → ${spec}`)
    .filter(hit => !ALLOW.has(hit))
}

describe('crouton-cli imports no undeclared @fyit/* package at runtime (#4950)', () => {
  it('runtimeSpecifiers sees value imports, re-exports and import(), and skips type-only ones', () => {
    const src = [
      `import { a } from '@fyit/x/a'`,
      `import type { B } from '@fyit/x/b'`,
      `import { type C } from '@fyit/x/c'`,
      `export { d } from '@fyit/x/d'`,
      `export type { E } from '@fyit/x/e'`,
      `const f = await import('@fyit/x/f')`,
      'const g = `import { g } from \'@fyit/x/g\'`'
    ].join('\n')
    expect(runtimeSpecifiers('x.ts', src)).toEqual(['@fyit/x/a', '@fyit/x/d', '@fyit/x/f'])
  })

  it('T7. no runtime @fyit/* import in lib/ or bin/ except self and the allowlist', () => {
    const files = [...walk(join(PKG, 'lib')), ...walk(join(PKG, 'bin'))]
    expect(files.length).toBeGreaterThan(20)
    const hits = files.flatMap(undeclaredImports)
    expect(hits, `runtime imports of a @fyit/* package the CLI does not depend on:\n${hits.join('\n')}`).toEqual([])
  })
})
