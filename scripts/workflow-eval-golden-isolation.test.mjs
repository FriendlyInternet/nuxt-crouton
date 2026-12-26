// The model in eval-golden.yml must never share a job with a write token, and the verdict must come
// from a job that runs no model (#5758, the same rule as workflow-model-isolation.test.mjs, #3068).
//
// The `work` job runs `pi --print --approve`, which gives the model a shell: it can rewrite any file
// in its checkout. So that job holds no write scope, no token and no saved git credentials, and runs
// on the plain runner (no container: Claude Code refuses bypassPermissions as root). `score` and
// `summary` — the jobs that decide PASS — run no model and see no model secret.
// Dependency-free (no YAML parser), like workflow-model-isolation.test.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const text = readFileSync('.github/workflows/eval-golden.yml', 'utf8')

/** @returns {Record<string,string>} job id → its raw text (2-space job headers under `jobs:`). */
function jobs() {
  const out = {}
  let id = null
  const lines = text.split('\n')
  for (const line of lines.slice(lines.findIndex(l => /^jobs:\s*$/.test(l)) + 1)) {
    const h = line.match(/^  ([A-Za-z0-9_-]+):\s*$/)
    if (h) { id = h[1]; out[id] = ''; continue }
    if (id) out[id] += line + '\n'
  }
  return out
}

const all = jobs()
const runsModel = body => /\bpi --print\b/.test(body)
const checkouts = body => body.match(/actions\/checkout@[\s\S]*?(?=\n      - |\n\S|$)/g) || []

test('the four jobs exist and exactly one runs the model', () => {
  assert.deepEqual(Object.keys(all), ['plan', 'work', 'score', 'summary'])
  assert.deepEqual(Object.entries(all).filter(([, b]) => runsModel(b)).map(([id]) => id), ['work'])
})

test('manual only, read-only at the top', () => {
  const on = text.slice(text.indexOf('\non:'), text.indexOf('\npermissions:'))
  assert.match(on, /workflow_dispatch:/)
  assert.doesNotMatch(on, /\n  (schedule|push|pull_request|issues|issue_comment|workflow_run):/)
  assert.match(text, /\npermissions:\n  contents: read\n/)
  assert.doesNotMatch(text, /:\s*write\b/)
})

test('the model job holds no write token, keeps no git credentials and runs in no container', () => {
  const body = all.work
  assert.doesNotMatch(body, /:\s*write\b/, 'work has a write permission')
  assert.doesNotMatch(body, /create-github-app-token|GH_TOKEN|GITHUB_TOKEN|app-token|github\.token/, 'work can reach a token')
  assert.match(body, /\n    permissions:\n      contents: read\n/)
  assert.doesNotMatch(body, /\n    container:/, 'work runs in a container')
  const cs = checkouts(body)
  assert.ok(cs.length > 0, 'work has no checkout?')
  for (const c of cs) assert.match(c, /persist-credentials:\s*false/, 'work checkout keeps credentials')
})

test('score and summary run no model and see no model secret', () => {
  for (const id of ['score', 'summary', 'plan']) {
    const body = all[id]
    assert.ok(!runsModel(body), `${id} runs a model`)
    assert.doesNotMatch(body, /setup-pi|CLAUDE_CODE_OAUTH_TOKEN|secrets\./, `${id} touches the model or a secret`)
    for (const c of checkouts(body)) assert.match(c, /persist-credentials:\s*false/, `${id} checkout keeps credentials`)
  }
})

test('the verdict comes from run.mjs in score, never from the work job', () => {
  assert.match(all.score, /scripts\/eval-golden\/run\.mjs --task "\$TASK" --dry-run/)
  assert.doesNotMatch(all.work, /eval-golden\/run\.mjs/)
  assert.match(all.score, /needs: \[plan, work\]/)
  assert.match(all.summary, /dispatch\.mjs summary/)
})
