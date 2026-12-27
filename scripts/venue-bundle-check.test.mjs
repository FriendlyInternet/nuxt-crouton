// #5844 T2 — the venue-bundle import scan: a relative import to a file that isn't
// in the bundle is reported; an existing one, a bare package name, and text that
// only looks like an import inside a string are not.
//
//   node --test scripts/venue-bundle-check.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findMissingRelativeImports, importSpecifiers } from './venue-bundle-check.mjs'

const present = new Set(['/b/server/chunks/ok.mjs', '/b/server/index.mjs'])
const exists = p => present.has(p)
const scan = source => findMissingRelativeImports([{ path: '/b/server/chunks/a.mjs', source }], exists)

test('a missing ./x.mjs is reported', () => {
  assert.deepEqual(scan(`import { a } from './x.mjs';\n`), [
    { file: '/b/server/chunks/a.mjs', spec: './x.mjs', resolved: '/b/server/chunks/x.mjs' }
  ])
})

test('an existing relative import is not reported (static, export-from, dynamic, side-effect, ../)', () => {
  assert.deepEqual(scan([
    `import x from './ok.mjs';`,
    `export * from "./ok.mjs";`,
    `const m = await import('./ok.mjs');`,
    `import '../index.mjs';`
  ].join('\n')), [])
})

test('a bare package name is not reported', () => {
  assert.deepEqual(scan(`import { createClient } from '@libsql/client';\nimport 'node:fs';\n`), [])
})

test("'./y.mjs' inside a string literal is not an import", () => {
  assert.deepEqual(scan([
    `const a = "import x from './y.mjs'";`,
    `const b = 'import("./y.mjs")';`,
    "const c = `from './y.mjs'`;",
    `// import './y.mjs'`,
    `/* export * from './y.mjs' */`,
    `const re = /from '.\\/y.mjs'/;`
  ].join('\n')), [])
})

test('the iconify shape from #5844 is reported (pnpm path stripped to a non-existent ../../ path)', () => {
  const missing = scan(`import { defaultIconProps } from '../../@iconify+utils@3.1.7/node_modules/@iconify/utils/lib/icon/defaults.js';`)
  assert.equal(missing.length, 1)
  assert.equal(missing[0].resolved, '/b/@iconify+utils@3.1.7/node_modules/@iconify/utils/lib/icon/defaults.js')
})

test('minified code: template literals with ${} and division do not derail the scan', () => {
  assert.deepEqual(importSpecifiers('const s=`a${b/2}c`;const d=e/f;import("./z.mjs")'), ['./z.mjs'])
})
