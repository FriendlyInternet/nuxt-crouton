// .github/labels.yml is applied to GitHub by labels.yml (crazy-max/ghaction-github-labeler)
// on every push to main. GitHub rejects a label description over 100 characters, and the
// labeler aborts the whole sync on the first rejection — so ONE long description silently
// froze every label change from 2026-10-19 on: `frontend` and others were never
// created, and `delegate` kept a description saying it starts the Claude pipeline while it
// routes to pi (#2427). These checks catch it on the PR instead of on main.
//
// Parsed with the same line regex the other scripts use for this file
// (apply-decompose-plan.mjs knownLabelsFromFile) rather than a YAML dependency the root
// package doesn't declare.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const file = join(dirname(fileURLToPath(import.meta.url)), '..', '.github', 'labels.yml')

function parseLabels(text) {
  const labels = []
  for (const line of text.split('\n')) {
    const name = line.match(/^-\s*name:\s*["']?(.+?)["']?\s*$/)
    if (name) {
      labels.push({ name: name[1] })
      continue
    }
    const desc = line.match(/^\s+description:\s*"(.*)"\s*$/) || line.match(/^\s+description:\s*'(.*)'\s*$/)
    if (desc && labels.length) labels[labels.length - 1].description = desc[1].replace(/\\"/g, '"')
  }
  return labels
}

const labels = parseLabels(readFileSync(file, 'utf8'))

test('labels.yml parses to a real list', () => {
  assert.ok(labels.length > 20, `only ${labels.length} labels parsed — the regex no longer matches the file`)
})

test('every label description fits GitHub\'s 100-character limit', () => {
  const tooLong = labels
    .filter(l => [...(l.description || '')].length > 100)
    .map(l => `${l.name} (${[...l.description].length} chars)`)
  assert.deepEqual(tooLong, [], `GitHub rejects these and the label sync stops: ${tooLong.join(', ')}`)
})

test('the urgent label exists with a short description (#3403)', () => {
  const u = labels.find(l => l.name === 'urgent')
  assert.ok(u, 'urgent label missing')
  assert.ok(u.description && [...u.description].length <= 100)
})

const INITIATIVES = [
  'initiative:layout-engine',
  'initiative:pages-experience',
  'initiative:dev-from-phone',
  'initiative:site-from-conversation',
  'initiative:pipeline-hands-off',
  'initiative:cheaper-models',
  'initiative:velo-launch',
  'initiative:kassa-production-ready',
  'initiative:the-loop',
  'initiative:maintenance',
]

// covers: T1
test('every listed initiative label exists with a description (#5803)', () => {
  for (const name of INITIATIVES) {
    const l = labels.find(x => x.name === name)
    assert.ok(l, `${name} missing from labels.yml`)
    assert.ok(l.description && l.description.trim().length > 0, `${name} has no description`)
  }
})

// covers: T2, T3
test('every initiative:* name is lower case letters, digits and dashes (#5803)', () => {
  const found = labels.filter(l => l.name.startsWith('initiative:'))
  assert.deepEqual(found.map(l => l.name).sort(), [...INITIATIVES].sort(), 'the initiative:* labels in labels.yml and INITIATIVES must be the same set')
  const bad = found.map(l => l.name).filter(n => !/^initiative:[a-z0-9-]+$/.test(n))
  assert.deepEqual(bad, [])
})

test('label names are unique', () => {
  const seen = new Set()
  const dupes = labels.map(l => l.name.toLowerCase()).filter(n => seen.has(n) || !seen.add(n))
  assert.deepEqual(dupes, [])
})
