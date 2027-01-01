// Shared harness for the product route/query tests: an in-memory SQLite with the
// `user` and `catalog_products` tables, and the request the handlers read.
// Set up the way packages/crouton-bookings/test/booking-authz.test.ts does.
// The handlers import their helpers from `nuxt/server` (#6123); a test file mocks that
// module with `vi.mock('nuxt/server', async orig => (await import('./setup-db')).nuxtServerModule(orig))`.
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'

export function createTestDb() {
  const client = new Database(':memory:')
  client.exec(`
CREATE TABLE user (id text primary key, name text, email text, image text);
CREATE TABLE catalog_products (id text primary key, teamId text not null, owner text, "order" integer, title text not null, description text, active integer, translations text, createdAt integer, updatedAt integer, createdBy text, updatedBy text);
INSERT INTO user VALUES ('u1','Me','me@x',null);
`)
  return { client, db: drizzle(client) as any }
}

export interface RequestState {
  params: Record<string, string>
  body: any
  query: Record<string, string>
}

/** Listeners the `useServerHooks().callHook` stand-in runs, in order. Tests fill and clear it. */
export const listeners: Array<(p: any) => any> = []

const current: { req: RequestState } = { req: { params: {}, body: undefined, query: {} } }

/**
 * The real `nuxt/server` with only what the tests steer replaced: the request (params,
 * query, body) comes from the `req` given to installGlobals, and the hooks run `listeners`.
 */
export async function nuxtServerModule(orig: () => Promise<typeof import('nuxt/server')>) {
  return {
    ...(await orig()),
    useServerHooks: () => ({ callHook: async (_name: string, p: any) => { for (const fn of listeners) await fn(p) } }),
    getRouterParam: (_e: any, k: string) => current.req.params[k],
    getRouterParams: () => current.req.params,
    getQuery: () => current.req.query,
    readBody: async () => current.req.body,
    readValidatedBody: async (_e: any, parse: any) => parse(current.req.body)
  }
}

/** `useDB` is still a global (the package's own helper, auto-imported); the request feeds nuxtServerModule. */
export function installGlobals(db: any, req: RequestState) {
  const g = globalThis as any
  g.useDB = () => db
  current.req = req
}
