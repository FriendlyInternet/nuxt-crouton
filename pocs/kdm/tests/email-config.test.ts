// T6 (#4596) — kdm turns crouton-email on, so sign-up asks to confirm the address by mail
// (crouton-auth's isEmailVerificationRequired is `!!runtimeConfig.public.crouton.email`).
// Reads the real nuxt.config.ts (evaluated, not grepped), package.json and deploy.config.json.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'

const app = resolve(__dirname, '..')
const json = (p: string) => JSON.parse(readFileSync(resolve(app, p), 'utf8'))

let config: any
beforeAll(() => {
  ;(globalThis as any).defineNuxtConfig = (c: unknown) => c
  config = createRequire(import.meta.url)('../nuxt.config.ts').default
})

describe('kdm — e-mail confirmation on (#4596)', () => {
  // covers: T6
  it('T6 extends crouton-email, sets the brand and sender, depends on it and deploys it', () => {
    expect(config.extends).toContain('@fyit/crouton-email')
    expect(!!config.runtimeConfig.public.crouton.email).toBe(true)
    expect(config.runtimeConfig.public.crouton.email.brand.name).toBe('Kasper Demeulemeester')
    expect(config.runtimeConfig.email.from).toBe('noreply@messages.friendlyinter.net')
    expect(json('package.json').dependencies['@fyit/crouton-email']).toBe('workspace:*')
    expect(json('deploy.config.json').layerPackages.split(/\s+/)).toContain('@fyit/crouton-email')
  })
})
