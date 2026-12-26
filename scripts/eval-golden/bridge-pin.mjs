#!/usr/bin/env node
// bridge-pin.mjs — the Model test set's own pi + pi-claude-bridge pair (#5791, epic #5732).
//
// The test set (eval-golden.yml, `work` job only) runs a newer pi together with a newer Claude
// link add-on than the pipeline: pi-claude-bridge@0.9.3 does not pass the system prompt on under
// pi 1.11.0. Both versions live ONCE, in pins.json next to candidates.json. The committed
// .pi/settings.json is never edited: the job rewrites the bridge entry in ITS OWN checkout, before
// setup-pi installs what the settings list.
//
// Pure core + thin CLI, dependency-free (node built-ins only), like candidates.mjs.
//
//   node scripts/eval-golden/bridge-pin.mjs versions                  → pi=1.11.0 / bridge=0.13.4
//   node scripts/eval-golden/bridge-pin.mjs rewrite --settings .pi/settings.json [--version X]
//        → changes only the npm:pi-claude-bridge@… packages entry (default version: pins.json)
//   node scripts/eval-golden/bridge-pin.mjs installed --dir .pi/npm   → the version pi installed
//
// Any error exits 1 with the message on stderr and nothing on stdout.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export const BRIDGE = 'pi-claude-bridge'
const ENTRY = new RegExp(`^npm:${BRIDGE}(@[^@]*)?$`)
const VERSION = /^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/

/** The parsed pins.json next to this file, checked: `{ pi, bridge }`. */
export function loadPins(text = readFileSync(new URL('./pins.json', import.meta.url), 'utf8')) {
  const p = JSON.parse(text)
  for (const k of ['pi', BRIDGE]) {
    if (typeof p?.[k] !== 'string' || !VERSION.test(p[k])) throw new Error(`pins.json: ${k} must be an exact version, got ${JSON.stringify(p?.[k])}`)
  }
  return { pi: p.pi, bridge: p[BRIDGE] }
}

/**
 * PURE. The settings text with only the pi-claude-bridge packages entry set to `version`.
 * Works on the raw text so every other byte stays as it was. Throws when the entry is missing
 * or ambiguous.
 */
export function rewriteSettings(text, version) {
  if (typeof version !== 'string' || !VERSION.test(version)) throw new Error(`version must be an exact version, got ${JSON.stringify(version)}`)
  const before = JSON.parse(text)
  const pkgs = Array.isArray(before?.packages) ? before.packages : null
  if (!pkgs) throw new Error('settings have no packages list')
  const hits = pkgs.map((p, i) => [p, i]).filter(([p]) => typeof p === 'string' && ENTRY.test(p))
  if (hits.length === 0) throw new Error(`settings have no npm:${BRIDGE} entry in packages`)
  if (hits.length > 1) throw new Error(`settings have ${hits.length} npm:${BRIDGE} entries in packages`)
  const [old, index] = hits[0]
  const quoted = JSON.stringify(old)
  const at = text.indexOf(quoted)
  if (at < 0 || text.indexOf(quoted, at + 1) >= 0) throw new Error(`the entry ${quoted} must appear exactly once in the settings text`)
  const next = `npm:${BRIDGE}@${version}`
  const out = text.slice(0, at) + JSON.stringify(next) + text.slice(at + quoted.length)
  // the effect, asserted: exactly that one entry changed
  const after = JSON.parse(out)
  if (after.packages[index] !== next) throw new Error('rewrite did not land on the bridge entry')
  return out
}

/** The version pi installed under `<dir>/node_modules/pi-claude-bridge`, or null. */
export function installedVersion(dir) {
  try {
    const v = JSON.parse(readFileSync(join(dir, 'node_modules', BRIDGE, 'package.json'), 'utf8')).version
    return typeof v === 'string' && v.trim() ? v.trim() : null
  } catch {
    return null
  }
}

// ── CLI ──────────────────────────────────────────────────────────────────────
function arg(argv, name) {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') ? argv[i + 1] : undefined
}

export function main(argv) {
  const [cmd, ...rest] = argv
  switch (cmd) {
    case 'versions': {
      const p = loadPins()
      return `pi=${p.pi}\nbridge=${p.bridge}\n`
    }
    case 'rewrite': {
      const file = arg(rest, 'settings')
      if (!file) throw new Error('rewrite needs --settings <file>')
      const version = arg(rest, 'version') ?? loadPins().bridge
      const out = rewriteSettings(readFileSync(file, 'utf8'), version)
      writeFileSync(file, out)
      return `${file}: npm:${BRIDGE}@${version}\n`
    }
    case 'installed': {
      const dir = arg(rest, 'dir')
      if (!dir) throw new Error('installed needs --dir <.pi/npm>')
      const v = installedVersion(dir)
      if (!v) throw new Error(`no ${BRIDGE} installed under ${dir}`)
      return `${v}\n`
    }
    default:
      throw new Error(`unknown command ${JSON.stringify(cmd)} — versions | rewrite | installed`)
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  let out
  try {
    out = main(process.argv.slice(2))
  } catch (e) {
    console.error(`bridge-pin.mjs: ${e.message}`)
    process.exit(1)
  }
  process.stdout.write(out)
}
