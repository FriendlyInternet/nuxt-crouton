// The pi pin of the Model test set (#5791): eval-golden-work.yml (the model job eval-golden.yml calls, #5838) alone runs pi 1.11.0, records the
// version before pi starts, and every other workflow stays on setup-pi's default.
// Reads workflow files as text, like scripts/*-wiring.test.mjs (no yaml dependency).
// Run: node --test scripts/eval-golden/pi-pin.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const WF_DIR = join(ROOT, '.github/workflows')
// The model's job lives in eval-golden-work.yml, called by eval-golden.yml (#5838).
const EVAL = 'eval-golden-work.yml'
const CALLER = 'eval-golden.yml'

/** Steps of a workflow text, split on `- ` step starts at the given indent. */
const splitSteps = (text, indent = '      ') => text.split(new RegExp(`\\n(?=${indent}- )`)).slice(1)

/** The steps that call ./.github/actions/setup-pi, in any workflow file. */
function setupPiSteps(text) {
  const out = []
  // any indent: step starts are `<ws>- ` lines; keep the block up to the next step start at the same indent
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    if (!/uses:\s*\.\/\.github\/actions\/setup-pi\b/.test(lines[i])) continue
    let s = i
    while (s > 0 && !/^\s*- /.test(lines[s])) s--
    const ind = lines[s].match(/^(\s*)-/)[1].length
    let e = i + 1
    while (e < lines.length && !(lines[e].trim() && lines[e].match(/^(\s*)/)[1].length <= ind)) e++
    out.push(lines.slice(s, e).join('\n'))
  }
  return out
}

const PINS = JSON.parse(readFileSync(join(ROOT, 'scripts/eval-golden/pins.json'), 'utf8'))
/** The `work` job: in eval-golden-work.yml it is the only job, so it runs to the end of the file. */
const workJob = (wf) => wf.slice(wf.indexOf('\n  work:\n'))

// T3
// covers: T4
test('only eval-golden-work.yml passes pi-version to setup-pi, read from pins.json (1.11.0)', () => {
  assert.equal(PINS.pi, '1.11.0')
  const files = readdirSync(WF_DIR).filter((f) => /\.ya?ml$/.test(f))
  let evalSteps = 0
  for (const f of files) {
    for (const step of setupPiSteps(readFileSync(join(WF_DIR, f), 'utf8'))) {
      const pin = step.match(/^\s*pi-version:\s*(.+?)\s*$/m)
      if (f === EVAL) {
        evalSteps++
        assert.ok(pin, `${f}: setup-pi step has no pi-version`)
        // written once, in pins.json — never a second literal here
        assert.match(step, /^\s*pi-version:\s*\$\{\{\s*steps\.pins\.outputs\.pi\s*\}\}\s*$/m)
      } else {
        assert.equal(pin, null, `${f} pins pi-version ${pin?.[1]}; only ${EVAL} may`)
      }
    }
  }
  assert.ok(evalSteps >= 1, `${EVAL} calls setup-pi`)
})

// covers: T3 — only the Model test set switches off the Claude preflights, for a keyed candidate (#5866)
test('only eval-golden-work.yml passes claude-preflight to setup-pi, as provider == claude-bridge', () => {
  const files = readdirSync(WF_DIR).filter((f) => /\.ya?ml$/.test(f))
  let evalSteps = 0
  for (const f of files) {
    for (const step of setupPiSteps(readFileSync(join(WF_DIR, f), 'utf8'))) {
      const sw = step.match(/^\s*claude-preflight:\s*(.+?)\s*$/m)
      if (f === EVAL) {
        evalSteps++
        assert.ok(sw, `${f}: setup-pi step has no claude-preflight`)
        assert.equal(sw[1], "${{ inputs.provider == 'claude-bridge' }}")
      } else {
        assert.equal(sw, null, `${f} passes claude-preflight; only ${EVAL} may`)
      }
    }
  }
  assert.ok(evalSteps >= 1, `${EVAL} calls setup-pi`)
})

