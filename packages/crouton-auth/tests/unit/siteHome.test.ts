import { describe, it, expect } from 'vitest'
import { siteHomePath } from '../../app/utils/siteHomePath'

// Inputs are what `router.resolve()` returns for the path in the comment.
describe('siteHomePath — « Retour à l\'accueil » goes to the site behind the login window', () => {
  it('T1: a public site page goes to that site home; anything else to /', () => {
    // /velo/fr
    expect(siteHomePath({ name: 'team-locale-slug', params: { team: 'velo', locale: 'fr', slug: [] } })).toBe('/velo/fr')
    // /velo
    expect(siteHomePath({ name: 'team-slug', params: { team: 'velo', slug: [] } })).toBe('/velo')
    // /
    expect(siteHomePath({ name: 'index', params: {} })).toBe('/')
  })

  it('T2: array params use their first item, and the page slug does not leak in', () => {
    expect(siteHomePath({ name: 'team-locale-slug', params: { team: ['velo'], locale: ['fr'] } })).toBe('/velo/fr')
    expect(siteHomePath({ name: 'team-locale-slug', params: { team: 'velo', locale: 'fr', slug: ['a', 'b'] } })).toBe('/velo/fr')
  })

  it('T3: app pages and reserved teams go to /, even when they carry a team param', () => {
    // /velo/fr/a-propos — a site sub-page still goes to its site home
    expect(siteHomePath({ name: 'team-locale-slug', params: { team: 'velo', locale: 'fr', slug: ['a-propos'] } })).toBe('/velo/fr')
    // /admin/velo/workspace — an app page with a team param
    expect(siteHomePath({ name: 'admin-team-workspace', params: { team: 'velo' } })).toBe('/')
    // reserved prefix / file-like team on a public route name
    expect(siteHomePath({ name: 'team-slug', params: { team: 'dashboard', slug: [] } })).toBe('/')
    expect(siteHomePath({ name: 'team-slug', params: { team: 'favicon.svg', slug: [] } })).toBe('/')
  })

  it('a team-locale route with no locale, or no route name, goes to /', () => {
    expect(siteHomePath({ name: 'team-locale-slug', params: { team: 'velo' } })).toBe('/')
    expect(siteHomePath({ name: undefined, params: { team: 'velo' } })).toBe('/')
    expect(siteHomePath({ name: 'team-slug', params: {} })).toBe('/')
  })
})
