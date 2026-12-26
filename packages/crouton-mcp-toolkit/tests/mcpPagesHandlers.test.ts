/**
 * #4097 — the `/mcp` page-tools handler files themselves (the ones
 * `mcp:definitions:paths` loads in production), not only the lib they call.
 * Handler side: no sign-in token → 401 + `WWW-Authenticate` at the handler
 * middleware, and a tool reached without access is refused before it touches a
 * team, page or room.
 *
 * `defineMcpTool` / `defineMcpHandler` are @nuxtjs/mcp-toolkit auto-imports,
 * stubbed as identity so the real definitions can be imported. `lib/deps` is
 * mocked: its real collaborators run in crouton-collab's collabServerDoc.test.ts,
 * crouton-pages' page-live-source.test.ts and mcpPagesTeamLookup.test.ts, and
 * here they must never be called. `signInDeps` is replaced by fixed deps (its
 * real form needs crouton-auth's better-auth instance); `resolveSignInAccess`
 * runs for real. The redirect tools (#5023) get their own mocked
 * `redirectDeps`, so the no-access loop covers them too; so do the translation
 * tools (#5042) with a mocked `translationDeps`.
 */
import { describe, it, expect, vi } from 'vitest'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { createApp, eventHandler, toWebHandler, type H3Event } from 'h3'

const deps = vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>
  g.defineMcpTool = (def: unknown) => def
  g.defineMcpHandler = (def: unknown) => def
  const calls: string[] = []
  const spy = (name: string) => async () => { calls.push(name); return null }
  // Off by default, so every tool answers no-access; the site-info test turns them on
  const state = { signedIn: false, allowed: false }
  return {
    calls,
    state,
    pagesToolDeps: () => ({
      teams: { findTeam: spy('findTeam'), canEditPages: spy('canEditPages'), listUserTeams: spy('listUserTeams') },
      pages: { listTeamPagesForMcp: spy('listTeamPagesForMcp'), getStoredPageContentForMcp: spy('getStoredPageContentForMcp'), createPageForMcp: spy('createPageForMcp'), setHomePageForMcp: spy('setHomePageForMcp'), updatePageSettingsForMcp: spy('updatePageSettingsForMcp'), movePageForMcp: spy('movePageForMcp'), savePageContentForMcp: spy('savePageContentForMcp') },
      room: { readCollabRoomDoc: spy('readCollabRoomDoc'), updateCollabRoomDoc: spy('updateCollabRoomDoc') },
      registry: {},
      checkLayout: () => ({ ok: false, errors: ['unused'], warnings: [], notes: [] }),
      defaultLocale: 'en',
      pageTypes: ['pages:regular']
    }),
    pagesAccess: () => (state.signedIn ? { userId: 'u1', tokenId: 'c1' } : undefined),
    coreSettingsDeps: () => ({
      findTeam: async () => { calls.push('findTeam'); return state.signedIn ? { id: 't1', slug: 'team-a', name: 'A' } : null },
      can: async () => { calls.push('can'); return state.allowed }, updateTeam: spy('updateTeam'), slugTaken: spy('slugTaken'), defaultTeamSlug: () => { calls.push('defaultTeamSlug'); return undefined }, readThemeSettings: spy('readThemeSettings'), writeThemeSettings: spy('writeThemeSettings'), availablePresets: () => { calls.push('availablePresets'); return ['custom'] }, readSiteSettings: spy('readSiteSettings'), writeSiteSettings: spy('writeSiteSettings') }),
    redirectDeps: () => ({
      findTeam: async () => { calls.push('findTeam'); return state.signedIn ? { id: 't1', slug: 'team-a', name: 'A' } : null },
      can: async () => { calls.push('can'); return state.allowed }, listRedirects: spy('listRedirects'), findRedirect: spy('findRedirect'), findRedirectByFrom: spy('findRedirectByFrom'), createRedirect: spy('createRedirect'), updateRedirect: spy('updateRedirect'), invalidateRedirects: spy('invalidateRedirects'), recordActivity: spy('recordActivity') }),
    translationDeps: () => ({
      findTeam: async () => { calls.push('findTeam'); return state.signedIn ? { id: 't1', slug: 'team-a', name: 'A' } : null },
      can: async () => { calls.push('can'); return state.allowed }, supportedLocales: () => { calls.push('supportedLocales'); return ['en'] }, listTranslations: spy('listTranslations'), findSystemTranslation: spy('findSystemTranslation'), findTeamOverride: spy('findTeamOverride'), createOverride: spy('createOverride'), updateOverrideValues: spy('updateOverrideValues'), emitOperation: spy('emitOperation') })
  }
})

