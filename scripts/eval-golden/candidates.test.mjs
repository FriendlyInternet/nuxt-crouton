// Tests for candidates.mjs — what eval-golden.yml can measure (#5791).
// Run: node --test scripts/eval-golden/candidates.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadCandidates, resolveCandidate } from './candidates.mjs'
import { VALID_TIERS } from '../resolve-pipeline-model.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..', '..')
const CLI = join(HERE, 'candidates.mjs')
const MODELS = JSON.parse(readFileSync(join(ROOT, '.claude/pipeline-models.json'), 'utf8'))
const LIST = loadCandidates()
// The CLI reads .claude/pipeline-models.json from the cwd, like resolve-pipeline-model.mjs.
const cli = (args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', cwd: ROOT })

// T1
test('build resolves to claude-bridge + the build model from pipeline-models.json', () => {
  assert.deepEqual(resolveCandidate(LIST, MODELS, 'build'), { id: 'build', provider: 'claude-bridge', model: MODELS.build.trim(), tier: 'build' })
})

test('haiku-5-5 resolves to claude-bridge + claude-haiku-5-5 with no tier', () => {
  assert.deepEqual(resolveCandidate(LIST, MODELS, 'haiku-5-5'), { id: 'haiku-5-5', provider: 'claude-bridge', model: 'claude-haiku-5-5', tier: null })
})

test('every pipeline tier is a candidate and resolves', () => {
  for (const tier of VALID_TIERS) {
    const r = resolveCandidate(LIST, MODELS, tier)
    assert.equal(r.tier, tier)
    assert.equal(r.model, MODELS[tier].trim())
  }
})

test('an unknown id throws, and the CLI exits non-zero with nothing on stdout', () => {
  assert.throws(() => resolveCandidate(LIST, MODELS, 'nope'), /unknown candidate/)
  const r = cli(['nope'])
  assert.notEqual(r.status, 0)
  assert.equal(r.stdout, '')
  assert.match(r.stderr, /unknown candidate/)
})

test('an entry with both model and tier, or neither, is refused', () => {
  const both = [{ id: 'x', provider: 'claude-bridge', model: 'm', tier: 'build' }]
  const neither = [{ id: 'x', provider: 'claude-bridge' }]
  assert.throws(() => resolveCandidate(both, MODELS, 'x'), /exactly one of model or tier/)
  assert.throws(() => resolveCandidate(neither, MODELS, 'x'), /exactly one of model or tier/)
})

test('a duplicate id, a missing provider or an unknown tier is refused', () => {
  assert.throws(() => resolveCandidate([{ id: 'x', provider: 'p', tier: 'build' }, { id: 'x', provider: 'p', model: 'm' }], MODELS, 'x'), /duplicate/)
  assert.throws(() => resolveCandidate([{ id: 'x', model: 'm' }], MODELS, 'x'), /no provider/)
  assert.throws(() => resolveCandidate([{ id: 'x', provider: 'p', tier: 'giant' }], MODELS, 'x'), /tier/)
})

test('the CLI prints provider, model and tier lines for $GITHUB_OUTPUT', () => {
  const b = cli(['build'])
  assert.equal(b.status, 0, b.stderr)
  assert.equal(b.stdout, `provider=claude-bridge\nmodel=${MODELS.build.trim()}\ntier=build\n`)
  const h = cli(['haiku-5-5'])
  assert.equal(h.status, 0, h.stderr)
  assert.equal(h.stdout, 'provider=claude-bridge\nmodel=claude-haiku-5-5\ntier=\n')
})

// T2 — the workflow's choice list is the candidate list, in file order.
test("eval-golden.yml's candidate options equal the ids in candidates.json, in order", () => {
  const wf = readFileSync(join(ROOT, '.github/workflows/eval-golden.yml'), 'utf8')
  const block = wf.match(/^ {6}candidate:\n((?: {8}.*\n)+)/m)
  assert.ok(block, 'no candidate input in eval-golden.yml')
  const opts = block[1].match(/^ {8}options:\s*\[(.*)\]\s*$/m)
  assert.ok(opts, 'candidate input has no options list')
  assert.deepEqual(opts[1].split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, '')), LIST.map((c) => c.id))
  assert.match(block[1], /^ {8}default: build$/m)
  assert.doesNotMatch(wf, /inputs\.tier\b/)
})
