/**
 * The skills digest and the weekly advisor never judge a skill from usage counts (#5535):
 * the count misses chats and skills read with the shell, so "unused" / "retire" would be false.
 *   node --test scripts/skills-digest-render.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (p) => readFileSync(join(ROOT, p), 'utf8')

test('T3: the rendered digest lists skills to re-check and never says retire / dead weight / CI invocations', () => {
  const out = mkdtempSync(join(tmpdir(), 'digest-'))
  try {
    execFileSync('node', ['.claude/skills/skills-digest/render.mjs', '.claude/skills/skills-digest/example.data.json', '--out-dir', out], {
      cwd: ROOT,
      stdio: 'pipe'
    })
    const files = readdirSync(out)
    const html = files.find((f) => f.endsWith('.html'))
    const txt = files.find((f) => f.endsWith('.txt') && !f.endsWith('.subject.txt'))
    assert.ok(html, `an HTML file was written (got ${files.join(', ')})`)
    assert.ok(txt, `a text file was written (got ${files.join(', ')})`)
    for (const f of [html, txt]) {
      const body = readFileSync(join(out, f), 'utf8')
      assert.match(body, /skills to re-check/i, `${f} has the re-check band`)
      assert.match(body, /crouton-ci-and-deploy-map/, `${f} lists the stale skill`)
      assert.doesNotMatch(body, /retire/i, `${f} says nothing about retiring`)
      assert.doesNotMatch(body, /dead.?weight/i, `${f} says nothing about dead weight`)
      assert.doesNotMatch(body, /CI invocation/i, `${f} shows no usage counts`)
    }
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
})

// The advisor step's prompt: from its `prompt: |` up to the next `- name:` step.
function advisorPrompt() {
  const yml = read('.github/workflows/weekly.yml')
  const start = yml.indexOf('You are the **Loop Station advisor**')
  assert.ok(start > 0, 'advisor prompt found in weekly.yml')
  const promptAt = yml.lastIndexOf('prompt: |', start)
  const next = yml.indexOf('- name:', start)
  return yml.slice(promptAt, next === -1 ? undefined : next)
}

test('T4: advisor, digest gather and the weekly advisor prompt do not read usage.jsonl', () => {
  assert.doesNotMatch(read('.claude/skills/loop-station/advisor.mjs'), /usage\.jsonl/)
  assert.doesNotMatch(read('.claude/skills/skills-digest/gather.mjs'), /usage\.jsonl/)
  const prompt = advisorPrompt()
  assert.doesNotMatch(prompt, /usage\.jsonl/)
  assert.doesNotMatch(prompt, /retire skill/i)
})

test('T5: gather writes `freshness`, render reads data.freshness, neither says deadWeight', () => {
  const gather = read('.claude/skills/skills-digest/gather.mjs')
  const render = read('.claude/skills/skills-digest/render.mjs')
  const dataObj = gather.slice(gather.indexOf('const data = {'))
  assert.match(dataObj.slice(0, dataObj.indexOf('}')), /\bfreshness\b/)
  assert.match(render, /data\.freshness/)
  assert.doesNotMatch(gather, /deadWeight/)
  assert.doesNotMatch(render, /deadWeight/)
})
