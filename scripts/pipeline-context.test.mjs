/**
 * #1695 contract — the pipeline-context block that carries { epic, depth, epic_branch }
 * ON an issue so a fresh single-use run (WS1's worker, WS3's decomposer) can read it.
 *
 * The case that minted it: the event-driven redesign (#1685) has no Agent-prompt channel to
 * pass context to a child — the child is picked up by a brand-new workflow run. The block on
 * the body IS that channel; it must parse/write idempotently and stay back-compatible with
 * WS1's bare `pipeline: epic_branch=<name>` line.
 *
 *   node --test scripts/pipeline-context.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parsePipelineBlock, formatPipelineBlock, writePipelineBlock, ownPipelineLine } from './pipeline-context.mjs'

const BRANCH = 'epic/1685-single-use-pipeline'

test('parse reads a full wrapped block', () => {
  const body = `Some issue text.\n\n<!-- pipeline: epic=1685 depth=2 epic_branch=${BRANCH} -->`
  assert.deepEqual(parsePipelineBlock(body), { epic: 1685, depth: 2, epic_branch: BRANCH, dispatch: null, base: null })
})

test('parse tolerates extra whitespace and key order', () => {
  const body = `<!--   pipeline:   epic_branch=${BRANCH}    epic=42   depth=0   -->`
  assert.deepEqual(parsePipelineBlock(body), { epic: 42, depth: 0, epic_branch: BRANCH, dispatch: null, base: null })
})

test('parse returns nulls for a subset / absent keys', () => {
  assert.deepEqual(parsePipelineBlock('<!-- pipeline: epic_branch=main -->'),
    { epic: null, depth: null, epic_branch: 'main', dispatch: null, base: null })
  assert.deepEqual(parsePipelineBlock('no block here'),
    { epic: null, depth: null, epic_branch: null, dispatch: null, base: null })
  assert.deepEqual(parsePipelineBlock(''), { epic: null, depth: null, epic_branch: null, dispatch: null, base: null })
  assert.deepEqual(parsePipelineBlock(undefined), { epic: null, depth: null, epic_branch: null, dispatch: null, base: null })
})

test('parse reads the legacy bare `pipeline:` line WS1 emitted (back-compat)', () => {
  const body = `Implement this leaf.\npipeline: epic_branch=${BRANCH}\nmore text`
  assert.equal(parsePipelineBlock(body).epic_branch, BRANCH)
})

test('parse ignores unknown keys and bad ints', () => {
  assert.deepEqual(parsePipelineBlock('<!-- pipeline: epic=notanint depth=3 wave=2 -->'),
    { epic: null, depth: 3, epic_branch: null, dispatch: null, base: null })
})

test('depth=0 is preserved, not dropped as falsy', () => {
  assert.equal(parsePipelineBlock('<!-- pipeline: depth=0 -->').depth, 0)
})

test('format emits only present keys in a stable order', () => {
  assert.equal(formatPipelineBlock({ epic: 1685, depth: 2, epic_branch: BRANCH, dispatch: null }),
    `<!-- pipeline: epic=1685 depth=2 epic_branch=${BRANCH} -->`)
  assert.equal(formatPipelineBlock({ epic_branch: BRANCH }),
    `<!-- pipeline: epic_branch=${BRANCH} -->`)
  assert.equal(formatPipelineBlock({ depth: 0 }), '<!-- pipeline: depth=0 -->')
  assert.equal(formatPipelineBlock({}), null)
})

test('write appends a block to a body that has none', () => {
  const out = writePipelineBlock('Issue body.', { epic: 1685, depth: 1, epic_branch: BRANCH, dispatch: null })
  assert.match(out, /^Issue body\.\n\n<!-- pipeline: epic=1685 depth=1 epic_branch=/)
  assert.deepEqual(parsePipelineBlock(out), { epic: 1685, depth: 1, epic_branch: BRANCH, dispatch: null, base: null })
})

test('write is idempotent — same context twice is byte-identical', () => {
  const ctx = { epic: 1685, depth: 2, epic_branch: BRANCH }
  const once = writePipelineBlock('Body', ctx)
  const twice = writePipelineBlock(once, ctx)
  assert.equal(twice, once)
})

test('write replaces an existing block in place (no duplication)', () => {
  const start = writePipelineBlock('Body', { epic: 1, depth: 0, epic_branch: 'main' })
  const updated = writePipelineBlock(start, { depth: 1, epic_branch: BRANCH })
  // epic preserved from the merge, depth+branch updated, still exactly one block.
  assert.deepEqual(parsePipelineBlock(updated), { epic: 1, depth: 1, epic_branch: BRANCH, dispatch: null, base: null })
  assert.equal((updated.match(/<!-- pipeline:/g) || []).length, 1)
})

test('write upgrades a legacy bare line to the wrapped block', () => {
  const legacy = `Do the thing.\npipeline: epic_branch=${BRANCH}`
  const out = writePipelineBlock(legacy, { epic: 1685, depth: 3 })
  assert.match(out, /<!-- pipeline: epic=1685 depth=3 epic_branch=/)
  assert.doesNotMatch(out, /^pipeline:/m) // legacy line is gone
  assert.equal((out.match(/pipeline:/g) || []).length, 1)
})

test('write with empty context leaves a body without a block unchanged', () => {
  assert.equal(writePipelineBlock('Just text.', {}), 'Just text.')
})

test('a partial update with explicit nulls preserves siblings (the CLI write path)', () => {
  // parseTokens yields null for absent keys; `write depth=1` must NOT wipe epic/epic_branch.
  const start = writePipelineBlock('Body', { epic: 1685, depth: 0, epic_branch: BRANCH })
  const updated = writePipelineBlock(start, { epic: null, depth: 1, epic_branch: null })
  assert.deepEqual(parsePipelineBlock(updated), { epic: 1685, depth: 1, epic_branch: BRANCH, dispatch: null, base: null })
})

// ── #1923: `dispatch` — the trigger label a blocked child should be released with ────
// #1750 withholds the trigger label from a blocked child, which threw away the leaf-vs-split
// call the decomposer had already made. The wave scheduler then released everything with
// `delegate`, burning a decompose run to re-derive it — and free to re-classify the child
// differently than its parent planned. Carrying it on the block is what fixes that.
test('dispatch round-trips and stays absent when not set', () => {
  const out = writePipelineBlock('Body', { epic: 7, depth: 1, epic_branch: BRANCH, dispatch: 'work-this' })
  assert.match(out, /dispatch=work-this/)
  assert.equal(parsePipelineBlock(out).dispatch, 'work-this')
  // absent → null, so callers fall back to `delegate` and pre-existing epics are untouched
  assert.equal(parsePipelineBlock(writePipelineBlock('Body', { epic: 7 })).dispatch, null)
})

test('a partial update does not clobber a recorded dispatch', () => {
  const start = writePipelineBlock('Body', { epic: 7, depth: 0, dispatch: 'work-this' })
  const updated = writePipelineBlock(start, { depth: 1 })
  assert.equal(parsePipelineBlock(updated).dispatch, 'work-this', 'survives an unrelated update')
  assert.equal(parsePipelineBlock(updated).depth, 1)
})

// #2444 — an issue that QUOTES the block (in its prose, as documentation) must not be read as
// carrying one: the worker got epic_branch=… and its finish step died on `origin/…`.
test('a block shown in a code span or fence is an example, not the issue\'s context', () => {
  const quoted = 'Each child needs the hidden `<!-- pipeline: epic=N depth=1 epic_branch=… -->` block.'
  assert.deepEqual(parsePipelineBlock(quoted), { epic: null, depth: null, epic_branch: null, dispatch: null, base: null })
  const fenced = 'Format:\n```\n<!-- pipeline: epic=1 epic_branch=epic/1-x -->\n```\n'
  assert.equal(parsePipelineBlock(fenced).epic_branch, null)
})

test('the real block is found after a quoted example, and write leaves the example alone', () => {
  const body = 'Uses `<!-- pipeline: epic=N epic_branch=… -->`.\n\n<!-- pipeline: epic=7 depth=1 epic_branch=epic/7-x -->'
  assert.equal(parsePipelineBlock(body).epic_branch, 'epic/7-x')
  const out = writePipelineBlock(body, { depth: 2 })
  assert.ok(out.includes('`<!-- pipeline: epic=N epic_branch=… -->`'), 'example untouched')
  assert.ok(out.endsWith('<!-- pipeline: epic=7 depth=2 epic_branch=epic/7-x -->'))
  // A body with ONLY a quoted example gets a real block appended, not the example rewritten.
  const only = 'Uses `<!-- pipeline: epic=N -->`.'
  assert.equal(writePipelineBlock(only, { epic: 3 }), `${only}\n\n<!-- pipeline: epic=3 -->`)
})

test('a placeholder branch value reads as absent', () => {
  for (const v of ['…', '<slug>', '...x', '']) {
    assert.equal(parsePipelineBlock(`<!-- pipeline: epic=1 epic_branch=${v} -->`).epic_branch, null, v)
  }
  assert.equal(parsePipelineBlock('<!-- pipeline: epic_branch=epic/12-a.b_c -->').epic_branch, 'epic/12-a.b_c')
})

test('step=<k> parses and formats only when present (#3846 rolling tickets)', () => {
  assert.equal(parsePipelineBlock('<!-- pipeline: epic=9 depth=1 step=2 dispatch=work-this -->').step, 2)
  assert.equal('step' in parsePipelineBlock('<!-- pipeline: epic=9 depth=1 -->'), false)
  assert.equal(formatPipelineBlock({ epic: 9, depth: 1, step: 0 }), '<!-- pipeline: epic=9 depth=1 step=0 -->')
  assert.equal(formatPipelineBlock({ epic: 9, depth: 1 }), '<!-- pipeline: epic=9 depth=1 -->')
})

// covers: T11
test('step=none reads as \'none\' and survives a rewrite; other non-numbers stay null (#5720)', () => {
  assert.equal(parsePipelineBlock('<!-- pipeline: epic=9 step=none -->').step, 'none')
  assert.equal(parsePipelineBlock('<!-- pipeline: epic=9 step=x -->').step, null)
  const out = writePipelineBlock('extra\n\n<!-- pipeline: epic=9 step=none -->', { depth: 1 })
  assert.ok(out.endsWith('<!-- pipeline: epic=9 depth=1 step=none -->'), out)
})

test('base=main parses and formats (#3504)', () => {
  assert.equal(parsePipelineBlock('<!-- pipeline: epic=1 base=main -->').base, 'main')
  assert.equal(formatPipelineBlock({ epic: 1, base: 'main' }), '<!-- pipeline: epic=1 base=main -->')
})

test('#5731 T4 ownPipelineLine: the raw first wrapped block outside code, never a quoted one, null when none', () => {
  const own = '<!--  pipeline: epic=10 depth=1 -->'
  assert.equal(ownPipelineLine(`Quoted: \`<!-- pipeline: epic=99 -->\`\n\n${own}`), own)
  assert.equal(ownPipelineLine('Only quoted: `<!-- pipeline: epic=99 -->`'), null)
  assert.equal(ownPipelineLine('no line at all'), null)
  assert.equal(ownPipelineLine(undefined), null)
})
