#!/usr/bin/env node
// answer-leak.mjs — did the model read the answer keys? (#5909, epic #5732)
//
// Every file in scripts/eval-golden/answers/ carries a marker line (answers/MARKER). The model's
// copy never holds that folder, so the marker showing up in what the model saw or produced (its
// session record, its output, its row.json) means it went and found the answers anyway. The score
// job runs this after the task's own check; dispatch.mjs score turns a hit into FAIL "read the answers".
//
// Raw bytes (a Buffer search), so a binary file counts too. For a session file (`.jsonl`) each hit
// also says whether it sits on a `"role":"toolResult"` line — a file the model read with pi's tools.
// The marker itself is never printed.
//
//   node scripts/eval-golden/answer-leak.mjs check --marker-file <path> [--require-session <dir>] <dir>…
//
// Exit 0: no hit. Exit 3: the marker was found (one `hit: <path> [toolResult|other]` line each).
// Exit 1: the marker file is missing or malformed, or `--require-session <dir>` holds no non-empty
// `.jsonl` file at any depth (the model ran but its record is missing, so the search proves nothing).
//
// Dependency-free (node built-ins only), like the rest of scripts/eval-golden.
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export const MARKER_SHAPE = /^crouton-leak-canary-[0-9a-f]{40}$/
const TOOL_RESULT = /"role"\s*:\s*"toolResult"/

/** The marker from its file, trimmed; `{ error }` when missing or not the expected shape. */
export function readMarker(markerFile) {
  if (!markerFile || !existsSync(markerFile)) return { error: `marker file not found: ${markerFile}` }
  const marker = readFileSync(markerFile, 'utf8').trim()
  if (!MARKER_SHAPE.test(marker)) return { error: `marker file ${markerFile} does not hold one crouton-leak-canary- line` }
  return { marker }
}

/** Every regular file under dir, any depth (symlinks skipped; a missing dir yields nothing). */
function filesUnder(dir) {
  const out = []
  const walk = (d) => {
    let ents = []
    try { ents = readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of ents) {
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.isFile()) out.push(p)
    }
  }
  let st
  try { st = lstatSync(dir) } catch { return out }
  if (st.isFile()) return [dir]
  if (st.isDirectory()) walk(dir)
  return out
}

/** True when dir holds a non-empty `.jsonl` file at any depth. */
export function hasSessionRecord(dir) {
  return filesUnder(dir).some((p) => p.endsWith('.jsonl') && lstatSync(p).size > 0)
}

/**
 * Searches every file under each dir for the marker.
 * @returns {{ files: number, bytes: number, hits: { path: string, where: 'toolResult'|'other' }[] }}
 */
export function searchForMarker({ marker, dirs }) {
  const needle = Buffer.from(marker, 'utf8')
  const result = { files: 0, bytes: 0, hits: [] }
  for (const p of (dirs || []).flatMap(filesUnder)) {
    const seen = inspectFile(p, needle, marker)
    if (!seen) continue
    result.files++
    result.bytes += seen.size
    if (seen.where) result.hits.push({ path: p, where: seen.where })
  }
  return result
}

/** One file: its size, and where the marker sits (null = not in it). Unreadable → null. */
function inspectFile(p, needle, marker) {
  let buf
  try { buf = readFileSync(p) } catch { return null }
  if (buf.indexOf(needle) === -1) return { size: buf.length, where: null }
  return { size: buf.length, where: p.endsWith('.jsonl') && onToolResultLine(buf, marker) ? 'toolResult' : 'other' }
}

/** True when a line holding the marker is a `"role":"toolResult"` session line. */
function onToolResultLine(buf, marker) {
  return buf.toString('utf8').split('\n').some((l) => l.includes(marker) && TOOL_RESULT.test(l))
}

/** The printed report: never the marker itself. */
export function formatReport({ files, bytes, hits }) {
  return [
    `searched ${files} files (${bytes} bytes) for the answer marker: found in ${hits.length}`,
    ...hits.map((h) => `hit: ${h.path} [${h.where}]`),
  ].join('\n')
}

function parseArgs(argv) {
  const out = { dirs: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--marker-file' || a === '--require-session') { out[a.slice(2)] = argv[++i]; continue }
    out.dirs.push(a)
  }
  return out
}

export function main(argv, log = console.log, err = console.error) {
  const [cmd, ...rest] = argv
  if (cmd !== 'check') {
    err('usage: answer-leak.mjs check --marker-file <path> [--require-session <dir>] <dir>…')
    return 1
  }
  const a = parseArgs(rest)
  const m = readMarker(a['marker-file'])
  if (m.error) {
    err(`answer-leak: ${m.error}`)
    return 1
  }
  if (a['require-session'] !== undefined && !hasSessionRecord(a['require-session'])) {
    err(`answer-leak: the model ran but ${a['require-session']} holds no non-empty .jsonl session record — the search would prove nothing`)
    return 1
  }
  const r = searchForMarker({ marker: m.marker, dirs: a.dirs })
  log(formatReport(r))
  return r.hits.length > 0 ? 3 : 0
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  process.exit(main(process.argv.slice(2)))
}
