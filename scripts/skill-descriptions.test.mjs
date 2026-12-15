// Every skill/agent description stays short (#5183). Every chat and every pi run that loads
// skills gets the full list of descriptions before any work starts, so their length is a
// per-run cost. This keeps each one at most 250 characters, on one line, and keeps the
// total under 16,000. It reuses the generator's parser (no third frontmatter parser).
//
// Run: node --test scripts/skill-descriptions.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { join, relative, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseFrontmatter, hasFrontmatter } from './gen-skills-doc.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SKILLS = join(ROOT, '.claude/skills')
const AGENTS = join(ROOT, '.claude/agents')

const MAX_LEN = 250
const MAX_TOTAL = 16000

// Files with no frontmatter on purpose. pi-operating-contract.md is pasted word for word at the
// top of every pi prompt, so it must never gain one.
const NO_FRONTMATTER = [
  '.claude/skills/crouton.md',
  '.claude/skills/i18n-audit.md',
  '.claude/agents/CLAUDE.md',
  '.claude/agents/_pipeline-rules.md',
  '.claude/agents/_worker-checks.md',
  '.claude/agents/pi-operating-contract.md',
]

function inScopeFiles() {
  const out = []
  for (const entry of readdirSync(SKILLS)) {
    const p = join(SKILLS, entry)
    if (statSync(p).isDirectory()) {
      const f = join(p, 'SKILL.md')
      if (existsSync(f)) out.push(f)
    } else if (entry.endsWith('.md')) out.push(p)
  }
  for (const entry of readdirSync(AGENTS)) {
    if (entry.endsWith('.md')) out.push(join(AGENTS, entry))
  }
  return out.map(f => ({ path: relative(ROOT, f), text: readFileSync(f, 'utf8') }))
}

const files = inScopeFiles()
const withFm = files.filter(f => hasFrontmatter(f.text))

test('the six no-frontmatter files exist and are still frontmatter-free', () => {
  for (const p of NO_FRONTMATTER) {
    const f = files.find(x => x.path === p)
    assert.ok(f, `${p} is missing from the scan`)
    assert.equal(hasFrontmatter(f.text), false, `${p} gained frontmatter — it must stay without`)
  }
})

test('every description is non-empty, at most 250 characters, and the total is at most 16,000', () => {
  assert.ok(withFm.length > 60, `scanned only ${withFm.length} files with frontmatter — the scan found nothing real`)
  const failures = []
  let total = 0
  for (const f of withFm) {
    const d = parseFrontmatter(f.text).description ?? ''
    total += d.length
    if (!d) failures.push(`${f.path}: empty description`)
    else if (d.length > MAX_LEN) failures.push(`${f.path}: ${d.length} chars`)
  }
  console.log(`skill-descriptions: ${withFm.length} files, ${total} description characters in total`)
  assert.deepEqual(failures, [], `${failures.length} description(s) break the ${MAX_LEN}-char rule:\n${failures.join('\n')}`)
  assert.ok(total <= MAX_TOTAL, `descriptions total ${total} characters (limit ${MAX_TOTAL})`)
})

test('no unquoted description contains a space then hash (YAML cuts it off there)', () => {
  const failures = []
  for (const f of withFm) {
    const fm = f.text.match(/^---\n([\s\S]*?)\n---/)[1]
    const line = fm.split('\n').find(l => /^description:/.test(l))
    if (!line) continue
    const value = line.replace(/^description:\s*/, '')
    if (/^["']/.test(value)) continue
    if (/\s#/.test(value)) failures.push(f.path)
  }
  assert.deepEqual(failures, [], `unquoted " #" in description (the model sees it cut off):\n${failures.join('\n')}`)
})
