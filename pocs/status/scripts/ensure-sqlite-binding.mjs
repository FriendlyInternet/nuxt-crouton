// The status tests run real better-auth on in-memory SQLite (#4715, via crouton-auth's
// mcp-oauth harness). An `--ignore-scripts` install (CI) skips better-sqlite3's native
// build, so open it once and rebuild only when the binding is missing.
import { createRequire } from 'node:module'
import { execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const req = createRequire(new URL('../../../packages/crouton-auth/package.json', import.meta.url))

try {
  const Database = req('better-sqlite3')
  new Database(':memory:').close()
}
catch {
  console.log('better-sqlite3 binding missing — rebuilding it')
  execSync('pnpm rebuild better-sqlite3', { cwd: root, stdio: 'inherit' })
}
