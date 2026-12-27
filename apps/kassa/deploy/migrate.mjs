// Venue-bundle migrator (#5844). Shipped as `output/server/migrate.mjs` and run
// by the installer's systemd unit (ExecStartPre) before the server starts.
//
// NuxtHub applies migrations only at BUILD time, to the build machine's DB. This
// applies the bundled `db/migrations/sqlite/*.sql` to the box's own database,
// using NuxtHub's `_hub_migrations` table and names (file name without `.sql`),
// so a database made by a normal build continues without repeating anything.
//
// Each file goes through `client.migrate()`: it turns foreign keys OFF outside
// the transaction and rolls back on error. Never hand-write BEGIN/COMMIT — a
// `PRAGMA foreign_keys=OFF` inside a transaction is a no-op, and a table rebuild
// would then cascade-delete linked rows.
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient } from '@libsql/client'

const here = dirname(fileURLToPath(import.meta.url))

export async function migrate(dir = join(here, 'db/migrations/sqlite'), url = 'file:.data/db/sqlite.db') {
  if (url.startsWith('file:')) mkdirSync(dirname(resolve(url.slice(5))), { recursive: true })
  const client = createClient({ url })
  try {
    await client.execute('CREATE TABLE IF NOT EXISTS _hub_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)')
    const done = new Set((await client.execute('SELECT name FROM _hub_migrations')).rows.map(r => r.name))
    const files = readdirSync(dir).filter(f => f.endsWith('.sql')).sort()
    let applied = 0
    for (const file of files) {
      const name = file.slice(0, -4)
      if (done.has(name)) continue
      const stmts = readFileSync(join(dir, file), 'utf8')
        .split('--> statement-breakpoint').map(s => s.trim()).filter(Boolean)
      stmts.push({ sql: 'INSERT INTO _hub_migrations (name) VALUES (?)', args: [name] })
      try {
        await client.migrate(stmts)
      } catch (error) {
        console.error(`migration ${file} failed: ${error?.message ?? error}`)
        return { applied, error }
      }
      applied++
    }
    return { applied }
  } finally {
    client.close()
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [dir, url] = process.argv.slice(2)
  const result = await migrate(dir || undefined, url || undefined)
  console.log(`applied ${result.applied}`)
  if (result.error) process.exit(1)
}
