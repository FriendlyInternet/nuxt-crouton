/**
 * #3881 / #4877 — the epic splitter's branch lookup must never pick up a branch set aside by
 * /fresh-branch (`archive/epic/9-x`). The lookup is `readEpicBranch` in scripts/epic-base.mjs: a
 * GitHub `matching-refs/heads/epic/<n>-` call, a prefix match on `refs/heads/`, so an archived
 * `refs/heads/archive/epic/9-x` can't match. These checks pin that shape and run the function.
 *
 *   node --test scripts/epic-branch-lookup.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readEpicBranch } from './epic-base.mjs'

const SRC = readFileSync(new URL('./epic-base.mjs', import.meta.url), 'utf8')
const WF = readFileSync(new URL('../.github/workflows/decompose-on-issue-pidev.yml', import.meta.url), 'utf8')

test('(8a) the lookup is anchored to refs/heads/epic/, and the splitter has no unanchored ls-remote', () => {
  assert.match(SRC, /matching-refs\/heads\/epic\/\$\{number\}-/, 'expected the anchored epic-branch lookup in epic-base.mjs')
  for (const l of WF.split('\n').filter(x => x.includes('ls-remote --heads'))) {
    assert.match(l, /ls-remote --heads \S+ "refs\/heads\//, `unanchored lookup: ${l.trim()}`)
  }
})

test('(8b) readEpicBranch asks for the epic/9- prefix and returns the epic branch without the refs/heads/ prefix', async () => {
  const seen = []
  const api = async (path) => { seen.push(path); return [{ ref: 'refs/heads/epic/9-x' }] }
  assert.deepEqual(await readEpicBranch(api, 'o/r', 9), { branch: 'epic/9-x' })
  assert.deepEqual(seen, ['repos/o/r/git/matching-refs/heads/epic/9-'])
  assert.deepEqual(await readEpicBranch(async () => [], 'o/r', 9), { branch: '' })
})
