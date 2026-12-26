/**
 * openDb — the one way an e2e spec opens a fixture's local sqlite file (#5789).
 *
 * The dev server writes the same file (journal mode delete), so a reader can hit its
 * write lock. A libsql client without `timeout` waits 0 ms and throws SQLITE_BUSY at
 * once, which ends an expect.poll on the first try. This client waits for the lock
 * instead (default 10 s). `@libsql/client` is resolved from the fixture first (like the
 * app does), then from here. Kept CommonJS so Playwright specs and node:test can both
 * load it.
 */
const { createRequire } = require('node:module')
const { join } = require('node:path')

/**
 * @param {string} fixtureDir  the fixture's root (holds package.json and .data/db/sqlite.db)
 * @param {{ timeout?: number }} [options]  ms to wait for a write lock (default 10000)
 * @returns {any} a libsql client; close it when done
 */
function openDb(fixtureDir, { timeout = 10000 } = {}) {
  let mod
  try {
    mod = createRequire(join(fixtureDir, 'package.json'))('@libsql/client')
  } catch {
    mod = createRequire(__filename)('@libsql/client')
  }
  return mod.createClient({ url: `file:${join(fixtureDir, '.data', 'db', 'sqlite.db')}`, timeout })
}

module.exports = { openDb }
