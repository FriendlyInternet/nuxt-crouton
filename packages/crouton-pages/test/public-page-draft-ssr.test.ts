// @vitest-environment happy-dom
/**
 * #5383 — PublicPage.vue renders a draft server-side without throwing.
 *
 * The server branch used to call h3's `setResponseHeader`, which is auto-imported
 * in server/ but not in app (Vue) code — so the signed-in SSR of a draft page
 * threw `setResponseHeader is not defined` → 500. The fix uses Nuxt's app-side
 * `useResponseHeader`.
 *
 * Runs the real PublicPage.vue <script setup> through the shared server-render
 * harness (test/stubs/public-page-ssr.ts) — which deliberately has NO global
 * `setResponseHeader`, exactly like the app bundle.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { setupPublicPageSsr } from './stubs/public-page-ssr'

const { ctx, reset, render } = await setupPublicPageSsr()
ctx.route = { params: { team: 'test1', slug: ['welcome'] }, fullPath: '/test1/fr/welcome' }
ctx.locales = [{ code: 'fr' }]
ctx.pageMeta = { fullPath: 'welcome', translations: null }
ctx.user = { id: 'u1' }
ctx.can = true

beforeEach(() => {
  reset()
})

describe('PublicPage.vue server render of a draft (#5383)', () => {
  it('renders without throwing and marks the response private, no-store', async () => {
    ctx.pageData = { id: 'p1', slug: 'welcome', title: 'Welkom', status: 'draft', pageType: 'core:regular' }
    const errors = await render()
    expect(errors).toEqual([])
    expect(ctx.headers['Cache-Control']).toBe('private, no-store')
    expect(ctx.seo).toHaveBeenCalledWith(expect.objectContaining({ robots: 'noindex, nofollow' }))
  })

  it('leaves the cache header alone for a published page', async () => {
    ctx.pageData = { id: 'p1', slug: 'welcome', title: 'Welkom', status: 'published', pageType: 'core:regular' }
    const errors = await render()
    expect(errors).toEqual([])
    expect(ctx.headers['Cache-Control']).toBeUndefined()
  })
})
