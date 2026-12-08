// #4975 — every file a pipeline rule names must exist in the repo, so the rules pages in
// docs/pipeline/rules/ cannot silently drift from the code they describe.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const NAME_RE = /[A-Za-z0-9_.\-]*[A-Za-z0-9_\-]\.(?:mjs|yml|sh|jq|json|ts|md)\b/g
const RULES_DIR = 'docs/pipeline/rules'

/** Every file name a rules text mentions (base names; paths are cut to the last segment). */
function namesIn(text) {
  const out = []
  text.split('\n').forEach((lineText, i) => {
    for (const m of lineText.match(NAME_RE) ?? []) out.push({ line: i + 1, name: m.split('/').pop() })
  })
  return out
}

/** The names in `text` that are not in `names` → [{ file, line, name }]. */
export function missingNames({ file, text, names }) {
  return namesIn(text).filter(n => !names.has(n.name)).map(n => ({ file, ...n }))
}

const message = ({ file, line, name }) => `${file}:${line} names ${name}, which is not in the repo`

function repoNames() {
  // --others --exclude-standard: a file this change adds counts before it is committed
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' }).split('\n').filter(Boolean)
  return new Set(files
    .filter(f => !f.startsWith('scripts/fixtures/') && !f.includes('_archive/'))
    .map(f => f.split('/').pop()))
}

// covers: T1
test('a rules text naming an existing script gives no miss; a bare .ts is ignored', () => {
  const names = new Set(['ci-detect.mjs'])
  assert.deepEqual(missingNames({ file: 'r.md', text: '- rule (ci-detect.mjs)', names }), [])
  assert.deepEqual(missingNames({ file: 'r.md', text: '- rule (ci-detect.mjs) for every `.ts` file', names }), [])
})

// covers: T2
test('a rules text naming a missing script gives one miss with file, line and name', () => {
  const names = new Set(['ci-detect.mjs'])
  const text = '- rule (ci-detect.mjs)\n- other rule (no-such-script.mjs)'
  const miss = missingNames({ file: 'docs/pipeline/rules/x.md', text, names })
  assert.deepEqual(miss, [{ file: 'docs/pipeline/rules/x.md', line: 2, name: 'no-such-script.mjs' }])
  const msg = message(miss[0])
  assert.match(msg, /docs\/pipeline\/rules\/x\.md/)
  assert.match(msg, /:2 /)
  assert.match(msg, /no-such-script\.mjs/)
})

// covers: T3
test('docs/pipeline/rules/*.md name only files that exist', () => {
  const names = repoNames()
  let found = 0
  const misses = []
  for (const f of readdirSync(RULES_DIR).filter(f => f.endsWith('.md')).sort()) {
    const file = join(RULES_DIR, f)
    const text = readFileSync(file, 'utf8')
    found += namesIn(text).length
    misses.push(...missingNames({ file, text, names }))
  }
  assert.ok(found > 100, `only ${found} file names found in ${RULES_DIR} — the scan is broken`)
  assert.deepEqual(misses, [], misses.map(message).join('\n'))
})
