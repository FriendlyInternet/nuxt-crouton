// @vitest-environment node
//
// The rule (#4541): the "Manage site" menu has exactly one Pages item, and it
// opens the Pages admin at /admin/<team>/workspace (from crouton-pages'
// adminRoutes). The old hand-written item to /admin/<team>/pages 404'd.
// Also checks the real Nav component builds its menu through this function,
// so a hand-written list can't creep back in.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, it, expect, vi } from 'vitest'
import type { DropdownMenuItem } from '@nuxt/ui'
import { buildAdminMenuGroups } from '../app/utils/admin-menu'

// app.config.ts calls Nuxt's defineAppConfig global; outside Nuxt it is identity.
vi.hoisted(() => { (globalThis as any).defineAppConfig = (c: unknown) => c })
const { default: appConfig } = await import('../app/app.config')

const t = (key: string) => key
const prefix = '/admin/kdm'
const flat = (groups: DropdownMenuItem[][]) => groups.flat()

// crouton-pages' real admin routes, as shipped in app.config.ts
const pagesRoutes = ((appConfig as any).croutonApps.pages.adminRoutes as any[])
  .filter(r => !r.hidden)
  .map(r => ({ label: r.label, icon: r.icon, path: r.path }))

describe('Manage site admin menu (#4541)', () => {
  it('T1 — has exactly one Pages item, linking to the workspace, none to /pages', () => {
    expect(pagesRoutes).toContainEqual(expect.objectContaining({ path: '/workspace', label: 'pages.admin.pages' }))
    const items = flat(buildAdminMenuGroups({ prefix, t, collections: [], appRoutes: [pagesRoutes] }))
    const pages = items.filter(i => i.label === 'pages.admin.pages')
    expect(pages).toHaveLength(1)
    expect(pages[0]!.to).toBe('/admin/kdm/workspace')
    expect(items.some(i => i.to === '/admin/kdm/pages')).toBe(false)
  })

  it('T2 — no two items share a link, and groups are Dashboard, Team, Collections, apps', () => {
    const groups = buildAdminMenuGroups({
      prefix,
      t,
      collections: [{ name: 'posts', label: 'Posts' }, { name: 'events', label: 'Events', icon: 'i-lucide-calendar' }],
      appRoutes: [
        [{ path: '/workspace', label: 'pages.admin.pages', icon: 'i-lucide-file-text' }],
        [{ path: '/bookings', label: 'bookings.title' }, { path: '/bookings/settings', label: 'bookings.settings' }]
      ]
    })
    const tos = flat(groups).map(i => i.to)
    expect(new Set(tos).size).toBe(tos.length)
    expect(groups.map(g => g.map(i => i.to))).toEqual([
      ['/admin/kdm'],
      ['/admin/kdm/team', '/admin/kdm/team/settings', '/admin/kdm/translations'],
      ['/admin/kdm/crouton/posts', '/admin/kdm/crouton/events'],
      ['/admin/kdm/workspace'],
      ['/admin/kdm/bookings', '/admin/kdm/bookings/settings']
    ])
    expect(groups[2]![0]!.icon).toBe('i-lucide-database')
    expect(groups[2]![1]!.icon).toBe('i-lucide-calendar')
  })

  it('T3 — leaves out empty groups; Team is Members, Team settings, Translations', () => {
    const groups = buildAdminMenuGroups({ prefix, t, collections: [], appRoutes: [[], pagesRoutes] })
    expect(groups).toHaveLength(3)
    expect(groups[1]!.map(i => ({ label: i.label, to: i.to }))).toEqual([
      { label: 'teams.members', to: '/admin/kdm/team' },
      { label: 'teams.teamSettings', to: '/admin/kdm/team/settings' },
      { label: 'navigation.translations', to: '/admin/kdm/translations' }
    ])
    expect(groups[2]!.map(i => i.to)).toEqual(['/admin/kdm/workspace'])
  })

  it('T4 — a top-level collection (#4441) is its own group before the apps, not in Collections; label kept as-is', () => {
    const groups = buildAdminMenuGroups({
      prefix,
      t: (key: string) => `[${key}]`,
      collections: [{ name: 'posts', label: 'Posts' }, { name: 'products', label: 'Products', topLevel: true }],
      appRoutes: [[{ path: '/workspace', label: 'pages.admin.pages' }]]
    })
    expect(groups.slice(2).map(g => g.map(i => i.to))).toEqual([
      ['/admin/kdm/crouton/posts'],
      ['/admin/kdm/crouton/products'],
      ['/admin/kdm/workspace']
    ])
    expect(groups[3]![0]!.label).toBe('Products')

    const onlyTopLevel = buildAdminMenuGroups({ prefix, t, collections: [{ name: 'products', label: 'Products', topLevel: true }], appRoutes: [] })
    expect(onlyTopLevel.slice(2).map(g => g.map(i => i.to))).toEqual([['/admin/kdm/crouton/products']])
  })

  it('Nav.vue builds its menu through buildAdminMenuGroups (no hand-written /pages item)', () => {
    const src = readFileSync(fileURLToPath(new URL('../app/components/Nav.vue', import.meta.url)), 'utf8')
    expect(src).toContain('buildAdminMenuGroups(')
    expect(src).not.toContain('${prefix}/pages')
  })
})
