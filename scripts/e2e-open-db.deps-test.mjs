// e2e/open-db.cjs — the one way an e2e spec opens a fixture's sqlite file (#5789).
// A .deps-test because it needs @libsql/client (ci.yml runs scripts/*.deps-test.mjs
// after the install).
//   node --test scripts/e2e-open-db.deps-test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const E2E = join(ROOT, 'e2e')
const require = createRequire(import.meta.url)
const { openDb } = require('../e2e/open-db.cjs')

const LIBSQL = createRequire(join(E2E, 'package.json')).resolve('@libsql/client')
const { createClient } = require(LIBSQL)

function filesUnder(dir) {
  const out = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules') continue
    const p = join(dir, e.name)
    if (e.isDirectory()) out.push(...filesUnder(p))
    else if (e.isFile()) out.push(p)
  }
  return out
}

// covers: T2
test('#5789 createClient( appears in e2e/ only in open-db.cjs', () => {
  const hits = filesUnder(E2E)
    .filter(f => readFileSync(f, 'utf8').includes('createClient('))
    .map(f => f.slice(E2E.length + 1))
  assert.deepEqual(hits, ['open-db.cjs'])
})

// covers: T3
test('#5789 openDb waits for another process\'s write lock; a client without timeout fails at once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'e2e-open-db-'))
  mkdirSync(join(dir, '.data', 'db'), { recursive: true })
  const url = `file:${join(dir, '.data', 'db', 'sqlite.db')}`
  const setup = createClient({ url })
  await setup.execute('create table t (v text)')
  await setup.execute('insert into t (v) values (\'row\')')
  setup.close()

  // The lock has to be held by ANOTHER process: in one process the wait blocks Node, so
  // the lock would never be released.
  const holder = spawn(process.execPath, ['-e', `
    const { createClient } = require(${JSON.stringify(LIBSQL)})
    const db = createClient({ url: ${JSON.stringify(url)} })
    ;(async () => {
      await db.execute('BEGIN EXCLUSIVE')
      process.stdout.write('locked\\n')
      await new Promise(r => setTimeout(r, 1000))
      await db.execute('COMMIT')
      db.close()
    })()
  `], { stdio: ['ignore', 'pipe', 'inherit'] })
  try {
    await new Promise((resolve, reject) => {
      let buf = ''
      holder.stdout.on('data', (d) => {
        buf += d
        if (buf.includes('locked')) resolve()
      })
      holder.on('exit', code => reject(new Error(`lock holder exited early (${code})`)))
    })

    const plain = createClient({ url })
    try {
      await assert.rejects(plain.execute('select v from t'), err => /SQLITE_BUSY/.test(String(err?.code ?? err?.message)))
    } finally {
      plain.close()
    }

    const started = Date.now()
    const db = openDb(dir)
    try {
      const res = await db.execute('select v from t')
      assert.equal(res.rows[0].v, 'row')
      assert.ok(Date.now() - started >= 800, `read returned after ${Date.now() - started} ms — it did not wait for the lock`)
    } finally {
      db.close()
    }
  } finally {
    holder.kill()
    rmSync(dir, { recursive: true, force: true })
  }
})
