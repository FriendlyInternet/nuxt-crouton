// stop-site.test.mjs — the block-new score job's stop step fails only when something really survives
// (#6134). Real process groups: `detached: true` calls setsid(), as the workflow's `setsid` start does.
// Run: node --test scripts/eval-golden/stop-site.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { groupAlive, portInUse, stopSite } from './stop-site.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const tmp = () => mkdtempSync(join(tmpdir(), 'eg-stop-site-'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** A free TCP port on 127.0.0.1. */
function freePort() {
  return new Promise((resolve) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)) })
  })
}

/** Poll until `fn()` is true (or give up after `ms`). */
async function until(fn, ms = 5000) {
  const end = Date.now() + ms
  while (Date.now() < end) { if (await fn()) return true; await sleep(50) }
  return false
}

/** A detached bash (its own session + group) running `script`; returns the child and a pgid file. */
function group(script) {
  const child = spawn('bash', ['-c', script], { detached: true, stdio: 'ignore' })
  const pgidFile = join(tmp(), 'site.pgid')
  writeFileSync(pgidFile, `${child.pid}\n`)
  return { child, pgidFile, pgid: child.pid }
}

const LISTEN = (port) => `node -e 'require("net").createServer().listen(${port}, "127.0.0.1")'`

// covers: T8
test('no pgid file → code 0, the site was never started', async () => {
  assert.deepEqual(await stopSite({ pgidFile: join(tmp(), 'absent'), port: await freePort() }), { code: 0, message: 'the site was never started' })
  const cli = spawnSync(process.execPath, [join(HERE, 'stop-site.mjs'), '--pgid-file', join(tmp(), 'absent'), '--port', '1'], { encoding: 'utf8' })
  assert.equal(cli.status, 0, cli.stderr)
  assert.equal(cli.stdout, 'the site was never started\n')
})

// covers: T8
test('a group that has already exited (the model crashed the site) → code 0', async () => {
  const { child, pgidFile, pgid } = group('exit 0')
  await new Promise((r) => child.once('exit', r))
  assert.ok(await until(() => !groupAlive(pgid)))
  const r = await stopSite({ pgidFile, port: await freePort() })
  assert.equal(r.code, 0, r.message)
})

// covers: T8
test('a real group with a listener on the port is killed: code 0, group gone, port free', async () => {
  const port = await freePort()
  const { pgidFile, pgid } = group(`sleep 300 & ${LISTEN(port)} & sleep 300`)
  assert.ok(await until(() => portInUse(port)), 'the listener never came up')
  const r = await stopSite({ pgidFile, port, graceMs: 3000 })
  assert.equal(r.code, 0, r.message)
  assert.match(r.message, new RegExp(`process group ${pgid} gone, port ${port} free`))
  assert.equal(groupAlive(pgid), false)
  assert.equal(await portInUse(port), false)
})

// covers: T8
test('a child that ignores SIGTERM is killed by SIGKILL: code 0', async () => {
  const { pgidFile, pgid } = group(`trap '' TERM; sleep 300 & wait; sleep 300`)
  await sleep(200)
  assert.equal(groupAlive(pgid), true)
  const started = Date.now()
  const r = await stopSite({ pgidFile, port: await freePort(), graceMs: 500 })
  assert.equal(r.code, 0, r.message)
  assert.equal(groupAlive(pgid), false)
  assert.ok(Date.now() - started >= 500, 'SIGKILL came only after the grace time')
})

// covers: T8
test('a port held by a process outside the group → code 1 naming the port', async () => {
  const port = await freePort()
  const outside = createServer().listen(port, '127.0.0.1')
  await new Promise((r) => outside.once('listening', r))
  try {
    const { pgidFile } = group('sleep 300')
    const r = await stopSite({ pgidFile, port, graceMs: 2000 })
    assert.equal(r.code, 1)
    assert.equal(r.message, `something is still running after the site was stopped: port ${port} in use`)
  } finally {
    outside.close()
  }
})
