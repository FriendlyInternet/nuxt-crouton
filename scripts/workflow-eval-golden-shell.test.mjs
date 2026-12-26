// A container job in eval-golden.yml must run its steps in bash (#5773).
//
// Inside a `container:` job with no `shell:`, GitHub runs `run:` steps as `sh -e {0}` — dash in the
// Playwright jammy image — and the `score` job's Score step uses bash arrays, which dash refuses
// (`Syntax error: "(" unexpected`). On the plain runner the default is bash, so only the container
// row broke. Dependency-free (no YAML parser), like workflow-eval-golden-isolation.test.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const text = readFileSync('.github/workflows/eval-golden.yml', 'utf8')

/** @returns {Record<string,string>} job id → its raw text (2-space job headers under `jobs:`). */
function jobs(src) {
  const out = {}
  let id = null
  const lines = src.split('\n')
  for (const line of lines.slice(lines.findIndex(l => /^jobs:\s*$/.test(l)) + 1)) {
    const h = line.match(/^  ([A-Za-z0-9_-]+):\s*$/)
    if (h) { id = h[1]; out[id] = ''; continue }
    if (id) out[id] += line + '\n'
  }
  return out
}

const hasRun = step => /^run:/.test(step) || /^(\s{8}|- )run:/m.test(step)
const stepBash = step => /^\s{8}shell: bash\s*$/m.test(step)

/** @returns {string[]} ids of container jobs whose run steps don't all run in bash. */
function containerJobsWithoutBash(src) {
  const bad = []
  for (const [id, body] of Object.entries(jobs(src))) {
    if (!/^    container:/m.test(body)) continue
    if (/\n    defaults:\n      run:\n        shell: bash\s*\n/.test('\n' + body)) continue
    const steps = body.split('\n      - ').slice(1)
    if (steps.filter(hasRun).every(stepBash)) continue
    bad.push(id)
  }
  return bad
}

// covers: T1
test('a copy without the bash default is refused, naming score', () => {
  const stripped = text.replace(/\n    defaults:\n      run:\n        shell: bash[^\n]*/, '')
  assert.notEqual(stripped, text, 'the defaults block was not found — the replace did nothing')
  assert.deepEqual(containerJobsWithoutBash(stripped), ['score'])
})

// covers: T2
test('the real eval-golden.yml has no container job without bash', () => {
  const bad = containerJobsWithoutBash(text)
  assert.deepEqual(bad, [], `container job(s) without bash: ${bad.join(', ')}`)
})

// covers: T3
test('an extra container job without bash is refused, naming it', () => {
  const extra = text.replace(/\n*$/, '\n') + '  extra:\n    runs-on: ubuntu-latest\n    container: node:22\n    steps:\n      - run: echo hi\n'
  assert.deepEqual(containerJobsWithoutBash(extra), ['extra'], 'container job(s) without bash: expected extra')
})
