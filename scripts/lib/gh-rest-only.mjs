// gh-rest-only.mjs — find GraphQL-backed `gh` calls in scripts a chat can run (#4625).
//
// WHY. Inside a Claude Code chat GitHub's GraphQL API answers 403, and `gh issue|pr|workflow|…`
// all go through GraphQL. `gh api repos/...` is plain REST and works everywhere. So a script a chat
// runs must not make a GraphQL-backed gh call — unless only CI ever reaches that line, which the
// line says with a `// gh-graphql-ok: <why>` comment.
//
// "A script a chat runs" = every scripts/…mjs named in .claude/skills|hooks|commands, CLAUDE.md or
// AGENTS.md, plus every .claude/hooks/*.mjs, plus everything those import (relative imports, followed
// transitively). Test files are skipped.
//
// KNOWN LIMIT: a call whose subcommand is a variable (`run('gh', args)` in handoff-exec.mjs) can't be
// judged statically; those are left to review.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

const SUB = 'issue|pr|workflow|label|run|search|repo|release|project|gist'
const HEAD = `(?:${SUB})'|api'\\s*,\\s*'graphql'`
// any function taking 'gh' first — exec('gh', [...]), execFileSync, realExec, sh, run…
const CALL_RE = new RegExp(`\\b\\w+\\(\\s*'gh'\\s*,\\s*\\[\\s*'(?:${HEAD})`, 'g')
// a gh wrapper taking the args array — gh([...]), realGh([...]), io.ghSend([...])
const WRAP_RE = new RegExp(`\\b\\w*gh\\w*\\(\\s*\\[\\s*'(?:${HEAD})`, 'g')
const SCRIPT_REF = /scripts\/[\w/.-]+\.mjs/g
const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+)['"](\.{1,2}\/[^'"]+\.mjs)['"]/gm

function walk(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else out.push(p)
  }
  return out
}

const isTest = (f) => f.endsWith('.test.mjs')

/** Repo-relative paths of every script a chat can reach (seeds + transitive relative imports). */
export function collectChatScripts(root) {
  const docs = [
    ...['skills', 'hooks', 'commands'].flatMap(d => walk(join(root, '.claude', d))),
    join(root, 'CLAUDE.md'), join(root, 'AGENTS.md'),
  ].filter(f => existsSync(f))
  const seeds = new Set()
  for (const f of docs) {
    const text = readFileSync(f, 'utf8')
    for (const m of text.matchAll(SCRIPT_REF)) seeds.add(resolve(root, m[0]))
  }
  for (const f of walk(join(root, '.claude', 'hooks'))) if (f.endsWith('.mjs')) seeds.add(resolve(f))
  const seen = new Set()
  const queue = [...seeds]
  while (queue.length) {
    const f = queue.shift()
    if (seen.has(f) || isTest(f) || !existsSync(f) || !statSync(f).isFile()) continue
    seen.add(f)
    const text = readFileSync(f, 'utf8')
    for (const m of text.matchAll(IMPORT_RE)) queue.push(resolve(dirname(f), m[1]))
  }
  return [...seen].map(f => relative(root, f)).sort()
}

/** Every `file:line` in `files` (repo-relative) making a GraphQL-backed gh call without a marker. */
export function scanGhGraphql(root, files) {
  const hits = []
  for (const file of files) {
    const text = readFileSync(join(root, file), 'utf8')
    const lines = text.split('\n')
    const found = new Set()
    for (const re of [CALL_RE, WRAP_RE]) {
      for (const m of text.matchAll(re)) {
        const lineNo = text.slice(0, m.index).split('\n').length
        const line = lines[lineNo - 1]
        if (/^\s*(\/\/|\*)/.test(line) || line.includes('// gh-graphql-ok:')) continue
        found.add(lineNo)
      }
    }
    for (const n of [...found].sort((a, b) => a - b)) hits.push(`${file}:${n}`)
  }
  return hits
}