// covers: T3
test("setup-pi's claude-preflight defaults to 'true' and guards exactly the two Claude steps", () => {
  const action = readFileSync(join(ROOT, '.github/actions/setup-pi/action.yml'), 'utf8')
  const sw = action.match(/^ {2}claude-preflight:\n((?: {4}.*\n)+)/m)
  assert.ok(sw, 'no claude-preflight input')
  assert.match(sw[1], /^ {4}default:\s*'true'\s*$/m)
  assert.match(sw[1], /^ {4}required:\s*false\s*$/m)
  const token = action.match(/^ {2}oauth-token:\n((?: {4}.*\n)+)/m)
  assert.ok(token, 'no oauth-token input')
  assert.match(token[1], /^ {4}required:\s*false\s*$/m)
  const steps = splitSteps(action.slice(action.indexOf('\n  steps:\n')), '    ')
  const named = (re) => {
    const s = steps.filter((x) => re.test(x))
    assert.equal(s.length, 1, `expected one step matching ${re}`)
    return s[0]
  }
  const guard = "${{ inputs.claude-preflight == 'true' }}"
  const ifOf = (s) => (s.match(/^ {6}if:\s*(.+?)\s*$/m) || [])[1] ?? null
  assert.equal(ifOf(named(/- name: Preflight — the subscription token answers/)), guard)
  assert.equal(ifOf(named(/- name: Preflight — pi registers the claude-bridge provider/)), guard)
  assert.equal(ifOf(named(/- name: Install pi /)), null, 'the install step must always run')
  assert.equal(ifOf(named(/- name: Allow the repo's project MCP servers/)), null, 'the MCP step must always run')
  assert.equal(steps.filter((s) => ifOf(s) !== null).length, 2, 'only the two Claude steps carry an if')
})

test("setup-pi's pi-version default stays 1.5.0 for the pipeline", () => {
  const action = readFileSync(join(ROOT, '.github/actions/setup-pi/action.yml'), 'utf8')
  const block = action.match(/^ {2}pi-version:\n((?: {4}.*\n)+)/m)
  assert.ok(block, 'no pi-version input')
  assert.match(block[1], /^ {4}default:\s*["']?1\.5\.0["']?\s*$/m)
})

// T4
// covers: T4
test('"Record the pi version" runs after setup-pi and before pi, and does not depend on the pi step', () => {
  const wf = readFileSync(join(WF_DIR, EVAL), 'utf8')
  const work = workJob(wf)
  assert.ok(work.length > 0, 'no work job')
  const steps = splitSteps(work)
  const setup = steps.findIndex((s) => /uses:\s*\.\/\.github\/actions\/setup-pi\b/.test(s))
  const record = steps.findIndex((s) => /^\s*- name: Record the pi version\s*$/m.test(s))
  const pi = steps.findIndex((s) => /^\s*id: pi\s*$/m.test(s))
  assert.ok(setup >= 0 && record >= 0 && pi >= 0, `setup=${setup} record=${record} pi=${pi}`)
  assert.ok(setup < record && record < pi, `order setup=${setup} record=${record} pi=${pi}`)
  const cond = steps[record].match(/^\s*if:\s*(.*)$/m)
  assert.ok(cond, 'record step has no if')
  const ifText = cond[1].trim()
  for (const bad of ['steps.pi', 'always()', 'failure()']) assert.ok(!ifText.includes(bad), `if contains ${bad}`)
  assert.equal(ifText, '${{ !inputs.skip_model }}')
  assert.match(steps[record], /pi --version > "\$RUNNER_TEMP\/pi-version"/)
  // the bridge version comes from what pi installed under .pi/npm, not from the config
  assert.match(steps[record], /bridge-pin\.mjs" installed --dir \.pi\/npm > "\$RUNNER_TEMP\/bridge-version"/)
})

// #5791 revision — the newer pi-claude-bridge is the test set's alone.
test('the committed .pi/settings.json still pins pi-claude-bridge@0.9.3 for the pipeline', () => {
  const s = JSON.parse(readFileSync(join(ROOT, '.pi/settings.json'), 'utf8'))
  const bridge = s.packages.filter((p) => /^npm:pi-claude-bridge(@|$)/.test(p))
  assert.deepEqual(bridge, ['npm:pi-claude-bridge@0.9.3'])
  assert.notEqual(PINS['pi-claude-bridge'], '0.9.3', 'pins.json would then be a no-op')
})

// covers: T4
test('no workflow other than eval-golden-work.yml rewrites .pi/settings.json', () => {
  // a write = bridge-pin.mjs rewrite, or a non-comment line naming .pi/settings.json next to a writer
  const writer = /bridge-pin\.mjs["']?\s+rewrite|sed\s+-i|>\s*\.pi\/settings\.json|writeFileSync|\bjq\b|\btee\b|\bmv\b|\bcp\b/
  for (const f of readdirSync(WF_DIR).filter((x) => /\.ya?ml$/.test(x))) {
    const lines = readFileSync(join(WF_DIR, f), 'utf8').split('\n').filter((l) => !/^\s*#/.test(l))
    const hits = lines.filter((l) => /bridge-pin\.mjs["']?\s+rewrite/.test(l) || (/\.pi\/settings\.json/.test(l) && writer.test(l)))
    if (f === EVAL) assert.equal(hits.length, 1, `${f}: expected exactly the one rewrite step, got ${hits.length}`)
    else assert.deepEqual(hits, [], `${f} rewrites .pi/settings.json; only ${EVAL} may`)
  }
})

// covers: T4
test('the rewrite runs in the work job only, after reading pins.json and before setup-pi', () => {
  const wf = readFileSync(join(WF_DIR, EVAL), 'utf8')
  const steps = splitSteps(workJob(wf))
  const pins = steps.findIndex((s) => /^\s*id: pins\s*$/m.test(s) && /bridge-pin\.mjs versions/.test(s))
  const rewrite = steps.findIndex((s) => /bridge-pin\.mjs rewrite --settings \.pi\/settings\.json --version "\$BRIDGE"/.test(s))
  const setup = steps.findIndex((s) => /uses:\s*\.\/\.github\/actions\/setup-pi\b/.test(s))
  assert.ok(pins >= 0 && rewrite >= 0 && setup >= 0, `pins=${pins} rewrite=${rewrite} setup=${setup}`)
  assert.ok(pins < rewrite && rewrite < setup, `order pins=${pins} rewrite=${rewrite} setup=${setup}`)
  assert.match(steps[rewrite], /BRIDGE:\s*\$\{\{\s*steps\.pins\.outputs\.bridge\s*\}\}/)
  // the caller's score and summary jobs (and the caller as a whole) never rewrite it
  assert.doesNotMatch(readFileSync(join(WF_DIR, CALLER), 'utf8'), /bridge-pin\.mjs rewrite/)
})
