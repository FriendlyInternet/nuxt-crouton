import { describe, it, expect, beforeAll } from 'vitest'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * #5935 — a theme that ships its own font file (an `@font-face` in its CSS)
 * must list that family in its `nuxt.config.ts` with `provider: 'none'`.
 * Otherwise `@nuxt/fonts` asks every font website for it, and one that is
 * down (Google's icon list timing out) fails the whole app build.
 */
const pkgDir = fileURLToPath(new URL('..', import.meta.url))
const FONT_FACE = /@font-face\s*{[^}]*font-family:\s*['"]?([^'";]+)/g

function cssFiles(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) return cssFiles(full)
    return entry.endsWith('.css') ? [full] : []
  })
}

function ownFamilies(theme: string): string[] {
  const names = new Set<string>()
  for (const file of cssFiles(join(pkgDir, theme, 'assets'))) {
    for (const m of readFileSync(file, 'utf8').matchAll(FONT_FACE)) names.add(m[1]!.trim())
  }
  return [...names]
}

const themes = readdirSync(pkgDir).filter(d =>
  d !== 'node_modules' && existsSync(join(pkgDir, d, 'nuxt.config.ts'))
)
const withOwnFonts = themes
  .map(theme => ({ theme, families: ownFamilies(theme) }))
  .filter(t => t.families.length > 0)

describe('themes with their own font files', () => {
  beforeAll(() => {
    ;(globalThis as any).defineNuxtConfig = (c: unknown) => c
  })

  // covers: T1
  it('finds at least one own font (ko-tech), so the scan cannot pass by finding nothing', () => {
    expect(withOwnFonts.flatMap(t => t.families)).toContain('ko-tech')
  })

  // covers: T1
  for (const { theme, families } of withOwnFonts) {
    it(`${theme} lists ${families.join(', ')} with provider 'none'`, async () => {
      const config = (await import(`../${theme}/nuxt.config.ts`)).default as any
      for (const name of families) {
        expect(config.fonts?.families ?? []).toContainEqual(
          expect.objectContaining({ name, provider: 'none' })
        )
      }
    })
  }
})
