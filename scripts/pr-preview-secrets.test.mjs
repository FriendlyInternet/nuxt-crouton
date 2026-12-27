import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, chmodSync, existsSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decideAuthSecret } from './lib/pr-preview-secrets.mjs'

const CLI = join(dirname(fileURLToPath(import.meta.url)), 'pr-preview-secrets.mjs')

// T1
test('decideAuthSecret: present / generate / generate on missing Worker / skip on auth error', () => {
  assert.equal(decideAuthSecret({ ok: true, stdout: '[{"name":"BETTER_AUTH_SECRET","type":"secret_text"}]' }), 'present')
  assert.equal(decideAuthSecret({ ok: true, stdout: '[]' }), 'generate')
  assert.equal(decideAuthSecret({ ok: false, stderr: 'This Worker does not exist on your account. [code: 10007]' }), 'generate')
  assert.equal(decideAuthSecret({ ok: false, stderr: 'Authentication error [code: 10000]' }), 'skip')
})

/** Run the CLI with a fake `npx` that prints canned output and exits with `code`. */
function runCli({ stdout = '', stderr = '', code = 0, collab }) {
  const dir = mkdtempSync(join(tmpdir(), 'pr-preview-secrets-'))
  // RUNNER_TEMP always points at a fresh dir, so a real runner's collab file never leaks in (#5868)
  const runnerTemp = mkdtempSync(join(tmpdir(), 'pr-preview-runner-temp-'))
  if (collab !== undefined) writeFileSync(join(runnerTemp, 'collab-token-secret'), `${collab}\n`)
  writeFileSync(join(dir, 'out.txt'), stdout)
  writeFileSync(join(dir, 'err.txt'), stderr)
  writeFileSync(join(dir, 'npx'), `#!/bin/sh\ncat "${join(dir, 'out.txt')}"\ncat "${join(dir, 'err.txt')}" >&2\nexit ${code}\n`)
  chmodSync(join(dir, 'npx'), 0o755)
  const outFile = join(dir, 'secrets.json')
  const res = spawnSync(process.execPath, [CLI, 'wrangler.json', outFile], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, RUNNER_TEMP: runnerTemp },
  })
  return { res, outFile }
}

// T2
test('CLI on a first preview writes a 0600 secrets file and prints only its path', () => {
  const { res, outFile } = runCli({ stderr: 'This Worker does not exist on your account [code: 10007]', code: 1 })
  assert.equal(res.status, 0)
  assert.equal(res.stdout, `${outFile}\n`)
  const json = JSON.parse(readFileSync(outFile, 'utf8'))
  assert.deepEqual(Object.keys(json), ['BETTER_AUTH_SECRET'])
  assert.match(json.BETTER_AUTH_SECRET, /^[0-9a-f]{64}$/)
  assert.equal(statSync(outFile).mode & 0o777, 0o600)
  assert.ok(!res.stdout.includes(json.BETTER_AUTH_SECRET))
  assert.ok(!res.stderr.includes(json.BETTER_AUTH_SECRET))
  assert.match(res.stderr, /first deploy carries a new BETTER_AUTH_SECRET/)
})

// T3
test('CLI when the secret already exists: empty stdout, no file', () => {
  const { res, outFile } = runCli({ stdout: '[{"name":"BETTER_AUTH_SECRET","type":"secret_text"}]' })
  assert.equal(res.status, 0)
  assert.equal(res.stdout, '')
  assert.equal(existsSync(outFile), false)
})

test('CLI when the list fails with an auth error: empty stdout, no file, a warning', () => {
  const { res, outFile } = runCli({ stderr: 'Authentication error [code: 10000]', code: 1 })
  assert.equal(res.status, 0)
  assert.equal(res.stdout, '')
  assert.equal(existsSync(outFile), false)
  assert.ok(res.stderr.startsWith('::warning::pr-preview-secrets:'))
})

// covers: T5 (#5868)
test('CLI on a first collab preview also sends COLLAB_TOKEN_SECRET, never printing it', () => {
  const { res, outFile } = runCli({ stderr: 'This Worker does not exist on your account [code: 10007]', code: 1, collab: 'abc123collab' })
  assert.equal(res.status, 0)
  assert.equal(res.stdout, `${outFile}\n`)
  const json = JSON.parse(readFileSync(outFile, 'utf8'))
  assert.deepEqual(Object.keys(json), ['BETTER_AUTH_SECRET', 'COLLAB_TOKEN_SECRET'])
  assert.equal(json.COLLAB_TOKEN_SECRET, 'abc123collab')
  assert.equal(statSync(outFile).mode & 0o777, 0o600)
  for (const v of [json.BETTER_AUTH_SECRET, json.COLLAB_TOKEN_SECRET]) {
    assert.ok(!res.stdout.includes(v))
    assert.ok(!res.stderr.includes(v))
  }
  assert.match(res.stderr, /COLLAB_TOKEN_SECRET/)
})

// covers: T5 (#5868)
test('CLI with no collab file sends only BETTER_AUTH_SECRET; present + collab file → no file', () => {
  const first = runCli({ stderr: 'This Worker does not exist on your account [code: 10007]', code: 1 })
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(first.outFile, 'utf8'))), ['BETTER_AUTH_SECRET'])
  const present = runCli({ stdout: '[{"name":"BETTER_AUTH_SECRET","type":"secret_text"}]', collab: 'abc123collab' })
  assert.equal(present.res.stdout, '')
  assert.equal(existsSync(present.outFile), false)
})

test('CLI usage error exits 2', () => {
  const res = spawnSync(process.execPath, [CLI], { encoding: 'utf8' })
  assert.equal(res.status, 2)
})
