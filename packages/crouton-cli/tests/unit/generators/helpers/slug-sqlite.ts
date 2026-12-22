// #5356 — shared loader for the slug-fill runtime suites. Writes the GENERATED schema.ts +
// queries.ts (and, on request, the generated POST/PATCH handlers) for an opted-in `walks`
// collection under tests/.tmp-slug-fill-*/ (never collected, see vitest.config.ts) so drizzle-orm,
// zod and @fyit/crouton-core resolve for real. Only the imports a test cannot satisfy are rewritten:
// `~~/server/db/schema` → a stub `user` table; the crouton-auth helpers → a stub; `nuxt/server`
// (#5578) → a stub forwarding to the globals installHandlerGlobals sets; the handlers' `../../../../database/*` → the files written next to them.
// Same approach as slug-lookup-runtime.test.ts.
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { generateQueries } from '../../../../lib/generators/database-queries.ts'
import { generateSchema } from '../../../../lib/generators/database-schema.ts'
import { generatePostEndpoint, generatePatchEndpoint } from '../../../../lib/generators/api-endpoints.ts'
import { buildFieldsSchema } from '../../../../lib/generate-collection.ts'

// One folder per suite, so two suites running at once never delete each other's files
export function suiteRoot(tag: string): string {
  return join(import.meta.dirname, '..', '..', '..', `.tmp-slug-fill-${tag}-${process.pid}`)
}

export interface CollectionOpts {
  access?: Record<string, string>
  // the title field (display.title); default 'title'
  titleField?: string
  // false → `slug` is NOT translatable (an opted-out collection)
  optIn?: boolean
}

function slugConfig(opts: CollectionOpts): any {
  const title = opts.titleField ?? 'title'
  const translatable = [title, ...(opts.optIn === false ? [] : ['slug']), 'summary']
  return { locales: ['en', 'fr'], defaultLocale: 'en', translations: { collections: { walks: translatable } } }
}

function field(name: string, translatable: boolean) {
  return { name, type: 'string', zod: 'z.string()', default: "''", tsType: 'string', meta: translatable ? { translatable: true } : {} }
}

export function collectionData(opts: CollectionOpts = {}) {
  const title = opts.titleField ?? 'title'
  const config = slugConfig(opts)
  const fields = [
    field(title, true),
    field('slug', opts.optIn !== false),
    field('summary', true),
    field('region', false),
  ]
  const cases = { plural: 'walks', pascalCasePlural: 'Walks' }
  const schemaArgs = { fields: fields as any, config, hierarchy: { enabled: false } as any, cases, layerCamelCase: 'content' }
  return {
    config,
    data: {
      singular: 'walk',
      plural: 'walks',
      camelCase: 'walk',
      camelCasePlural: 'walks',
      pascalCase: 'Walk',
      pascalCasePlural: 'Walks',
      layer: 'content',
      layerPascalCase: 'Content',
      layerCamelCase: 'content',
      originalCollectionName: 'walks',
      fields,
      hierarchy: null,
      sortable: null,
      display: opts.titleField ? { title: opts.titleField } : null,
      serverFieldsSchema: buildFieldsSchema({ ...schemaArgs, mode: 'server' }),
      patchFieldsSchema: buildFieldsSchema({ ...schemaArgs, mode: 'server-patch' }),
      ...(opts.access ? { collectionConfig: { access: opts.access } } : {}),
    } as Record<string, any>,
  }
}

const USER_STUB = `import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
export const user = sqliteTable('user', { id: text('id').primaryKey(), name: text('name'), email: text('email'), image: text('image') })
`

// The signed-in caller comes from globalThis.__slugCaller ({ teamId, userId }), set by the test
const AUTH_STUB = `export async function resolveTeamAndCheckMembership() {
  const c = (globalThis as any).__slugCaller
  return { team: { id: c.teamId }, user: { id: c.userId } }
}
export async function requireCan() { return resolveTeamAndCheckMembership() }
export async function can() { return true }
`

// `nuxt/server` (#5578): forwards to the globals installHandlerGlobals sets, read at call time
const SERVER_STUB = `const g = globalThis as any
export const defineEventHandler = (...a: any[]) => g.defineEventHandler(...a)
export const readValidatedBody = (...a: any[]) => g.readValidatedBody(...a)
export const getRouterParams = (...a: any[]) => g.getRouterParams(...a)
export const createError = (...a: any[]) => g.createError(...a)
export const useServerHooks = () => ({ callHook: async () => {} })
`