vi.mock('../server/mcp-pages/lib/deps', () => ({
  pagesToolDeps: deps.pagesToolDeps,
  pagesAccess: deps.pagesAccess
}))

vi.mock('../server/mcp-pages/lib/core-settings-deps', () => ({ coreSettingsDeps: deps.coreSettingsDeps, redirectDeps: deps.redirectDeps }))
vi.mock('../server/mcp-pages/lib/translations-deps', () => ({ translationDeps: deps.translationDeps }))

vi.mock('../server/mcp-pages/lib/auth', async (importOriginal) => {
  const real = await importOriginal<typeof import('../server/mcp-pages/lib/auth')>()
  return {
    ...real,
    signInDeps: async () => ({
      origin: 'https://velo.test',
      issuer: 'https://velo.test/api/auth',
      jwks: async () => ({ keys: [] }),
      findConsent: async () => { deps.calls.push('findConsent'); return null }
    })
  }
})

import pagesHandler from '../server/mcp-pages/index'
import listTeams from '../server/mcp-pages/tools/list-teams'
import listPages from '../server/mcp-pages/tools/list-pages'
import readPage from '../server/mcp-pages/tools/read-page'
import editPage from '../server/mcp-pages/tools/edit-page'
import addLayout from '../server/mcp-pages/tools/add-layout'
import listLayoutBlocks from '../server/mcp-pages/tools/list-layout-blocks'
import createPage from '../server/mcp-pages/tools/create-page'
import listPageOptions from '../server/mcp-pages/tools/list-page-options'
import setHomePage from '../server/mcp-pages/tools/set-home-page'
import updatePageSettings from '../server/mcp-pages/tools/update-page-settings'
import movePage from '../server/mcp-pages/tools/move-page'
import savePage from '../server/mcp-pages/tools/save-page'
import updateTeam from '../server/mcp-pages/tools/update-team'
import readTheme from '../server/mcp-pages/tools/read-theme'
import updateTheme from '../server/mcp-pages/tools/update-theme'
import readSiteInfo from '../server/mcp-pages/tools/read-site-info'
import updateSiteInfo from '../server/mcp-pages/tools/update-site-info'
import listRedirects from '../server/mcp-pages/tools/list-redirects'
import addRedirect from '../server/mcp-pages/tools/add-redirect'
import updateRedirect from '../server/mcp-pages/tools/update-redirect'
import listTranslations from '../server/mcp-pages/tools/list-translations'
import setTranslation from '../server/mcp-pages/tools/set-translation'
import { FAVICON_UPLOAD_ONLY, PUBLIC_SITE_ADMIN_ONLY } from '../server/mcp-pages/lib/core-settings'

type Tool = { name: string, inputSchema: Record<string, unknown>, handler: (args: any) => Promise<{ isError?: boolean, content: { text: string }[] }> }
const ALL = [listTeams, listPages, readPage, editPage, addLayout, listLayoutBlocks, createPage, listPageOptions, setHomePage, updatePageSettings, movePage, savePage, updateTeam, readTheme, updateTheme, readSiteInfo, updateSiteInfo, listRedirects, addRedirect, updateRedirect, listTranslations, setTranslation] as unknown as Tool[]

