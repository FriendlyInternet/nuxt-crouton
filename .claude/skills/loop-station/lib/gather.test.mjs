/**
 * Tests for the Loop Station gather's descriptions row (#5237).
 *   node --test .claude/skills/loop-station/lib/gather.test.mjs
 *
 * Every skill/agent `description:` line loads on every run, so it is always-on
 * cost. It counts in `alwaysOnTokens` ONLY: the same text is already inside each
 * skill, so it must stay out of totals, byKind/byLayer, artifactCount, the
 * redundancy measure and the oversized list. Runs the real `gather()` on a
 * fixture root (no agents dir), with the estimate counter forced.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { gather, DESCRIPTIONS_PATH } from '../gather.mjs'
import { heuristicTokens } from './tokens.mjs'

const longDesc = Array.from({ length: 3500 }, (_, i) => `word${i}`).join(' ') // > 4,000 est. tokens
const shortDesc = 'Do the small thing when asked.'

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'ls-gather-'))
  writeFileSync(join(root, 'CLAUDE.md'), '# Root\n\nAlways-on rules for every run.\n')
  mkdirSync(join(root, '.claude/skills/big'), { recursive: true })
  mkdirSync(join(root, '.claude/skills/small'), { recursive: true })
  writeFileSync(
    join(root, '.claude/skills/big/SKILL.md'),
    `---\nname: big\ndescription: ${longDesc}\nlayer: method\n---\n\n# Big\n\nBody text.\n`
  )
  writeFileSync(
    join(root, '.claude/skills/small/SKILL.md'),
    `---\nname: small\ndescription: ${shortDesc}\nlayer: stack\n---\n\n# Small\n\nBody text.\n`
  )
  return root
}

test('gather adds one descriptions row that counts in alwaysOnTokens only', async () => {
  const root = fixture()
  try {
    const r = await gather({
      root,
      env: { LOOP_STATION_FORCE_HEURISTIC: '1', LOOP_STATION_COMMIT: 'fixture', LOOP_STATION_NOW: '2026-12-15T00:00:00.000Z' }
    })

    assert.equal(r.schema, 4)
    assert.equal(r.tokenizer, 'heuristic')
    assert.equal(r.tokenizerNote, 'LOOP_STATION_FORCE_HEURISTIC set')
    assert.equal(r.tokenizerModel, null)

    const rows = r.artifacts.filter((a) => a.kind === 'descriptions')
    assert.equal(rows.length, 1, 'exactly one descriptions row')
    const desc = rows[0]
    assert.equal(desc.path, DESCRIPTIONS_PATH)
    assert.equal(desc.alwaysOn, true)
    assert.equal(desc.tokens, heuristicTokens(`${longDesc}\n${shortDesc}`))
    assert.ok(desc.tokens > 4000, 'fixture description row is over the oversized limit')

    const claude = r.artifacts.find((a) => a.path === 'CLAUDE.md')
    assert.equal(r.totals.alwaysOnTokens, claude.tokens + desc.tokens, 'always-on = CLAUDE.md + descriptions')

    // Nowhere else.
    const files = r.artifacts.filter((a) => a.kind !== 'descriptions')
    assert.equal(r.totals.tokens, files.reduce((s, a) => s + a.tokens, 0), 'totals.tokens leaves it out')
    assert.equal(r.totals.artifactCount, files.length, 'artifactCount leaves it out')
    assert.equal(r.totals.byKind.descriptions, undefined, 'byKind leaves it out')
    const layerSum = Object.values(r.totals.byLayer).reduce((s, b) => s + b.tokens, 0)
    assert.equal(layerSum, r.totals.tokens, 'byLayer leaves it out')
    assert.equal(r.redundancy.selfByPath[DESCRIPTIONS_PATH], undefined, 'redundancy per-file leaves it out')
    assert.ok(
      !r.redundancy.topPairs.some((p) => p.a === DESCRIPTIONS_PATH || p.b === DESCRIPTIONS_PATH),
      'redundancy pairs leave it out'
    )
    assert.ok(
      !r.scorecard.length.oversized.some((o) => o.path === DESCRIPTIONS_PATH),
      'oversized list leaves it out'
    )
    assert.equal(r.scorecard.length.alwaysOnTokens, r.totals.alwaysOnTokens)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
