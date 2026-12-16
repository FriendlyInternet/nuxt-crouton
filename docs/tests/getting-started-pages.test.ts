import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// #3689 (part of #3163): the Getting started pages describe the path a new user takes from npm,
// not the development setup inside the crouton monorepo. Quick start stays the source of the
// commands; the other pages stay short and carry none of the old monorepo-only claims.

const contentDir = fileURLToPath(new URL('../content', import.meta.url))
const gsDir = join(contentDir, '1.getting-started')

const CAPS: Record<string, number> = {
  '1.index.md': 580,
  '3.installation.md': 980,
  '4.first-collection.md': 630
}
const GETTING_STARTED_BANNED = ['development version', 'npx crouton init', 'cd apps/', 'apps/my-app',
  'per folder between the CSS file', 'sign-in is not safe for production', 'and the config entries',
  'Sign up, create a team when asked']

/** Markdown without fenced code blocks (same count as guides-pages.test.ts). */
function prose(md: string): string {
  const out: string[] = []
  let fence: string | null = null
  for (const line of md.split('\n')) {
    const m = line.match(/^[ \t]*(`{3,})/)
    if (fence) {
      if (m && m[1] === fence && !line.trim().slice(fence.length)) fence = null
      continue
    }
    if (m) { fence = m[1]!; continue }
    out.push(line)
  }
  return out.join('\n')
}

function words(md: string): number {
  return prose(md).split(/\s+/).filter(Boolean).length
}

function walk(dir: string): string[] {
  const files: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) files.push(...walk(full))
    else if (name.endsWith('.md')) files.push(full)
  }
  return files
}

// covers: T1
describe('Getting started pages (#3689)', () => {
  for (const [file, cap] of Object.entries(CAPS)) {
    const md = readFileSync(join(gsDir, file), 'utf8')

    it(`${file} is at most ${cap} words of prose`, () => {
      expect(words(md)).toBeLessThanOrEqual(cap)
    })

    it(`${file} names none of the old monorepo-only claims`, () => {
      expect(GETTING_STARTED_BANNED.filter(s => md.includes(s))).toEqual([])
    })
  }
})

// covers: T2
describe('npm start command (#3689)', () => {
  it('no page under docs/content tells a reader to run `npx crouton init`', () => {
    const hits = walk(contentDir)
      .filter(f => readFileSync(f, 'utf8').includes('npx crouton init'))
      .map(f => relative(contentDir, f))
    expect(hits).toEqual([])
  })
})