describe('/mcp page-tools handler definitions', () => {
  // covers: T6
  // covers: T2
  it('is the unnamed default handler with exactly the twenty-two tools (twelve page tools + update_team, read_theme, update_theme, read_site_info, update_site_info, list_redirects, add_redirect, update_redirect, list_translations, set_translation)', () => {
    const def = pagesHandler as unknown as { name?: string, tools: Tool[] }
    expect(def.name).toBeUndefined()
    expect(def.tools).toHaveLength(22)
    expect(def.tools.map(t => t.name).sort()).toEqual(['add_layout', 'add_redirect', 'create_page', 'edit_page', 'list_layout_blocks', 'list_page_options', 'list_pages', 'list_redirects', 'list_teams', 'list_translations', 'move_page', 'read_page', 'read_site_info', 'read_theme', 'save_page', 'set_home_page', 'set_translation', 'update_page_settings', 'update_redirect', 'update_site_info', 'update_team', 'update_theme'])
    expect(def.tools).toEqual(ALL)
  })

  // covers: T2
  it('no tool deletes a redirect: no tool name contains delete, and a redirect tool that mentions deleting says to switch it off instead', () => {
    const def = pagesHandler as unknown as { tools: (Tool & { description: string })[] }
    expect(def.tools.filter(t => /delete/i.test(t.name))).toEqual([])
    const redirectTools = def.tools.filter(t => /redirect/.test(t.name))
    expect(redirectTools).toHaveLength(3)
    for (const tool of redirectTools) {
      if (/delet/i.test(tool.description)) expect(tool.description, tool.name).toContain('instead of deleting')
    }
  })

  // covers: T2
  it('no tool deletes a translation: both translation tools say to set the text back instead', () => {
    const def = pagesHandler as unknown as { tools: (Tool & { description: string })[] }
    const translationTools = def.tools.filter(t => /translation/.test(t.name))
    expect(translationTools.map(t => t.name).sort()).toEqual(['list_translations', 'set_translation'])
    for (const tool of translationTools) expect(tool.description, tool.name).toContain('set the text back to its default instead')
  })

  // covers: T6
  it('lists no resources and no prompts, so the shared pool (collection registry, data-entry) never falls through', () => {
    const def = pagesHandler as unknown as { resources?: unknown, prompts?: unknown }
    // The toolkit only skips its shared-pool fallback when the field is an array
    expect(def.resources).toEqual([])
    expect(def.prompts).toEqual([])
  })

  // covers: T6
  it('the old named handler folder is gone', () => {
    expect(existsSync(resolve(__dirname, '../server/mcp-pages/handlers'))).toBe(false)
  })

  // covers: T6
  it('every team-scoped tool takes a team argument; list_teams, list_layout_blocks and list_page_options do not', () => {
    for (const tool of ALL) {
      const wants = !['list_teams', 'list_layout_blocks', 'list_page_options'].includes(tool.name)
      expect('team' in tool.inputSchema, tool.name).toBe(wants)
    }
  })

  // covers: T6
  it('the handler middleware answers 401 + WWW-Authenticate for /mcp with no token', async () => {
    const middleware = (pagesHandler as unknown as { middleware: (e: H3Event) => Promise<void> }).middleware
    let reached = false
    const app = createApp()
    app.use(eventHandler(async (event) => {
      await middleware(event)
      reached = true
      return 'passed'
    }))
    const res = await toWebHandler(app)(new Request('https://velo.test/mcp', { method: 'POST' }))
    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate')).toBe('Bearer resource_metadata="https://velo.test/.well-known/oauth-protected-resource/mcp", scope="pages offline_access"')
    expect(reached).toBe(false)
  })

  // covers: T6
  // covers: T2
  it('every tool without access is refused and touches no team, page or room', async () => {
    const args = { team: 'team-a', name: 'X Y', pageId: 'pA', locale: 'fr', action: 'insert', index: 0, blocks: [], layout: {}, title: 'T', slug: 't', visibility: 'members', parentId: null, order: 0 }
    for (const tool of ALL) {
      const res = await tool.handler(args)
      expect(res.isError, tool.name).toBe(true)
      expect(res.content[0]!.text, tool.name).toMatch(/Pas accès/)
    }
    expect(deps.calls).toEqual([])
  })

  // covers: T3
  it('update_site_info declares favicon and publicSiteEnabled and, through the handler, refuses both for a signed-in admin without writing', async () => {
    const tool = updateSiteInfo as unknown as Tool
    expect('favicon' in tool.inputSchema).toBe(true)
    expect('publicSiteEnabled' in tool.inputSchema).toBe(true)
    deps.state.signedIn = true
    deps.state.allowed = true
    try {
      const pub = await tool.handler({ team: 'team-a', publicSiteEnabled: true })
      expect(pub.isError).toBe(true)
      expect(pub.content[0]!.text).toContain(PUBLIC_SITE_ADMIN_ONLY)
      const fav = await tool.handler({ team: 'team-a', favicon: 'https://x/icon.png' })
      expect(fav.isError).toBe(true)
      expect(fav.content[0]!.text).toContain(FAVICON_UPLOAD_ONLY)
      expect(deps.calls).toContain('can')
      expect(deps.calls).not.toContain('writeSiteSettings')
    }
    finally {
      deps.state.signedIn = false
      deps.state.allowed = false
      deps.calls.length = 0
    }
  })
})
