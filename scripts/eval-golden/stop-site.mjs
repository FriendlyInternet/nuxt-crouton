#!/usr/bin/env node
// stop-site.mjs — stop the test site of the `block-new` score job and prove nothing is left (#6134).
//
//   node "$RUNNER_TEMP/sc/stop-site.mjs" --pgid-file "$RUNNER_TEMP/site.pgid" --port 3000
//
// The site runs the model's app.config.ts, so it was started under `setsid` (its own process group)
// and this runs from the copy in $RUNNER_TEMP/sc/ (node built-ins only). It sends SIGTERM to the whole
// group, waits, then SIGKILL, and then checks the group is gone and nothing answers on the port.
//   no pgid file              → 0, "the site was never started" (a compile error, or no block file)
//   the group already gone    → not an error (the model's code may have crashed the site)
//   anything still alive      → 1, "something is still running after the site was stopped: …"
// Only that last case turns the step red; `Score` has no always(), so it then does not run.
import { existsSync, readFileSync } from 'node:fs'
import { connect } from 'node:net'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** True while any process of the group exists. */
export function groupAlive(pgid) {
  try {
    process.kill(-pgid, 0)
    return true
  } catch (e) {
    return e.code !== 'ESRCH'
  }
}

function signalGroup(pgid, sig) {
  try { process.kill(-pgid, sig) } catch (e) { if (e.code !== 'ESRCH') throw e }
}

async function waitGone(pgid, ms) {
  const end = Date.now() + ms
  while (groupAlive(pgid) && Date.now() < end) await sleep(100)
  return !groupAlive(pgid)
}

/** True when something accepts a TCP connection on 127.0.0.1:<port>. */
export function portInUse(port, timeoutMs = 2000) {
  return new Promise((resolve) => {
    const s = connect({ host: '127.0.0.1', port })
    const done = (v) => { s.destroy(); resolve(v) }
    s.setTimeout(timeoutMs, () => done(false))
    s.once('connect', () => done(true))
    s.once('error', () => done(false))
  })
}

export async function stopSite({ pgidFile, port, graceMs = 10000, killWaitMs = 2000 }) {
  if (!pgidFile || !existsSync(pgidFile)) return { code: 0, message: 'the site was never started' }
  const pgid = Number(readFileSync(pgidFile, 'utf8').trim())
  if (!Number.isInteger(pgid) || pgid <= 1) return { code: 1, message: `the pgid file holds no process group: ${pgidFile}` }
  signalGroup(pgid, 'SIGTERM')
  if (!(await waitGone(pgid, graceMs))) {
    signalGroup(pgid, 'SIGKILL')
    await waitGone(pgid, killWaitMs)
  }
  const left = []
  if (groupAlive(pgid)) left.push('group alive')
  if (port && (await portInUse(Number(port)))) left.push(`port ${port} in use`)
  if (left.length) return { code: 1, message: `something is still running after the site was stopped: ${left.join(', ')}` }
  return { code: 0, message: `the site was stopped (process group ${pgid} gone${port ? `, port ${port} free` : ''})` }
}

export async function main(argv) {
  const { values } = parseArgs({ args: argv, options: { 'pgid-file': { type: 'string' }, port: { type: 'string' } }, strict: false })
  const pgidFile = typeof values['pgid-file'] === 'string' ? values['pgid-file'] : undefined
  if (!pgidFile) { console.error('usage: stop-site.mjs --pgid-file <file> [--port <n>]'); return 1 }
  const r = await stopSite({ pgidFile, port: typeof values.port === 'string' ? values.port : undefined })
  console.log(r.message)
  return r.code
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) process.exit(await main(process.argv.slice(2)))
