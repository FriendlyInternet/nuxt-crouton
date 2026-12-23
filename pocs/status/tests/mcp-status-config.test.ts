// The status app's real nuxt.config through the toolkit's setup rules (#4715): its own
// tools are served at /mcp, behind sign-in, with only the `status` consent line added (#5652).
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolveToolkitSetup } from '../../../packages/crouton-mcp-toolkit/lib/pages-handler'

vi.hoisted(() => {
  (globalThis as Record<string, unknown>).defineNuxtConfig = (c: unknown) => c
})

type Cfg = {
  extends: string[]
  croutonAuth: { mcpOAuth?: boolean, mcpScopes?: string[] }
  croutonMcpToolkit: Parameters<typeof resolveToolkitSetup>[0]
}

const locale = (code: string) =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../i18n/locales/${code}.json`, import.meta.url)), 'utf8'))

// covers: T6 (ticket case 6)
describe('status MCP config (#4715)', () => {
  it('serves the status tools at /mcp behind sign-in, with no warnings', async () => {
    const cfg = (await import('../nuxt.config')).default as unknown as Cfg
    const plan = resolveToolkitSetup(cfg.croutonMcpToolkit, false, () => [], cfg.croutonAuth.mcpOAuth, cfg.croutonAuth.mcpScopes)
    expect(plan.appToolsAtRoot).toBe(true)
    expect(plan.appTools?.dir).toBe('mcp-status')
    expect(plan.warnings).toEqual([])
    expect(cfg.extends).toContain('@fyit/crouton-mcp-toolkit')
    expect(cfg.croutonAuth.mcpScopes).toEqual(['status'])
    expect(plan.appTools?.scope).toBe('status')
  })

  // covers: T9 (#5652)
  it('each locale adds only the status consent line', () => {
    for (const code of ['en', 'fr', 'nl']) {
      const messages = locale(code)
      expect(Object.keys(messages)).toEqual(['auth'])
      expect(Object.keys(messages.auth)).toEqual(['consent'])
      expect(Object.keys(messages.auth.consent)).toEqual(['scopes'])
      expect(Object.keys(messages.auth.consent.scopes)).toEqual(['status'])
      expect(String(messages.auth.consent.scopes.status).trim()).not.toBe('')
    }
  })
})
