import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

type Read = { path: string, expectIncludes?: string }
type RunReads = (reads: Read[], deps: {
  http: (method: string, path: string) => Promise<{ res: { status: number }, text: string }>
  getTeamId: () => Promise<string>
}) => Promise<string[]>

// The real smoke runner (plain .mjs, no type declarations) — loaded by URL, as
// packages/crouton-bookings/test/scheduled-emails-config.test.ts does.
const runnerUrl = new URL('../../../scripts/lib/smoke-reads.mjs', import.meta.url).href
const { runReads } = await import(runnerUrl) as { runReads: RunReads }

// The deploy smoke reads that pin <html lang> per locale (#4857), run through
// the real smoke runner against a fake HTTP that serves the given HTML.
const config = JSON.parse(readFileSync(new URL('../deploy.config.json', import.meta.url), 'utf8'))
const LOCALES = ['fr', 'nl', 'en']
const langReads = (config.smoke.reads as Read[])
  .filter(r => /^\/test1\/[a-z]{2}$/.test(r.path))

const head = (lang: string) =>
  `<!DOCTYPE html><html  lang="${lang}"><head>`
  + '<link rel="alternate" hreflang="nl" href="/test1/nl/welcome">'
  + '<link rel="alternate" hreflang="en" href="/test1/en/welcome">'
  + '<link rel="alternate" hreflang="fr" href="/test1/fr/welcome">'
  + '<title>Welkom | test1</title></head><body></body></html>'

function deps(htmlFor: (path: string) => string) {
  return {
    http: async (_method: string, path: string) => ({ res: { status: 200 }, text: htmlFor(path) }),
    getTeamId: async () => 'team-id'
  }
}

describe('velo smoke reads for <html lang>', () => {
  // covers: T2
  it('has exactly one /test1/<code> read per velo locale', () => {
    expect(langReads.map(r => r.path).sort()).toEqual(LOCALES.map(c => `/test1/${c}`).sort())
  })

  // covers: T2
  it('fails nl and en on today\'s broken HTML (every page says lang="fr")', async () => {
    const failures = await runReads(langReads, deps(() => head('fr')))
    expect(failures).toHaveLength(2)
    expect(failures.join('\n')).toContain('/test1/nl')
    expect(failures.join('\n')).toContain('/test1/en')
  })

  // covers: T2
  it('passes when each page says its own language', async () => {
    const failures = await runReads(langReads, deps(path => head(path.split('/').pop()!)))
    expect(failures).toEqual([])
  })
})
