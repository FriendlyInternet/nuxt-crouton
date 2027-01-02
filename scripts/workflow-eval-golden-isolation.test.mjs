// The model in eval-golden.yml must never share a job with a write token, and the verdict must come
// from a job that runs no model (#5758, the same rule as workflow-model-isolation.test.mjs, #3068).
//
// The model's job runs `pi --print --approve`, which gives the model a shell: it can rewrite any file
// in its checkout and read anything on the runner, its memory included. So that job lives in its own
// file, eval-golden-work.yml, which accepts exactly ONE secret (MODEL_KEY) picked by the caller from
// the candidate (#5838); it holds no write scope, no token and no saved git credentials, and runs on
// the plain runner (no container: Claude Code refuses bypassPermissions as root). Nothing it produces
// is uploaded unless the assert step found no key value in it. `score` and `summary` — the jobs that
// decide PASS — run no model and see no model secret.
// Dependency-free (no YAML parser), like workflow-model-isolation.test.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PROVIDER_KEYS } from './eval-golden/candidates.mjs'
import { GOLDEN_TASKS, filesOf } from './eval-golden/tasks.mjs'

const text = readFileSync('.github/workflows/eval-golden.yml', 'utf8')
const workText = readFileSync('.github/workflows/eval-golden-work.yml', 'utf8')
const WORK_FILE = './.github/workflows/eval-golden-work.yml'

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

