#!/usr/bin/env node
// Turn `git status --porcelain` (v1) output into the two path lists the worker finish step
// replays onto the rebuilt branch (#5290):
//   changedPaths — every touched path; a rename gives BOTH its old and its new path, so the
//                  old one reaches the replay loop at all.
//   deletedPaths — every deleted path plus the OLD side of every rename, so the replay
//                  `git rm`s it. Before #5290 only `D` lines were read, and a `git mv`
//                  left the old copy on the PR (pocs/kdm kept next to apps/kdm, #5288).
// Copies (`C`) are changed-only: the source stays. Quoted paths (`"a b" -> "c d"`) are out of
// scope — the inline sed/grep this replaces did not unquote them either.
// Both lists are deduped, sorted and newline-terminated; '' (never a lone '\n') for none.

import { fileURLToPath } from 'node:url'
import { realpathSync } from 'node:fs'

function parse(text) {
  const out = []
  for (const line of String(text || '').split('\n')) {
    if (line.length < 4) continue
    const xy = line.slice(0, 2)
    const rest = line.slice(3)
    const arrow = rest.indexOf(' -> ')
    if (arrow !== -1 && /[RC]/.test(xy)) {
      out.push({ xy, old: rest.slice(0, arrow), path: rest.slice(arrow + 4) })
    } else {
      out.push({ xy, old: null, path: rest })
    }
  }
  return out
}

function serialize(paths) {
  const list = [...new Set(paths.filter(Boolean))].sort()
  return list.length ? list.join('\n') + '\n' : ''
}

export function changedPaths(text) {
  const paths = []
  for (const e of parse(text)) {
    if (e.old) paths.push(e.old)
    paths.push(e.path)
  }
  return serialize(paths)
}

export function deletedPaths(text) {
  const paths = []
  for (const e of parse(text)) {
    if (e.xy.includes('R') && e.old) paths.push(e.old)
    else if (e.xy === ' D' || e.xy === 'D ') paths.push(e.path)
  }
  return serialize(paths)
}

function isMain() {
  try {
    return process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isMain()) {
  const mode = process.argv[2]
  const fn = mode === 'changed' ? changedPaths : mode === 'deleted' ? deletedPaths : null
  if (!fn) {
    process.stderr.write('usage: node porcelain-paths.mjs changed|deleted < porcelain\n')
    process.exit(2)
  }
  let input = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', (c) => { input += c })
  process.stdin.on('end', () => { process.stdout.write(fn(input)) })
}