export const DDL = `
CREATE TABLE user (id text PRIMARY KEY, name text, email text, image text);
CREATE TABLE content_walks (
  id text PRIMARY KEY, teamId text NOT NULL, owner text NOT NULL, title text, name text, slug text, summary text,
  region text, translations text,
  createdAt integer NOT NULL, updatedAt integer NOT NULL, createdBy text NOT NULL, updatedBy text NOT NULL
);
INSERT INTO user (id, name, email) VALUES ('u-a', 'A', 'a@x'), ('u-b', 'B', 'b@x');
`

export type Mod = { schema: any, queries: any, post?: any, patch?: any, postSrc: string, patchSrc: string }

function rewriteHandler(src: string): string {
  return src
    .replaceAll(`'../../../../database/queries'`, `'./queries'`)
    .replaceAll(`'../../../../database/schema'`, `'./schema'`)
    .replaceAll(`'@fyit/crouton-auth/server/utils/team-auth'`, `'./auth-stub'`)
    .replaceAll(`'@fyit/crouton-auth/server/utils/team'`, `'./auth-stub'`)
    .replaceAll(`'nuxt/server'`, `'./server-stub'`)
}

// Write one generated file and import it back
async function writeAndImport(dir: string, file: string, src: string): Promise<any> {
  writeFileSync(join(dir, file), src)
  return import(pathToFileURL(join(dir, file)).href)
}

// The generated sources of one collection (queries only for an opted-in one — an opted-out
// collection is only inspected as source, never run)
function generateSources(opts: CollectionOpts) {
  const { data, config } = collectionData(opts)
  return {
    schemaSrc: generateSchema(data, 'sqlite', config),
    queriesSrc: opts.optIn === false ? '' : generateQueries(data, config).replace(`'~~/server/db/schema'`, `'./user-stub'`).replace(`'nuxt/server'`, `'./server-stub'`),
    postSrc: generatePostEndpoint(data, config),
    patchSrc: generatePatchEndpoint(data, config),
  }
}

export async function loadCollection(root: string, name: string, opts: CollectionOpts = {}, withHandlers = false): Promise<Mod> {
  const dir = join(root, name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'user-stub.ts'), USER_STUB)
  writeFileSync(join(dir, 'auth-stub.ts'), AUTH_STUB)
  writeFileSync(join(dir, 'server-stub.ts'), SERVER_STUB)
  const { schemaSrc, queriesSrc, postSrc, patchSrc } = generateSources(opts)
  const mod: Mod = { schema: await writeAndImport(dir, 'schema.ts', schemaSrc), queries: null, postSrc, patchSrc }
  if (!queriesSrc) return mod
  mod.queries = await writeAndImport(dir, 'queries.ts', queriesSrc)
  if (!withHandlers) return mod
  mod.post = (await writeAndImport(dir, 'post.ts', rewriteHandler(postSrc))).default
  mod.patch = (await writeAndImport(dir, 'patch.ts', rewriteHandler(patchSrc))).default
  return mod
}

// The Nitro/h3 auto-imports the generated handlers use, as plain functions over a fake event
// ({ body, params }). readValidatedBody runs the handler's own zod parse, like h3 does.
export function installHandlerGlobals() {
  const g = globalThis as any
  g.defineEventHandler = (fn: any) => fn
  g.readValidatedBody = async (event: any, parse: (b: unknown) => unknown) => parse(event.body)
  g.useServerTiming = () => ({ start: () => ({ end() {} }) })
  g.getRouterParams = (event: any) => event.params ?? {}
  g.createError = (o: any) => Object.assign(new Error(o.statusText), o)
}

export function removeGlobals() {
  for (const k of ['useDB', 'defineEventHandler', 'readValidatedBody', 'useServerTiming', 'getRouterParams', 'createError', '__slugCaller']) {
    delete (globalThis as any)[k]
  }
}

export function freshDb(): Database.Database {
  const sqlite = new Database(':memory:')
  sqlite.exec(DDL)
  const db = drizzle(sqlite)
  ;(globalThis as any).useDB = () => db
  return sqlite
}

// Insert through drizzle + the generated table, so createdAt comes from the schema's default
export function insert(mod: Mod, row: Record<string, any>) {
  const db = (globalThis as any).useDB()
  db.insert(mod.schema.contentWalks).values({
    teamId: 't1', owner: 'u-a', createdBy: 'u-a', updatedBy: 'u-a', ...row,
  }).run()
}

export function cleanup(root: string) {
  rmSync(root, { recursive: true, force: true })
  removeGlobals()
}
