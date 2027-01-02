// Guard (#6087, epic #5436): Nuxt 5 stops filling in Nitro/h3 server helpers automatically, so a
// package's server code must import every one it calls (from `nuxt/server`, or `h3`). Each package
// whose server code has been moved over joins FINISHED; from then on a new un-imported call fails
// here, naming the file and the helper. A call is the name followed by `(` or `<` (`readBody<…>(`),
// matching packages/crouton-cli/lib/utils/server-imports.ts. Plain Node only: "Node checks" runs
// with no install (scripts/bare-node-imports.test.mjs).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs'
import { dirname, join, resolve, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** Packages whose server code imports its helpers itself. Each later ticket adds its package. */
export const FINISHED = [
  'crouton-i18n', 'crouton-core',
  // #6123
  'crouton-admin', 'crouton-ai', 'crouton-assets', 'crouton-catalog', 'crouton-events', 'crouton-flow', 'crouton-layout',
  // #6141
  'crouton-email', 'crouton-maps'
]

/** What `nuxt/server` 4.7.1 exports, plus the Nitro/h3 helpers it does not (ticket step 6). */
export const HELPERS = [
  // nuxt/server 4.7.1
  'clearSession', 'createError', 'defineEventHandler', 'defineHandler', 'deleteCookie', 'deriveSecret',
  'getCookie', 'getQuery', 'getRequestHeader', 'getRequestHeaders', 'getRequestHost', 'getRequestIP',
  'getRequestProtocol', 'getRequestURL', 'getRouteRules', 'getRouterParam', 'getRouterParams',
  'getSession', 'getValidatedQuery', 'handleCors', 'isNuxtError', 'matchRouteRules', 'parseCookies',
  'readBody', 'readValidatedBody', 'sendRedirect', 'serverFetch', 'setCookie', 'setResponseStatus',
  'updateSession', 'useAppConfig', 'useRuntimeConfig', 'useServerHooks', 'useSession',
  // not in nuxt/server
  'useNitroApp', 'defineNitroPlugin', 'useStorage', 'defineCachedEventHandler', 'defineCachedFunction',
  'setHeader', 'getHeader', 'setResponseHeader', 'sendStream', 'readMultipartFormData', 'eventHandler',
  'readRawBody', 'defineTask', 'useEvent', 'toWebRequest', 'getRequestPath', 'setHeaders',
  'setResponseHeaders', 'readFormData', 'defineWebSocketHandler'
]

const stripComments = src => src
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:\\])\/\/.*$/gm, '$1')

/** The helpers `src` calls without importing or declaring them, in HELPERS order. */
export function missingImports(src) {
  const code = stripComments(src)
  const known = new Set()
  for (const [, names] of code.matchAll(/\bimport\s+(?:type\s+)?(?:[\w$]+\s*,\s*)?\{([^}]*)\}\s*from\s*['"][^'"]+['"]/g)) {
    for (const part of names.split(',')) {
      const local = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/).pop()?.trim()
      if (local) known.add(local)
    }
  }
  for (const [, name] of code.matchAll(/\b(?:function\s*\*?|const|let|var)\s+([\w$]+)/g)) known.add(name)
  return HELPERS.filter(name => !known.has(name) && new RegExp(`(?<![.\\w$])${name}\\s*[(<]`).test(code))
}

function walk(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry)
    if (statSync(p).isDirectory()) { if (entry !== '__tests__' && entry !== 'node_modules') walk(p, out) }
    else if (entry.endsWith('.ts') && !entry.endsWith('.d.ts') && !entry.endsWith('.test.ts')) out.push(p)
  }
  return out
}

/** Every `file: helper` finding in one package's server code. */
export function scanPackage(pkg) {
  const base = join(root, 'packages', pkg)
  const dirs = [join(base, 'server')]
  const collections = join(base, 'collections')
  if (existsSync(collections)) {
    for (const c of readdirSync(collections)) dirs.push(join(collections, c, 'server'))
  }
  return dirs.flatMap(d => walk(d)).flatMap(file =>
    missingImports(readFileSync(file, 'utf8')).map(h => `${relative(root, file)}: ${h}`))
}

for (const pkg of FINISHED) {
  test(`${pkg}: server code imports every Nuxt/h3 helper it calls`, () => {
    assert.ok(existsSync(join(root, 'packages', pkg, 'server')), `packages/${pkg}/server not found`)
    const found = scanPackage(pkg)
    assert.deepEqual(found, [], `Import these from 'nuxt/server' (Nuxt 5 no longer auto-imports them):\n${found.join('\n')}`)
  })
}

test('a call with no import is reported', () => {
  assert.deepEqual(missingImports('export default defineEventHandler(async e => readBody(e))'),
    ['defineEventHandler', 'readBody'])
})

test('a typed call readBody<…>( with no import is reported', () => {
  assert.deepEqual(missingImports('const b = await readBody<{ a?: string }>(e)'), ['readBody'])
})

test('the same calls with an import from nuxt/server pass', () => {
  const src = "import { defineEventHandler, readBody } from 'nuxt/server'\n" +
    'export default defineEventHandler(async e => readBody<{ a?: string }>(e))'
  assert.deepEqual(missingImports(src), [])
})

test('an aliased import counts by its local name, from any module', () => {
  assert.deepEqual(missingImports("import { readBody as rb, getQuery } from 'h3'\nrb(e); getQuery(e)"), [])
  assert.deepEqual(missingImports("import { readBody as rb } from 'h3'\nreadBody(e)"), ['readBody'])
})

test('comments, member calls and local declarations do not count', () => {
  assert.deepEqual(missingImports('// readBody(e)\n/* getQuery(e) */\nconst u = "http://x" // createError(1)'), [])
  assert.deepEqual(missingImports('x.getQuery(e)'), [])
  assert.deepEqual(missingImports('function getQuery() {}\ngetQuery()'), [])
  assert.deepEqual(missingImports('const readBody = () => 1\nreadBody()'), [])
})
