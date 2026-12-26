// The new crate never names the old crate's database, storage or ids (#5804).
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('..', import.meta.url))
const wranglerText = readFileSync(`${root}wrangler.jsonc`, 'utf8')
const pkg = JSON.parse(readFileSync(`${root}package.json`, 'utf8')) as { scripts: Record<string, string> }

// JSONC → JSON: drop // comments outside strings (urls contain "//" inside strings).
function parseJsonc(text: string) {
  let out = ''
  let inStr = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (inStr) {
      out += c
      if (c === '\\') out += text[++i] ?? ''
      else if (c === '"') inStr = false
    }
    else if (c === '"') { inStr = true; out += c }
    else if (c === '/' && text[i + 1] === '/') { while (i < text.length && text[i] !== '\n') i++; out += '\n' }
    else out += c
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'))
}
const wrangler = parseJsonc(wranglerText)

const OLD_NAMES = ['crate-db', 'crate-staging-db', 'crate-blob', 'crate-staging-blob']
const OLD_IDS = ['2381e2df-be6b-4b79-bdf4-5fb34e1745dd', '76d7981aca854f5d96659e2441ce8e38']
const wholeName = (name: string) => new RegExp(`(?<![\\w-])${name}(?![\\w-])`)

const dbNames = [
  wrangler.d1_databases?.[0]?.database_name,
  wrangler.env?.staging?.d1_databases?.[0]?.database_name
]

describe('the old crate is never named (#5804)', () => {
  it('uses the two new database names', () => {
    expect(dbNames).toEqual(['crate-v2-db', 'crate-v2-staging-db'])
  })

  for (const name of OLD_NAMES) {
    it(`wrangler.jsonc and every package.json script avoid "${name}"`, () => {
      expect(wranglerText).not.toMatch(wholeName(name))
      for (const [script, cmd] of Object.entries(pkg.scripts)) {
        expect(cmd, script).not.toMatch(wholeName(name))
      }
    })
  }

  it('the whole-name check lets crate-v2-db through but catches crate-db', () => {
    expect('apply crate-v2-db --remote').not.toMatch(wholeName('crate-db'))
    expect('apply crate-db --remote').toMatch(wholeName('crate-db'))
  })

  it('wrangler.jsonc carries neither old id', () => {
    for (const id of OLD_IDS) expect(wranglerText).not.toContain(id)
  })

  it('every migrate / seed target in package.json is one of the two database names', () => {
    const targets: string[] = []
    for (const cmd of Object.values(pkg.scripts)) {
      for (const m of cmd.matchAll(/d1 migrations apply\s+(\S+)/g)) targets.push(m[1]!)
      for (const m of cmd.matchAll(/crouton-seed\s+--db\s+(\S+)/g)) targets.push(m[1]!)
    }
    expect(targets.length).toBeGreaterThanOrEqual(7)
    for (const t of targets) expect(dbNames).toContain(t.replace(/["\\]/g, ''))
    // and every --migrate wrapper names a d1 migrations apply
    for (const cmd of Object.values(pkg.scripts)) {
      for (const m of cmd.matchAll(/--migrate\s+\\?"([^"\\]+)/g)) expect(m[1]).toMatch(/d1 migrations apply (crate-v2-db|crate-v2-staging-db)\b/)
    }
  })

  it('has no kv_namespaces in either scope', () => {
    expect(wrangler.kv_namespaces).toBeUndefined()
    expect(wrangler.env?.staging?.kv_namespaces).toBeUndefined()
    expect(wranglerText).not.toMatch(/"kv_namespaces"/)
  })
})
