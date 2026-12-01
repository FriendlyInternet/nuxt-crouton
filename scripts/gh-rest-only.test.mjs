// #4625 — scripts a chat runs must not make GraphQL-backed gh calls (GraphQL 403s in a chat).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { collectChatScripts, scanGhGraphql } from './lib/gh-rest-only.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

// covers: T1
test('no chat-run script makes a GraphQL-backed gh call (corpus scan)', () => {
  const files = collectChatScripts(ROOT)
  assert.ok(files.length > 50, `expected the chat-reachable set to be large, got ${files.length}`)
  const hits = scanGhGraphql(ROOT, files)
  assert.deepEqual(hits, [], `GraphQL-backed gh calls in chat-run scripts (use gh api repos/…, or mark a CI-only line \`// gh-graphql-ok: <why>\`):\n${hits.join('\n')}`)
})

// covers: T2
test('the rule on fixtures: seeds, import closure, call shapes, marker, unnamed script', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'gh-rest-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const put = (p, s) => { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), s) }
  put('.claude/skills/x/SKILL.md', 'Run `node scripts/a.mjs`.\n')
  put('scripts/a.mjs', "import { b } from './lib/b.mjs'\nexport const a = b\n")
  put('scripts/lib/b.mjs', [
    "import { execFileSync } from 'node:child_process'", // 1
    "execFileSync('gh', ['issue', 'view', '1']) // gh-graphql-ok: ci", // 2 marked
    "execFileSync('gh', ['issue', 'view', '1'])", // 3 hit
    "realExec('gh', ['issue', 'comment'])", // 4 hit
    'gh(', // 5 hit (call head split over two lines)
    "  ['pr', 'list'])",
    "gh(['api', 'graphql', '-f', 'q'])", // 7 hit
    "gh(['api', 'repos/o/r/issues/1'])", // 8 REST, fine
    "// execFileSync('gh', ['issue', 'view'])", // 9 comment
    'export const b = 1',
  ].join('\n'))
  put('scripts/c.mjs', "execFileSync('gh', ['issue', 'view', '1'])\n") // nothing names it
  const files = collectChatScripts(root)
  assert.deepEqual(files, ['scripts/a.mjs', 'scripts/lib/b.mjs'])
  assert.deepEqual(scanGhGraphql(root, files), ['scripts/lib/b.mjs:3', 'scripts/lib/b.mjs:4', 'scripts/lib/b.mjs:5', 'scripts/lib/b.mjs:7'])
})
