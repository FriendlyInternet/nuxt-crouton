// @vitest-environment happy-dom
/**
 * #5594 — an item on several binders: PublicPage.vue builds canonical, og:url and
 * every hreflang link from `meta.mainPaths` (the main binder's address per
 * language), not from the opened address. The page itself does not redirect.
 *
 * Runs the real PublicPage.vue <script setup> through the shared server-render
 * harness (test/stubs/public-page-ssr.ts).
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { setupPublicPageSsr } from './stubs/public-page-ssr'

const { ctx, reset, render, headLinks } = await setupPublicPageSsr()
ctx.route = {
  params: { team: 'test1', slug: ['library', 'nature', 'promenades-en-foret'] },
  fullPath: '/test1/fr/library/nature/promenades-en-foret'
}
ctx.locales = [{ code: 'fr' }, { code: 'en' }]
ctx.user = null
ctx.can = false

beforeEach(() => {
  reset()
  ctx.pageData = {
    id: 'nature',
    slug: 'nature',
    title: 'Nature',
    status: 'published',
    visibility: 'public',
    pageType: 'pages:collection-binder',
    config: { collection: 'articles', binderItemId: 'fw' }
  }
})

describe('PublicPage.vue — item canonical/hreflang from meta.mainPaths (#5594)', () => {
  // covers: T5
  it('canonical, og:url and every hreflang use mainPaths + item segment; no redirect', async () => {
    ctx.pageMeta = {
      fullPath: 'library/nature',
      translations: null,
      itemId: 'fw',
      itemPaths: { fr: 'promenades-en-foret', en: 'forest-walks' },
      mainPaths: { fr: 'bibliotheque/articles', en: 'library/articles' }
    }
    const errors = await render()
    expect(errors).toEqual([])

    const links = headLinks()
    expect(links.find(l => l.rel === 'canonical')?.href)
      .toBe('https://x.test/test1/fr/bibliotheque/articles/promenades-en-foret')
    const alternates = links.filter(l => l.rel === 'alternate')
    expect(alternates).toEqual([
      { rel: 'alternate', hreflang: 'fr', href: 'https://x.test/test1/fr/bibliotheque/articles/promenades-en-foret' },
      { rel: 'alternate', hreflang: 'en', href: 'https://x.test/test1/en/library/articles/forest-walks' }
    ])
    expect(ctx.seo).toHaveBeenCalledWith(expect.objectContaining({
      ogUrl: 'https://x.test/test1/fr/bibliotheque/articles/promenades-en-foret'
    }))
    expect(ctx.navigateTo).not.toHaveBeenCalled()
  })

  // covers: T5
  it('without mainPaths the opened address stays canonical (as before)', async () => {
    ctx.pageMeta = {
      fullPath: 'library/nature',
      translations: null,
      itemId: 'fw',
      itemPaths: { fr: 'promenades-en-foret', en: 'forest-walks' }
    }
    const errors = await render()
    expect(errors).toEqual([])
    const links = headLinks()
    expect(links.find(l => l.rel === 'canonical')?.href)
      .toBe('https://x.test/test1/fr/library/nature/promenades-en-foret')
    expect(links.filter(l => l.rel === 'alternate')).toEqual([])
  })
})
