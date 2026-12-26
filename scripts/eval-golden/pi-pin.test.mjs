// The pi pin of the Model test set (#5791): eval-golden.yml alone runs pi 1.11.0, records the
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
const EVAL = 'eval-golden.yml'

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

// T3
test('only eval-golden.yml passes pi-version to setup-pi, and its value is 1.11.0', () => {
  const files = readdirSync(WF_DIR).filter((f) => /\.ya?ml$/.test(f))
  let evalSteps = 0
  for (const f of files) {
    for (const step of setupPiSteps(readFileSync(join(WF_DIR, f), 'utf8'))) {
      const pin = step.match(/^\s*pi-version:\s*['"]?([^'"\s]+)['"]?\s*$/m)
      if (f === EVAL) {
        evalSteps++
        assert.ok(pin, `${f}: setup-pi step has no pi-version`)
        assert.equal(pin[1], '1.11.0')
      } else {
        assert.equal(pin, null, `${f} pins pi-version ${pin?.[1]}; only ${EVAL} may`)
      }
    }
  }
  assert.ok(evalSteps >= 1, `${EVAL} calls setup-pi`)
})

test("setup-pi's pi-version default stays 1.5.0 for the pipeline", () => {
  const action = readFileSync(join(ROOT, '.github/actions/setup-pi/action.yml'), 'utf8')
  const block = action.match(/^ {2}pi-version:\n((?: {4}.*\n)+)/m)
  assert.ok(block, 'no pi-version input')
  assert.match(block[1], /^ {4}default:\s*["']?1\.5\.0["']?\s*$/m)
})

// T4
test('"Record the pi version" runs after setup-pi and before pi, and does not depend on the pi step', () => {
  const wf = readFileSync(join(WF_DIR, EVAL), 'utf8')
  const work = wf.slice(wf.indexOf('\n  work:\n'), wf.indexOf('\n  score:\n'))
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
})
