// T1 (#5888) — kdm runs in Nuxt 5 mode on Nuxt 4 and keeps server auto-imports. The dev-server viteEnvironmentApi setting now comes from crouton-collab (#5951). Reads the real nuxt.config.ts (evaluated, not grepped).
import { createRequire } from 'node:module'
import { beforeAll, describe, expect, it } from 'vitest'

let config: any
beforeAll(async () => {
  ;(globalThis as any).defineNuxtConfig = (c: unknown) => c
  // Node loads nuxt.config.ts itself, so vite never needs ../.nuxt/tsconfig.json (absent before `nuxt prepare`).
  config = createRequire(import.meta.url)('../nuxt.config.ts').default
})

// covers: T1
describe('kdm — Nuxt 5 mode (#5888)', () => {
  it('turns on Nuxt 5 mode', () => {
    expect(config.future?.compatibilityVersion).toBe(5)
  })

  it('keeps server auto-imports on', () => {
    expect(config.experimental?.nitroAutoImports).toBe(true)
  })
})