/** Steps of one job body (6-space `- ` step starts). */
const stepsOf = body => body.split(/\n(?=      - )/).slice(1)
const nameOf = step => (step.match(/^\s*- name:\s*(.+?)\s*$/m) || [])[1] || ''
const ifOf = step => ((step.match(/^\s*if:\s*(.+?)\s*$/m) || [])[1] || '')
/** Non-comment lines only, so a comment that names a secret is not a reference. */
const code = src => src.split('\n').filter(l => !/^\s*#/.test(l)).join('\n')

const all = jobs(text)
const work = jobs(workText)
const runsModel = body => /\bpi --print\b/.test(body)
const checkouts = body => body.match(/actions\/checkout@[\s\S]*?(?=\n      - |\n\S|$)/g) || []

// covers: T3
test('the four jobs exist; work calls eval-golden-work.yml, the only file that runs the model', () => {
  assert.deepEqual(Object.keys(all), ['plan', 'work', 'score', 'summary'])
  assert.match(all.work, new RegExp(`\\n    uses: ${WORK_FILE.replace(/[./]/g, '\\$&')}\\n`))
  assert.doesNotMatch(all.work, /\n    (steps|runs-on|env|container):/, 'a calling job has no steps of its own')
  assert.deepEqual(Object.entries(all).filter(([, b]) => runsModel(b)).map(([id]) => id), [])
  assert.deepEqual(Object.keys(work), ['work'])
  assert.ok(runsModel(work.work), 'eval-golden-work.yml runs pi --print')
  assert.equal((code(text + workText).match(/\bpi --print\b/g) || []).length, 1, 'exactly one pi --print across the two files')
})

test('manual only, read-only at the top', () => {
  const on = text.slice(text.indexOf('\non:'), text.indexOf('\npermissions:'))
  assert.match(on, /workflow_dispatch:/)
  assert.doesNotMatch(on, /\n  (schedule|push|pull_request|issues|issue_comment|workflow_run):/)
  assert.match(text, /\npermissions:\n  contents: read\n/)
  assert.doesNotMatch(text, /:\s*write\b/)
})

// covers: T3
test('eval-golden-work.yml is only ever called, read-only, and declares exactly one secret', () => {
  const on = workText.slice(workText.indexOf('\non:'), workText.indexOf('\npermissions:'))
  assert.match(on, /\n  workflow_call:\n/)
  assert.doesNotMatch(on, /\n  (workflow_dispatch|schedule|push|pull_request|pull_request_target|issues|issue_comment|workflow_run):/)
  assert.match(workText, /\npermissions:\n  contents: read\n/)
  assert.doesNotMatch(workText, /:\s*write\b/)
  const secrets = on.match(/\n {4}secrets:\n((?: {6,}.*\n?)+)/)
  assert.ok(secrets, 'no secrets block under workflow_call')
  assert.deepEqual(secrets[1].match(/^ {6}[A-Za-z0-9_]+(?=:)/gm).map(s => s.trim()), ['MODEL_KEY'])
  assert.match(secrets[1], /required: false/)
})

// covers: T3
test('no secret name other than MODEL_KEY in the model file, and no secrets: inherit anywhere', () => {
  const names = [...new Set((code(workText).match(/secrets\.([A-Za-z0-9_]+)/g) || []).map(s => s.slice(8)))]
  assert.deepEqual(names, ['MODEL_KEY'])
  assert.doesNotMatch(code(workText), /secrets\[/)
  for (const t of [text, workText]) assert.doesNotMatch(t, /secrets:\s*inherit/)
})

// covers: T2 — the caller sends exactly the PROVIDER_KEYS secrets, each guarded by its own name (#5838, #5866)
test("the caller's only secret is the candidate's key, never sent to a skipped run", () => {
  const m = all.work.match(/\n    secrets:\n      MODEL_KEY: \$\{\{ (.+) \}\}\n/)
  assert.ok(m, 'work passes MODEL_KEY')
  const expr = m[1]
  assert.ok(expr.startsWith('!inputs.skip_model &&'), `a skipped run must get no key: ${expr}`)
  assert.ok(expr.endsWith("|| ''"), `the expression must fall back to '': ${expr}`)
  const refs = [...expr.matchAll(/secrets\.([A-Z0-9_]+)/g)]
  for (const r of refs) {
    const before = expr.slice(0, r.index)
    assert.ok(before.endsWith(`needs.plan.outputs.key == '${r[1]}' && `), `secrets.${r[1]} is not guarded by its own name`)
  }
  assert.deepEqual(refs.map(r => r[1]).sort(), Object.values(PROVIDER_KEYS).sort(), 'the caller sends exactly the PROVIDER_KEYS secrets')
  const allRefs = code(all.work).match(/secrets\.[A-Za-z0-9_]+/g) || []
  assert.equal(allRefs.length, refs.length, 'no secret outside the MODEL_KEY line')
  // and the plan job hands over the key's NAME from candidates.mjs
  assert.match(all.plan, /\n      key: \$\{\{ steps\.model\.outputs\.key \}\}\n/)
  assert.match(all.plan, /\n      provider: \$\{\{ steps\.model\.outputs\.provider \}\}\n/)
  for (const k of ['task', 'run', 'candidate', 'skip_model', 'provider', 'model', 'key']) {
    assert.match(all.work, new RegExp(`\\n      ${k}: \\$\\{\\{ `), `work does not pass ${k}`)
  }
})

// covers: T3
test('the model job holds no write token, keeps no git credentials and runs in no container', () => {
  const body = work.work
  assert.doesNotMatch(body, /:\s*write\b/, 'work has a write permission')
  assert.doesNotMatch(body, /create-github-app-token|GH_TOKEN|GITHUB_TOKEN|app-token|github\.token/, 'work can reach a token')
  assert.match(body, /\n    permissions:\n      contents: read\n/)
  assert.doesNotMatch(body, /\n    container:/, 'work runs in a container')
  const cs = checkouts(body)
  assert.ok(cs.length > 0, 'work has no checkout?')
  for (const c of cs) assert.match(c, /persist-credentials:\s*false/, 'work checkout keeps credentials')
})

// covers: T3
test('no upload runs unless the assert passed; scrub and assert run first, always', () => {
  const steps = stepsOf(work.work)
  const uploads = steps.map((s, i) => [s, i]).filter(([s]) => /uses:\s*actions\/upload-artifact@/.test(s))
  assert.equal(uploads.length, 9, 'nine uploads')
  for (const [s] of uploads) assert.ok(ifOf(s).includes("steps.assert.outcome == 'success'"), `${nameOf(s)} is not gated on the assert`)
  const scrub = steps.findIndex(s => nameOf(s) === 'Remove key values from what gets uploaded')
  const check = steps.findIndex(s => /^\s*id: assert\s*$/m.test(s))
  assert.ok(scrub >= 0 && check >= 0, `scrub=${scrub} assert=${check}`)
  assert.equal(nameOf(steps[check]), 'Assert no upload holds a key value')
  assert.ok(scrub < check, 'scrub before assert')
  for (const [s, i] of uploads) assert.ok(check < i, `${nameOf(s)} comes before the assert`)
  for (const i of [scrub, check]) assert.equal(ifOf(steps[i]), 'always()', `${nameOf(steps[i])} must run always()`)
  assert.match(steps[scrub], /scrub-upload\.mjs" scrub /)
  assert.match(steps[check], /scrub-upload\.mjs" assert --key-expected "\$KEY_EXPECTED"/)
  for (const p of ['writeups/reports/golden-reports-only.md', 'writeups/reports/leak-selftest.md', 'fixtures/minimal', '/tmp/golden-scaffold', 'row-out', 'site-out', 'block-out']) {
    assert.ok(steps[scrub].includes(p) && steps[check].includes(p), `${p} is not scrubbed and asserted`)
  }
  assert.ok(steps[check].includes('pi-session-out'), 'the session record is not asserted')
  const stash = steps.findIndex(s => nameOf(s) === 'Stash the helper scripts')
  const install = steps.findIndex(s => nameOf(s) === 'Install dependencies')
  assert.ok(stash >= 0 && install >= 0 && stash < install, `stash=${stash} install=${install}`)
  // row.json and the session record exist before they are scrubbed / asserted
  for (const n of ['Write row.json', 'Redact pi session record', 'Drop installed packages from the scaffold']) {
    const i = steps.findIndex(s => nameOf(s) === n)
    assert.ok(i >= 0 && i < scrub, `${n} must come before the scrub`)
  }
})

// covers: T2 — a provider key env line reads MODEL_KEY only when the candidate's key has that name (#5866)
test('every provider key env line has the guarded shape; only the pi step reads MISTRAL_API_KEY from the secret', () => {
  const names = new Set(Object.values(PROVIDER_KEYS))
  for (const line of code(workText).split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+): \$\{\{.*secrets\.MODEL_KEY/)
    if (!m || !names.has(m[1])) continue
    assert.equal(line.trim(), `${m[1]}: \${{ inputs.key == '${m[1]}' && secrets.MODEL_KEY || '' }}`)
  }
  const steps = stepsOf(work.work)
  const readers = steps.filter(s => /^\s*MISTRAL_API_KEY: .*secrets\.MODEL_KEY/m.test(code(s)))
  assert.equal(readers.length, 1, 'exactly one step reads MISTRAL_API_KEY from the secret')
  assert.match(readers[0], /^\s*id: pi\s*$/m)
  const pre = steps.find(s => nameOf(s) === "Preflight — pi lists the candidate's model")
  assert.ok(pre, 'no model preflight step')
  assert.match(pre, /^\s*MISTRAL_API_KEY: placeholder-for-listing\s*$/m)
  assert.doesNotMatch(pre, /secrets\./)
})

// covers: T2 — the key check runs before the install; the model preflight right after setup-pi (#5866)
test('the key check and the model preflight sit in the right places', () => {
  const steps = stepsOf(work.work)
  const at = n => steps.findIndex(s => nameOf(s) === n)
  const stash = at('Stash the helper scripts')
  const key = at("Check the candidate's key")
  const install = at('Install dependencies')
  const setup = steps.findIndex(s => /uses:\s*\.\/\.github\/actions\/setup-pi\b/.test(s))
  const pre = at("Preflight — pi lists the candidate's model")
  const record = at('Record the pi version')
  assert.ok(stash >= 0 && key >= 0 && install >= 0, `stash=${stash} key=${key} install=${install}`)
  assert.ok(stash < key && key < install, `order stash=${stash} key=${key} install=${install}`)
  assert.ok(setup >= 0 && pre >= 0 && record >= 0, `setup=${setup} pre=${pre} record=${record}`)
  assert.ok(setup < pre && pre < record, `order setup=${setup} pre=${pre} record=${record}`)
  assert.match(steps[key], /is not set/)
  assert.match(steps[key], /exit 1/)
  assert.equal(ifOf(steps[key]), '${{ !inputs.skip_model }}')
  assert.equal(ifOf(steps[pre]), '${{ !inputs.skip_model }}')
  assert.match(steps[pre], /list-model\.mjs" --provider "\$PROVIDER" --model "\$MODEL"/)
  assert.match(steps[stash], /scripts\/eval-golden\/list-model\.mjs/)
})

// ── the answer keys never reach the model (#5909) ──
const REMOVAL = "Remove the answer keys from the model's copy"
/** The `run: |` block of a step, de-indented. */
function runBlock(step) {
  const lines = step.split('\n')
  const at = lines.findIndex(l => /^\s*run: \|\s*$/.test(l))
  assert.ok(at >= 0, `${nameOf(step)} has no run: | block`)
  const body = []
  for (const l of lines.slice(at + 1)) {
    if (l.trim() === '') { body.push(''); continue }
    if (!/^ {10}/.test(l)) break
    body.push(l.slice(10))
  }
  return body.join('\n').trim() + '\n'
}

// covers: T4
test('the removal step comes after checkout, before the stash and the pi step, with no if', () => {
  const steps = stepsOf(work.work)
  const at = n => steps.findIndex(s => nameOf(s) === n)
  const checkout = steps.findIndex(s => /uses:\s*actions\/checkout@/.test(s))
  const removal = at(REMOVAL)
  const aside = at('Set the self-test file aside')
  const stash = at('Stash the helper scripts')
  const pi = steps.findIndex(s => /^\s*id: pi\s*$/m.test(s))
  assert.ok(checkout >= 0 && removal >= 0 && aside >= 0 && stash >= 0 && pi >= 0, `checkout=${checkout} removal=${removal} aside=${aside} stash=${stash} pi=${pi}`)
  assert.ok(checkout < aside && aside < removal && removal < stash && removal < pi, `order checkout=${checkout} aside=${aside} removal=${removal} stash=${stash} pi=${pi}`)
  assert.equal(ifOf(steps[removal]), '', 'the removal step must always run')
  assert.equal(ifOf(steps[aside]), "${{ inputs.task == 'leak-selftest' }}")
  assert.match(steps[aside], /cp scripts\/eval-golden\/answers\/leak-selftest\.md leak-selftest-target\.md/)
  // nothing between checkout and the removal step besides setup and the self-test copy
  for (const s of steps.slice(checkout + 1, removal)) {
    assert.ok(/uses:\s*(pnpm\/action-setup|actions\/setup-node)@/.test(s) || nameOf(s) === 'Set the self-test file aside', `unexpected step before the removal: ${nameOf(s) || s.slice(0, 60)}`)
  }
})

// covers: T4
test('the stashed scripts name no answers/ path, and no workflow line holds the marker', () => {
  const steps = stepsOf(work.work)
  const stash = steps.find(s => nameOf(s) === 'Stash the helper scripts')
  for (const line of stash.split('\n').filter(l => /\bcp\b/.test(l))) assert.doesNotMatch(line, /answers/, line)
  const marker = readFileSync('scripts/eval-golden/answers/MARKER', 'utf8').trim()
  assert.ok(marker.length > 20)
  assert.ok(!workText.includes(marker) && !text.includes(marker), 'a workflow file holds the marker')
})

// covers: T4 — the removal step's own shell, run in a temp repo with an answer file committed
test('the removal step leaves no answers folder and no git object for it, and git still works', () => {
  const script = runBlock(stepsOf(work.work).find(s => nameOf(s) === REMOVAL))
  const repo = mkdtempSync(join(tmpdir(), 'eval-golden-removal-'))
  const runnerTemp = mkdtempSync(join(tmpdir(), 'eval-golden-removal-temp-'))
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@invalid', ...args], { cwd: repo, encoding: 'utf8' })
  git('init', '-q')
  mkdirSync(join(repo, 'scripts/eval-golden/answers'), { recursive: true })
  writeFileSync(join(repo, 'scripts/eval-golden/answers/x.md'), 'secret answer\n')
  writeFileSync(join(repo, 'README.md'), 'repo\n')
  git('add', '-A')
  git('commit', '-qm', 'one')
  assert.match(git('rev-list', '--all', '--objects'), / scripts\/eval-golden\/answers\/x\.md/, 'setup: the answer file is in history')
  const r = spawnSync('bash', ['-eo', 'pipefail', '-c', script], { cwd: repo, encoding: 'utf8', env: { ...process.env, RUNNER_TEMP: runnerTemp } })
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.match(r.stdout, /removal check: folder gone; \d+ git objects, none under scripts\/eval-golden\/answers\//)
  assert.equal(existsSync(join(repo, 'scripts/eval-golden/answers')), false)
  assert.doesNotMatch(git('rev-list', '--all', '--objects'), /scripts\/eval-golden\/answers\//)
  assert.equal(spawnSync('git', ['show', 'HEAD:scripts/eval-golden/answers/x.md'], { cwd: repo }).status === 0, false, 'git show still prints it')
  assert.equal(spawnSync('git', ['status'], { cwd: repo }).status, 0)
  assert.ok(existsSync(join(repo, 'README.md')))
})

// covers: T4
test('the task options are all plus every GOLDEN_TASKS id', () => {
  const m = text.match(/\n      task:\n(?: {8}.*\n)*? {8}options: \[(.+)\]\n/)
  assert.ok(m, 'no task options')
  assert.deepEqual(m[1].split(',').map(s => s.trim()), ['all', ...GOLDEN_TASKS.map(t => t.id)])
})

// covers: T4 — the score job searches the record, the output and the row, and always records the result
test('score looks for the answer marker over upload, session and row, always, and passes it to verdict.json', () => {
  const steps = stepsOf(all.score)
  const at = n => steps.findIndex(s => nameOf(s) === n)
  const look = at('Look for the answer marker')
  const score = steps.findIndex(s => /^\s*id: check\s*$/m.test(s))
  const verdict = at('Write verdict.json')
  assert.ok(score >= 0 && look > score && verdict > look, `score=${score} look=${look} verdict=${verdict}`)
  assert.equal(ifOf(steps[look]), 'always()')
  assert.match(steps[look], /node "\$RUNNER_TEMP\/sc\/answer-leak\.mjs" check --marker-file "\$RUNNER_TEMP\/sc\/answers\/MARKER" "\$\{REQ\[@\]\}"/)
  for (const d of ['upload', 'session', 'row']) assert.ok(steps[look].includes(`"$RUNNER_TEMP/${d}"`), `${d} is not searched`)
  assert.match(steps[look], /echo \$\? > "\$RUNNER_TEMP\/leak-exit\.txt"/)
  assert.match(steps[look], /exit 0\s*$/)
  for (const f of ['--leak-exit-file', '--leak-out-file', '--row-file']) assert.ok(steps[verdict].includes(f), `verdict.json misses ${f}`)
  for (const n of ['pi-session-${{ matrix.task }}-${{ matrix.run }}', 'row-${{ matrix.task }}-${{ matrix.run }}']) {
    const dl = steps.find(s => s.includes(`name: ${n}`) && /download-artifact@/.test(s))
    assert.ok(dl, `${n} is not downloaded`)
    // # why: the download must not stop the job; a missing record or row is scored by dispatch.mjs
    assert.match(dl, /continue-on-error: true/) // # why: see the line above
  }
  assert.match(all.score, /leak-selftest\) ARGS=\(--report-path "\$U\/leak-selftest\.md"\) ;;/)
})

// ── site tasks: a fresh test site, only its page tools (page-edit #5972, layout-* #6018) ──
const SITE_IF = "${{ steps.task.outputs.site == 'true' }}"
// covers: T4
test('the site-task output is set directly after the stash and before the key check, from the stash, by dispatch.mjs site', () => {
  const steps = stepsOf(work.work)
  const at = n => steps.findIndex(s => nameOf(s) === n)
  const stash = at('Stash the helper scripts')
  const task = steps.findIndex(s => /^\s*id: task\s*$/m.test(s))
  assert.ok(stash >= 0 && task === stash + 1, `stash=${stash} task=${task}`)
  assert.equal(at("Check the candidate's key"), task + 1, 'the key check must come right after the site-task step')
  assert.equal(ifOf(steps[task]), '', 'the site-task step always runs')
  assert.match(steps[task], /\n {8}working-directory: \$\{\{ runner\.temp \}\}\/eg\n/)
  assert.match(steps[task], /run: node dispatch\.mjs site --task "\$TASK" >> "\$GITHUB_OUTPUT"/)
  assert.match(work.work, /\n {6}TASK: \$\{\{ inputs\.task \}\}\n/)
})

// covers: T4
test('no step condition still names page-edit; every site condition reads the site-task output', () => {
  const steps = stepsOf(work.work)
  for (const s of steps) assert.doesNotMatch(ifOf(s), /page-edit/, `${nameOf(s)} still tests the literal page-edit`)
  const siteSteps = steps.filter(s => ifOf(s).includes('steps.task.outputs.site'))
  assert.equal(siteSteps.length, 6, siteSteps.map(nameOf).join(', '))
  for (const s of siteSteps) assert.match(ifOf(s), /steps\.task\.outputs\.site == 'true'/, nameOf(s))
})

// covers: T4
test('the stash copies every seed; sign-in seeds from the step output; the tools check reads the tools output', () => {
  const steps = stepsOf(work.work)
  const at = n => steps[steps.findIndex(s => nameOf(s) === n)]
  assert.match(at('Stash the helper scripts'), /site-sign-in\.mjs scripts\/eval-golden\/site-export\.mjs scripts\/eval-golden\/site\/\*\.seed\.json "\$RUNNER_TEMP\/eg\/"/)
  const sign = at('Sign in to the test site and seed it')
  assert.match(sign, /\n {10}SEED: \$\{\{ steps\.task\.outputs\.seed \}\}\n/)
  assert.match(sign, /--seed "\$RUNNER_TEMP\/eg\/\$SEED"/)
  assert.doesNotMatch(sign, /page-edit\.seed\.json/)
  const tools = at('Check the site lists its page tools')
  assert.match(tools, /\n {10}TOOLS: \$\{\{ steps\.task\.outputs\.tools \}\}\n/)
  assert.match(tools, /process\.env\.TOOLS\.split\(","\)/)
  assert.doesNotMatch(tools, /\["edit_page", "save_page"\]/)
})

// covers: T4 — the tools check's script, run on a real tools/list answer with the tools each task needs
test('the tools check fails a layout task whose site lacks add_layout, and passes page-edit on the same site', () => {
  const steps = stepsOf(work.work)
  const step = steps[steps.findIndex(s => nameOf(s) === 'Check the site lists its page tools')]
  const js = step.match(/node -e '\n([\s\S]*?)' "\$RUNNER_TEMP\/tools\.txt"/)[1]
  const d = mkdtempSync(join(tmpdir(), 'eg-tools-'))
  const f = join(d, 'tools.txt')
  writeFileSync(f, 'event: message\ndata: ' + JSON.stringify({ jsonrpc: '2.0', id: 1, result: { tools: ['edit_page', 'save_page', 'read_page', 'list_layout_blocks'].map(name => ({ name })) } }) + '\n')
  const tools = t => execFileSync(process.execPath, ['eval-golden/dispatch.mjs', 'site', '--task', t], { cwd: 'scripts', encoding: 'utf8' }).match(/^tools=(.*)$/m)[1]
  const run = t => spawnSync(process.execPath, ['-e', js, f], { encoding: 'utf8', env: { ...process.env, TOOLS: tools(t) } })
  const layout = run('layout-staff')
  assert.equal(layout.status, 1, layout.stdout)
  assert.match(layout.stdout, /::error::the site does not list add_layout/)
  assert.equal(run('page-edit').status, 0)
})

// covers: T5
test('site tasks: the site steps sit before the model, the export after it with always(), and it is uploaded', () => {
  const steps = stepsOf(work.work)
  const at = n => steps.findIndex(s => nameOf(s) === n)
  const pi = steps.findIndex(s => /^\s*id: pi\s*$/m.test(s))
  const site = ['Build the test site\'s workspace dependencies', 'Start the test site', 'Sign in to the test site and seed it', 'Check the site lists its page tools'].map(at)
  assert.ok(site.every(i => i >= 0) && pi >= 0, `site=${site} pi=${pi}`)
  for (let i = 1; i < site.length; i++) assert.ok(site[i - 1] < site[i], `site steps out of order: ${site}`)
  assert.ok(site[site.length - 1] < pi, 'the site steps must come before the model step')
  for (const i of site) assert.equal(ifOf(steps[i]), SITE_IF, `${nameOf(steps[i])} must run for every site task, model or not`)
  const exp = at('Read the pages back')
  const redact = at('Redact pi session record')
  assert.ok(pi < exp && exp < redact, `order pi=${pi} export=${exp} redact=${redact}`)
  assert.equal(ifOf(steps[exp]), "${{ always() && steps.task.outputs.site == 'true' }}")
  assert.match(steps[exp], /site-export\.mjs" --site-file "\$RUNNER_TEMP\/site\.json" --team-id/)
  assert.match(steps[exp], /--out site-out\/pages\.json/)
  const up = steps.find(s => nameOf(s) === 'Upload the pages (site tasks)')
  assert.ok(up, 'no site-task upload')
  assert.equal(ifOf(up), "${{ always() && steps.assert.outcome == 'success' && steps.task.outputs.site == 'true' }}")
  assert.match(up, /\n {10}path: site-out\/pages\.json\n/)
  // the token is masked before it goes anywhere, and mcp.json holds the literal ${SITE_TOKEN}
  const sign = steps[site[2]]
  assert.ok(sign.indexOf('::add-mask::$tok') >= 0 && sign.indexOf('::add-mask::$tok') < sign.indexOf('SITE_TOKEN=$tok'), 'mask the token first')
  assert.match(sign, /"Bearer \$\{SITE_TOKEN\}"/)
  assert.match(sign, /exposure: "direct"/)
  // the stash carries what the always() export needs
  assert.match(steps[at('Stash the helper scripts')], /site-sign-in\.mjs scripts\/eval-golden\/site-export\.mjs /)
})

// covers: T5
test('the model step takes its tool arguments from dispatch.mjs pi-args, never a literal --skill', () => {
  const pi = stepsOf(work.work).find(s => /^\s*id: pi\s*$/m.test(s))
  assert.match(pi, /mapfile -t PI_ARGS < <\(node "\$RUNNER_TEMP\/eg\/dispatch\.mjs" pi-args --task "\$TASK"\)/)
  assert.match(pi, /pi --print [^\n]*"\$\{PI_ARGS\[@\]\}"/)
  assert.doesNotMatch(code(pi), /--skill/)
  assert.match(pi, /dispatch\.mjs" prompt --task "\$TASK" \$\{SITE_TEAM:\+--team "\$SITE_TEAM"\}/)
})

// covers: T5
// covers: T5 (#6042) — SITE_SESSION joins the list
test('REDACT_VARS is MODEL_KEY,SITE_TOKEN,SITE_SESSION in the redact, scrub and assert steps; SITE_TOKEN is no secret', () => {
  const steps = stepsOf(work.work)
  for (const n of ['Redact pi session record', 'Remove key values from what gets uploaded', 'Assert no upload holds a key value']) {
    const s = steps.find(x => nameOf(x) === n)
    assert.match(s, /^\s*REDACT_VARS: MODEL_KEY,SITE_TOKEN,SITE_SESSION\s*$/m, n)
    // the session is read from its file inside the run: line, never from the env: block
    assert.match(s, /SITE_SESSION="\$\(cat "\$RUNNER_TEMP\/site-session" 2>\/dev\/null \|\| true\)" node /, n)
  }
  assert.equal((code(workText).match(/REDACT_VARS:/g) || []).length, 3)
  assert.doesNotMatch(code(workText), /SITE_TOKEN: \$\{\{/)
})

// ── layout tasks: bookings data and pictures (#6042) ──
const LAYOUT_IF = "${{ steps.task.outputs.layout == 'true' }}"
const LAYOUT_ALWAYS_IF = "${{ always() && steps.task.outputs.layout == 'true' }}"
const SEED_STEP = 'Seed the bookings data (layout tasks)'
const BROWSER_STEP = 'Install the browser for pictures (layout tasks)'
const SHOTS_STEP = 'Take the pictures (layout tasks)'

// covers: T5
test('the session never reaches $GITHUB_ENV, $GITHUB_OUTPUT, an env: block or the pi step; the sign-in masks it', () => {
  const steps = stepsOf(work.work)
  for (const line of code(workText).split('\n')) {
    if (/SITE_SESSION|site-session/.test(line)) assert.doesNotMatch(line, /GITHUB_ENV|GITHUB_OUTPUT/, line)
    assert.doesNotMatch(line, /^\s*SITE_SESSION:/, `SITE_SESSION in an env: block: ${line}`)
  }
  const pi = steps.find(s => /^\s*id: pi\s*$/m.test(s))
  assert.doesNotMatch(pi, /SITE_SESSION|site-session/)
  const sign = steps.find(s => nameOf(s) === 'Sign in to the test site and seed it')
  assert.match(sign, /\n {10}LAYOUT: \$\{\{ steps\.task\.outputs\.layout == 'true' && 'true' \|\| '' \}\}\n/)
  assert.match(sign, /\$\{LAYOUT:\+--session-file "\$RUNNER_TEMP\/site-session"\} > "\$RUNNER_TEMP\/site\.json"/)
  const file = sign.indexOf('--session-file')
  const mask = sign.indexOf('echo "::add-mask::$sess"')
  const maskValue = sign.indexOf('echo "::add-mask::$v"')
  assert.ok(file >= 0 && mask > file && maskValue > mask, 'mask the whole cookie and each value right after sign-in')
  // which steps read the file: exactly seed, pictures, redact, scrub, assert
  const readers = steps.filter(s => s.includes('"$RUNNER_TEMP/site-session"') && !/--session-file/.test(s)).map(nameOf)
  assert.deepEqual(readers, [SEED_STEP, SHOTS_STEP, 'Redact pi session record', 'Remove key values from what gets uploaded', 'Assert no upload holds a key value'])
})

// covers: T5
test('the seed, browser and pictures steps read the layout output, carry their time limits and sit in the right places', () => {
  const steps = stepsOf(work.work)
  const at = n => steps.findIndex(s => nameOf(s) === n)
  const [sign, seed, tools, pi, exp, browser, shots, count, row] = ['Sign in to the test site and seed it', SEED_STEP, 'Check the site lists its page tools', 'The model works the task', 'Read the pages back', BROWSER_STEP, SHOTS_STEP, 'Count tokens (never changes the result)', 'Write row.json'].map(at)
  assert.ok([sign, seed, tools, pi, exp, browser, shots, count, row].every(i => i >= 0))
  assert.equal(seed, sign + 1, 'the seed comes right after the sign-in')
  assert.ok(seed < pi, 'the seed comes before the model')
  assert.ok(exp < browser && browser < shots && shots < count && count < row, `order export=${exp} browser=${browser} shots=${shots} count=${count} row=${row}`)
  assert.equal(ifOf(steps[seed]), LAYOUT_IF)
  assert.equal(ifOf(steps[browser]), LAYOUT_ALWAYS_IF)
  assert.equal(ifOf(steps[shots]), LAYOUT_ALWAYS_IF)
  const limit = s => Number((s.match(/^\s*timeout-minutes:\s*(\d+)/m) || [])[1])
  assert.deepEqual([seed, browser, shots].map(i => limit(steps[i])), [1, 3, 8])
  assert.doesNotMatch(steps[seed], /continue-on-error/, 'a failed seed fails the step')
  for (const i of [browser, shots]) assert.match(steps[i], /^\s*continue-on-error: true\b/m, nameOf(steps[i])) // # why: checks the workflow, sets nothing
  // no if: names a layout task literally
  for (const s of steps) assert.doesNotMatch(ifOf(s), /layout-(visitor|staff|reception)/, nameOf(s))
  assert.match(steps[seed], /site-shots\.mjs" seed --data "\$RUNNER_TEMP\/eg\/bookings\.data\.json" --team-id "\$SITE_TEAM_ID"/)
  assert.match(steps[browser], /if \[ \$\(\( deadline - \$\(date \+%s\) \)\) -lt 240 \]; then echo "no time left for pictures"; exit 0; fi\n\s*pnpm exec playwright install chromium/)
  assert.match(steps[shots], /site-shots\.mjs" shoot --task "\$TASK" --run "\$RUN"/)
  for (const f of ['--site-file "$RUNNER_TEMP/site.json"', '--pages site-out/pages.json', '--deadline "$deadline"', '--out shots-out']) assert.ok(steps[shots].includes(f), f)
  // the deadline: job start (first stash line) + 48 min - the reserve, in both picture steps
  for (const i of [browser, shots]) {
    assert.match(steps[i], /deadline=\$\(\( \$\(cat "\$RUNNER_TEMP\/job-start"\) \+ 48 \* 60 - RESERVE_SECONDS \)\)/)
    assert.match(steps[i], /\n {10}RESERVE_SECONDS: '300'\n/)
  }
  assert.match(workText, /\n    timeout-minutes: 50\n/, 'the job limit stays 50 minutes')
  assert.match(steps[row], /--shots-file shots-out\/shots\.json --out row-out\/row\.json/)
})

// covers: T5
test('pictures: shots-out is asserted, never scrubbed; the upload sits behind the assert, kept 30 days; the stash carries what the steps need', () => {
  const steps = stepsOf(work.work)
  const find = n => steps.find(s => nameOf(s) === n)
  assert.ok(find('Assert no upload holds a key value').includes(' shots-out'))
  assert.doesNotMatch(code(find('Remove key values from what gets uploaded')), /shots-out/)
  const up = find('Upload the pictures (layout tasks)')
  assert.ok(up, 'no picture upload')
  assert.equal(ifOf(up), "${{ always() && steps.assert.outcome == 'success' && steps.task.outputs.layout == 'true' }}")
  assert.match(up, /\n {10}name: shots-\$\{\{ inputs\.task \}\}-\$\{\{ inputs\.run \}\}\n/)
  assert.match(up, /\n {10}path: shots-out\/\n/)
  assert.match(up, /\n {10}retention-days: 30\n/)
  const stash = find('Stash the helper scripts')
  assert.match(runBlock(stash), /^date \+%s > "\$RUNNER_TEMP\/job-start"\n/, 'job-start is the first stash line')
  assert.match(stash, /\n {10}cp scripts\/eval-golden\/site-shots\.mjs scripts\/eval-golden\/tasks\.mjs "\$RUNNER_TEMP\/eg\/scripts\/eval-golden\/"\n/)
  assert.match(stash, /\n {10}cp scripts\/eval-golden\/site\/bookings\.data\.json "\$RUNNER_TEMP\/eg\/"\n/)
})

// covers: T5
test('score passes the uploaded pages and answers/$TASK.json to run.mjs for every site task', () => {
  // the keys come from the stash made before anything else (#6134), never the checkout's copy
  assert.match(all.score, /\n {12}page-edit\|layout-visitor\|layout-staff\|layout-reception\|layout-keep-add\|layout-keep-text\) ARGS=\(--pages-path "\$U\/pages\.json" --expected-path "\$RUNNER_TEMP\/sc\/answers\/\$TASK\.json"\) ;;\n/)
  // the shared case line names exactly the site tasks with their own key; a task sharing another's key (#6095) gets its own line naming that key
  const line = all.score.match(/\n {12}([\w|-]+)\) ARGS=\(--pages-path "\$U\/pages\.json" --expected-path "\$RUNNER_TEMP\/sc\/answers\/\$TASK\.json"\)/)[1]
  const site = GOLDEN_TASKS.filter(t => t.site)
  assert.deepEqual(line.split('|'), site.filter(t => filesOf(t.id) === t.id).map(t => t.id))
  const shared = site.filter(t => filesOf(t.id) !== t.id)
  assert.deepEqual(shared.map(t => t.id), ['layout-keep-open'])
  for (const t of shared) {
    const esc = (s) => s.replace(/[-.]/g, '\\$&')
    assert.match(all.score, new RegExp(`\\n {12}${esc(t.id)}\\) ARGS=\\(--pages-path "\\$U\\/pages\\.json" --expected-path "\\$RUNNER_TEMP\\/sc\\/answers\\/${esc(filesOf(t.id))}\\.json"\\) ;;\\n`), t.id)
  }
  for (const t of site) assert.ok(existsSync(`scripts/eval-golden/answers/${filesOf(t.id)}.json`), `no answer key for ${t.id}`)
})

test('score and summary run no model and see no model secret', () => {
  for (const id of ['score', 'summary', 'plan']) {
    const body = all[id]
    assert.ok(!runsModel(body), `${id} runs a model`)
    assert.doesNotMatch(body, /setup-pi|CLAUDE_CODE_OAUTH_TOKEN|secrets\./, `${id} touches the model or a secret`)
    for (const c of checkouts(body)) assert.match(c, /persist-credentials:\s*false/, `${id} checkout keeps credentials`)
  }
})

// covers: T4
test('score writes the detail file after --dry-run, and Write verdict.json reads it with skip_model (#6027)', () => {
  const steps = stepsOf(all.score)
  const scoreStep = steps.find(s => nameOf(s) === 'Score')
  assert.match(scoreStep, /run\.mjs" --task "\$TASK" --dry-run --detail-file "\$RUNNER_TEMP\/detail\.json" "\$\{ARGS\[@\]\}" > "\$RUNNER_TEMP\/verdict-line\.txt" 2>&1/)
  const write = steps.find(s => nameOf(s) === 'Write verdict.json')
  assert.match(write, /^\s*SKIP_MODEL: \$\{\{ inputs\.skip_model \}\}\s*$/m)
  assert.match(write, /--detail-file "\$RUNNER_TEMP\/detail\.json"/)
  assert.match(write, /--skip-model "\$SKIP_MODEL"/)
  assert.match(write, /node "\$RUNNER_TEMP\/sc\/dispatch\.mjs" score /)
  assert.match(text, /^# Workflow-change: .*\(#6027\)\.$/m)
})

test('the verdict comes from run.mjs in score, never from the work job', () => {
  assert.match(all.score, /node "\$RUNNER_TEMP\/sc\/run\.mjs" --task "\$TASK" --dry-run/)
  assert.doesNotMatch(all.work + workText, /eval-golden\/run\.mjs/)
  assert.match(all.score, /needs: \[plan, work\]/)
  assert.match(all.summary, /dispatch\.mjs summary/)
})

// ── block-new (#6134): the work job lists what the model changed; the score job runs the model's two
// files in the test site, so its verdict steps run from a copy made first and the site is stopped before Score ──
const BLOCK_IF = "${{ inputs.task == 'block-new' }}"
const SCORE_BLOCK_IF = "${{ matrix.task == 'block-new' && steps.blockfile.outputs.present == 'true' }}"

// covers: T6
test('work: the baseline sits right before pi with no skip_model condition; the list after it with always(); block-out is scrubbed, asserted and uploaded', () => {
  const steps = stepsOf(work.work)
  const at = n => steps.findIndex(s => nameOf(s) === n)
  const setup = steps.findIndex(s => /uses:\s*\.\/\.github\/actions\/setup-pi\b/.test(s))
  const bridge = at('Point this checkout at the test-set pi-claude-bridge')
  const base = at('Record the starting point (block-new)')
  const pi = steps.findIndex(s => /^\s*id: pi\s*$/m.test(s))
  const list = at('List what the model changed (block-new)')
  const exp = at('Read the pages back')
  const count = at('Count tokens (never changes the result)')
  const scrub = at('Remove key values from what gets uploaded')
  assert.ok([setup, bridge, base, pi, list, exp, count, scrub].every(i => i >= 0), `${[setup, bridge, base, pi, list, exp, count, scrub]}`)
  assert.ok(bridge < setup && setup < base && base + 1 === pi, `baseline right before pi: setup=${setup} base=${base} pi=${pi}`)
  assert.ok(pi + 1 === list && list < exp && list < count && list < scrub, `list right after pi: pi=${pi} list=${list}`)
  assert.equal(ifOf(steps[base]), BLOCK_IF)
  assert.doesNotMatch(steps[base], /skip_model/)
  assert.equal(ifOf(steps[list]), "${{ always() && inputs.task == 'block-new' }}")
  assert.match(steps[base], /run: node "\$RUNNER_TEMP\/eg\/block-changes\.mjs" baseline --out "\$RUNNER_TEMP\/block-base"\n/)
  assert.match(steps[list], /run: node "\$RUNNER_TEMP\/eg\/block-changes\.mjs" collect --base-file "\$RUNNER_TEMP\/block-base" --out block-out\n/)
  assert.match(steps[at('Stash the helper scripts')], /\n {10}cp scripts\/eval-golden\/block-changes\.mjs "\$RUNNER_TEMP\/eg\/"\n/)
  assert.match(steps[scrub], / site-out block-out\n/)
  assert.match(steps[at('Assert no upload holds a key value')], / site-out block-out pi-session-out shots-out\n/)
  const up = steps.find(s => nameOf(s) === 'Upload the block (block-new)')
  assert.ok(up, 'no block upload')
  assert.equal(ifOf(up), "${{ always() && steps.assert.outcome == 'success' && inputs.task == 'block-new' }}")
  assert.match(up, /\n {10}name: work-\$\{\{ inputs\.task \}\}-\$\{\{ inputs\.run \}\}\n/)
  assert.match(up, /\n {10}path: block-out\/\n/)
  assert.match(workText, /^# Workflow-change: .*\(#6134\)\.$/m)
})

// covers: T6
test('score: the scripts are stashed right after checkout, before any site start, and the three verdict steps run from the stash', () => {
  const steps = stepsOf(all.score)
  const at = n => steps.findIndex(s => nameOf(s) === n)
  const checkout = steps.findIndex(s => /uses:\s*actions\/checkout@/.test(s))
  const stash = at('Stash the scoring scripts')
  assert.equal(stash, checkout + 1, 'the stash comes right after checkout')
  assert.equal(ifOf(steps[stash]), '', 'the stash runs for every task')
  assert.match(steps[stash], /run: mkdir -p "\$RUNNER_TEMP\/sc" && cp scripts\/eval-golden\/\*\.mjs "\$RUNNER_TEMP\/sc\/" && cp -r scripts\/eval-golden\/answers "\$RUNNER_TEMP\/sc\/answers"\s*$/)
  const firstSite = steps.findIndex(s => /setsid/.test(code(s)))
  assert.ok(firstSite > stash, `stash=${stash} site=${firstSite}`)
  for (const n of ['Score', 'Look for the answer marker', 'Write verdict.json']) {
    const s = code(steps[at(n)])
    assert.doesNotMatch(s, /scripts\/eval-golden\/(run|answer-leak|dispatch)\.mjs/, n)
    assert.doesNotMatch(s, /scripts\/eval-golden\/answers/, n)
    assert.match(s, /node "\$RUNNER_TEMP\/sc\/(run|answer-leak|dispatch)\.mjs"/, n)
  }
  assert.match(all.score, /\n {12}block-new\) ARGS=\(--block-dir "\$U" --block-path "\$RUNNER_TEMP\/block\.json" --changed-path "\$U\/changed\.txt" --expected-path "\$RUNNER_TEMP\/sc\/answers\/block-new\.json"\) ;;\n/)
  assert.match(text, /^# Workflow-change: .*\(#6134\)\.$/m)
  assert.match(text, /never runs a model; for block-new it starts the test site with the model's two files, from scripts copied before the start \(#6134\)\./)
})

// covers: T6 — the real stash line, then the real run.mjs from the stash on a block-new upload
test('score: the stashed run.mjs scores block-new on its own, with the stashed answer key', () => {
  const stash = stepsOf(all.score).find(s => nameOf(s) === 'Stash the scoring scripts')
  const line = stash.match(/\n {8}run: (.+)/)[1]
  const temp = mkdtempSync(join(tmpdir(), 'eg-sc-'))
  const r = spawnSync('bash', ['-eo', 'pipefail', '-c', line], { encoding: 'utf8', env: { ...process.env, RUNNER_TEMP: temp } })
  assert.equal(r.status, 0, r.stderr)
  const up = join(temp, 'upload')
  mkdirSync(join(up, 'app/components'), { recursive: true })
  writeFileSync(join(up, 'app/components/LocationsDirectory.global.vue'), '<template><div class="@container"><p class="truncate" data-row data-total /><p data-empty /><p data-loading /></div></template>\n<script setup>defineProps({ variant: String })</script>\n')
  writeFileSync(join(up, 'changed.txt'), 'fixtures/with-page-tools/app/components/LocationsDirectory.global.vue\n')
  writeFileSync(join(temp, 'block.json'), JSON.stringify({ block: { id: 'locations-directory', name: 'Locations', description: 'a widget', minWidth: 200, config: ['variant'] } }))
  const v = spawnSync(process.execPath, [join(temp, 'sc/run.mjs'), '--task', 'block-new', '--dry-run', '--block-dir', up, '--block-path', join(temp, 'block.json'), '--changed-path', join(up, 'changed.txt'), '--expected-path', join(temp, 'sc/answers/block-new.json')], { cwd: temp, encoding: 'utf8' })
  assert.equal(v.status, 0, v.stdout + v.stderr)
  assert.equal(v.stdout, 'golden-block-new: PASS — the block is registered and follows the literal rules\n')
  for (const f of ['stop-site.mjs', 'site-sign-in.mjs', 'answer-leak.mjs', 'dispatch.mjs', 'answers/MARKER']) assert.ok(existsSync(join(temp, 'sc', f)), f)
})

// covers: T6
test('score: block-new compiles before the start, starts under setsid, always exits 0 there, and stops the group before Score', () => {
  const steps = stepsOf(all.score)
  const at = n => steps.findIndex(s => nameOf(s) === n)
  const [file, install, build, copy, compile, start, stop, score] = ['Is there a block file', 'Install dependencies (block-new)', "Build the test site's workspace dependencies (block-new)", "Copy in the block's two files only", 'Compile the block', 'Start the site and list the blocks', 'Stop the site', 'Score'].map(at)
  assert.ok([file, install, build, copy, compile, start, stop, score].every(i => i >= 0), `${[file, install, build, copy, compile, start, stop, score]}`)
  for (let i = 1; i < 8; i++) assert.ok([file, install, build, copy, compile, start, stop, score][i - 1] < [file, install, build, copy, compile, start, stop, score][i], 'block-new steps out of order')
  assert.equal(ifOf(steps[file]), "${{ matrix.task == 'block-new' }}")
  assert.match(steps[file], /^\s*id: blockfile\s*$/m)
  assert.match(steps[file], /\[ -f "\$F" \] && \[ ! -L "\$F" \]/)
  for (const i of [install, build, copy, compile, start]) assert.equal(ifOf(steps[i]), SCORE_BLOCK_IF, nameOf(steps[i]))
  assert.match(steps[copy], /dispatch\.mjs prepare --block --upload "\$RUNNER_TEMP\/upload" --fixture fixtures\/with-page-tools/)
  assert.match(steps[compile], /node scripts\/eval-golden\/block-compile\.mjs fixtures\/with-page-tools\/app\/components\/LocationsDirectory\.global\.vue --out "\$RUNNER_TEMP\/compile\.json"/)
  const script = runBlock(steps[start])
  assert.match(script, /^set \+e\n/)
  assert.match(script, /\nexit 0\n$/)
  assert.match(script, /\nsetsid bash -c 'echo \$\$ > "\$RUNNER_TEMP\/site\.pgid"; exec pnpm --filter e2e-fixture-with-page-tools dev --port 3000' > "\$RUNNER_TEMP\/site\.log" 2>&1 &\n/)
  assert.ok(script.indexOf('compile.json') < script.indexOf('setsid'), 'compile.json is read before the site starts')
  assert.ok(script.indexOf('::add-mask::$tok') >= 0, 'the token is masked')
  assert.match(script, /node "\$SC\/site-sign-in\.mjs" --base http:\/\/localhost:3000 >/)
  assert.doesNotMatch(script, /--seed/)
  assert.equal(ifOf(steps[stop]), "${{ always() && matrix.task == 'block-new' && steps.blockfile.outputs.present == 'true' }}")
  assert.match(steps[stop], /run: node "\$RUNNER_TEMP\/sc\/stop-site\.mjs" --pgid-file "\$RUNNER_TEMP\/site\.pgid" --port 3000\s*$/)
  assert.equal(ifOf(steps[score]), '', 'Score has no always(): a red stop keeps it from running')
  assert.ok(steps.findIndex(s => /setsid/.test(code(s))) === start, 'only one step starts the site')
  // pnpm is set up for block-new too
  assert.ok(steps.some(s => /pnpm\/action-setup@/.test(s) && s.includes("- if: ${{ matrix.task == 'small-crud' || matrix.task == 'block-new' }}")), 'pnpm is not set up for block-new')
})

/** The start step's two node snippets, run as the workflow runs them. */
function startSnippets() {
  const script = runBlock(stepsOf(all.score).find(s => nameOf(s) === 'Start the site and list the blocks'))
  const gate = script.match(/GO=\$\(node -e '\n([\s\S]*?)' "\$RUNNER_TEMP\/compile\.json" "\$OUT"\)/)[1]
  const list = script.match(/node --input-type=module -e '\n([\s\S]*?)' \\\n/)[1]
  return { gate, list }
}

// covers: T6 — the compile gate: errors or no compile.json → block.json with compileError, the site is not started
test('score: a compile error or a missing compile.json writes compileError and stops before the site starts', () => {
  const { gate } = startSnippets()
  const d = mkdtempSync(join(tmpdir(), 'eg-gate-'))
  const out = join(d, 'block.json')
  const go = (compile) => spawnSync(process.execPath, ['-e', gate, compile, out], { encoding: 'utf8' })
  writeFileSync(join(d, 'ok.json'), JSON.stringify({ errors: [], propsNotChecked: true }))
  const ok = go(join(d, 'ok.json'))
  assert.equal(ok.status, 0, ok.stderr)
  assert.equal(ok.stdout, 'go')
  assert.equal(existsSync(out), false)
  writeFileSync(join(d, 'bad.json'), JSON.stringify({ errors: ['Unexpected token (3:0)', 'two'], propsNotChecked: false }))
  const bad = go(join(d, 'bad.json'))
  assert.equal(bad.status, 0, bad.stderr)
  assert.equal(bad.stdout, '')
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')), { compileError: 'Unexpected token (3:0); two', block: null })
  const none = go(join(d, 'absent.json'))
  assert.equal(none.status, 0, none.stderr)
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')), { compileError: 'the compile step wrote nothing', block: null })
})

// covers: T6 — the list snippet: a site that never answered or a failed sign-in is a siteError; propsNotChecked carries over
test('score: the list snippet writes siteError when the site never answered or sign-in failed', () => {
  const { list } = startSnippets()
  const d = mkdtempSync(join(tmpdir(), 'eg-list-'))
  const compile = join(d, 'compile.json')
  writeFileSync(compile, JSON.stringify({ errors: [], propsNotChecked: true }))
  writeFileSync(join(d, 'site.log'), 'line 1\nERROR boom in app.config.ts\n')
  writeFileSync(join(d, 'sign-in.err'), 'site-sign-in: register: 500\n')
  const out = join(d, 'block.json')
  const run = (env) => spawnSync(process.execPath, ['--input-type=module', '-e', list, compile, out, join(d, 'sign-in.err'), join(d, 'site.log')], { encoding: 'utf8', env: { ...process.env, SC: d, ...env } })
  const down = run({ UP: '', SITE_TOKEN: '' })
  assert.equal(down.status, 0, down.stderr)
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')), { propsNotChecked: true, block: null, siteError: 'the site did not answer within 300s: line 1 ERROR boom in app.config.ts' })
  const noSign = run({ UP: '1', SITE_TOKEN: '' })
  assert.equal(noSign.status, 0, noSign.stderr)
  assert.equal(JSON.parse(readFileSync(out, 'utf8')).siteError, 'sign-in failed: site-sign-in: register: 500')
})
