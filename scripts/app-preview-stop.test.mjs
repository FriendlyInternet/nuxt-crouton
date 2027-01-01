// #6102 T3 — `pnpm preview <app> --check` must leave no process behind: the dev server runs
// in its own process group, and both the normal stop (stopGroup) and a hang-up / Ctrl-C /
// CI timeout (installStopHandlers) take the whole group down, grandchildren included.
// Real processes, no mocks. Run: node --test scripts/app-preview-stop.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import * as preview from './app-preview.mjs'

const MODULE = fileURLToPath(new URL('./app-preview.mjs', import.meta.url))

// A child that spawns a long-lived grandchild and prints `<child pid> <grandchild pid>`.
const DUMMY = `const { spawn } = require('node:child_process');
const g = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e3)'], { stdio: 'ignore' });
console.log(process.pid + ' ' + g.pid);
setInterval(() => {}, 1e3);`

const alive = (pid) => {
  try { process.kill(pid, 0); return true } catch (e) { return e.code !== 'ESRCH' }
}

async function gone(pids, ms = 5000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (pids.every(p => !alive(p))) return true
    await new Promise(r => setTimeout(r, 50))
  }
  return pids.every(p => !alive(p))
}

function firstLine(stream) {
  return new Promise((resolve) => {
    let buf = ''
    stream.on('data', (d) => {
      buf += d
      const i = buf.indexOf('\n')
      if (i >= 0) resolve(buf.slice(0, i).trim())
    })
  })
}

const cleanup = pids => pids.forEach((p) => { try { process.kill(p, 'SIGKILL') } catch { /* gone */ } })

test('#6102 T3a stopGroup stops a detached child and its grandchild', async () => {
  assert.equal(typeof preview.stopGroup, 'function', 'stopGroup is not exported')
  const child = spawn(process.execPath, ['-e', DUMMY], { detached: true, stdio: ['ignore', 'pipe', 'inherit'] })
  const pids = (await firstLine(child.stdout)).split(' ').map(Number)
  try {
    assert.ok(pids.every(alive), 'dummy did not start')
    await preview.stopGroup(child, { graceMs: 2000 })
    assert.ok(await gone(pids), `left alive: ${pids.filter(alive).join(', ')}`)
  } finally {
    cleanup(pids)
  }
})

test('#6102 T3b a hang-up to a parent with installStopHandlers leaves no process', async () => {
  assert.equal(typeof preview.installStopHandlers, 'function', 'installStopHandlers is not exported')
  const parentSrc = `import { spawn } from 'node:child_process'
import { installStopHandlers } from ${JSON.stringify(MODULE)}
const child = spawn(process.execPath, ['-e', ${JSON.stringify(DUMMY)}], { detached: true, stdio: ['ignore', 'pipe', 'inherit'] })
installStopHandlers(child)
child.stdout.once('data', d => console.log(process.pid + ' ' + String(d).trim()))
setInterval(() => {}, 1e3)`
  const parent = spawn(process.execPath, ['--input-type=module', '-e', parentSrc], { stdio: ['ignore', 'pipe', 'inherit'] })
  const pids = (await firstLine(parent.stdout)).split(' ').map(Number)
  try {
    assert.equal(pids.length, 3)
    assert.ok(pids.every(alive), 'parent/child/grandchild did not start')
    parent.kill('SIGHUP')
    assert.ok(await gone(pids), `left alive: ${pids.filter(alive).join(', ')}`)
  } finally {
    cleanup(pids)
  }
})
