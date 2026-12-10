/**
 * Public tab titles and item-page SEO (#4421).
 *
 * The rules:
 * - A public page's tab title is "<page> | <site name>" — the app's
 *   `site.name`, never the team's address slug.
 * - A collection-binder item page (`/<team>/<locale>/<binder>/<itemId>`) takes
 *   its title and description from the ITEM, in the page's language — not the
 *   list page's. The description is the item's description role, else its
 *   subtitle role, else no description tag at all.
 * - The item's visible heading (CroutonDetail) is in the page's language too.
 *
 * The fix lives in packages/crouton-core/app/app.vue (title template),
 * packages/crouton-pages/app/components/{PublicPage,CollectionBinderRenderer}.vue,
 * packages/crouton-pages/app/utils/item-seo.ts and
 * packages/crouton-core/app/components/Detail.vue.
 *
 * Fixture-scoped: only runs on `with-pages` (site.name "Crouton Fixture",
 * translatable `articles` collection with title + description, so the
 * description comes from the subtitle role).
 */
import { expect } from '@playwright/test'
import type { APIRequestContext, Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { test, FIXTURE, ensureAuthed, TEAM_FILE } from './helpers'

const isPagesFixture = FIXTURE === 'with-pages'

// Cold `nuxt dev` compiles the public route on first hit.
const FIRST_HIT = 180000

const SITE = 'Crouton Fixture'
const PAGE = { title: 'E2E SEO Page', slug: 'e2e-seo-page' }
const BINDER = { title: 'E2E SEO Articles', slug: 'e2e-seo-articles', seoDescription: 'E2E SEO binder description' }
const ARTICLE_A = {
  title: 'E2E SEO Article Base',
  description: 'E2E SEO base description',
  translations: { fr: { title: 'E2E SEO Article FR', description: 'E2E SEO description FR' } }
}
// The generated validator requires a translations record, so B sends an empty one.
const ARTICLE_B = { title: 'E2E SEO Bare', translations: {} }

interface Seeded { slug: string, aId: string, bId: string }

const listOf = (body: any): any[] => Array.isArray(body) ? body : (body?.items ?? body?.data ?? [])

/** Seed the probe page, binder page and two articles (idempotent across retries). */
async function ensureSeoData(page: Page, base: string): Promise<Seeded> {
  const slug = JSON.parse(readFileSync(TEAM_FILE, 'utf8')).slug
  await ensureAuthed(page, base)
  const headers = { Origin: base, Referer: `${base}/` }
  const orgsRes = await page.request.get(`${base}/api/auth/organization/list`, { headers })
  const orgs = orgsRes.ok() ? await orgsRes.json().catch(() => []) : []
  const teamId = (Array.isArray(orgs) ? orgs : []).find((o: any) => o.slug === slug)?.id
  expect(teamId, `team id for slug ${slug}`).toBeTruthy()

  const pagesUrl = `${base}/api/teams/${teamId}/pages-pages`
  const pagesRes = await page.request.get(pagesUrl, { headers })
  expect(pagesRes.ok(), `list pages failed: ${pagesRes.status()}`).toBeTruthy()
  const pages = listOf(await pagesRes.json())

  async function ensurePage(data: Record<string, any>): Promise<void> {
    if (pages.some(p => p?.slug === data.slug || p?.translations?.en?.slug === data.slug)) return
    const res = await page.request.post(pagesUrl, {
      headers,
      data: {
        status: 'published',
        visibility: 'public',
        showInNavigation: false,
        translations: { en: { title: data.title, slug: data.slug } },
        ...data
      }
    })
    expect(res.ok(), `create page ${data.title} failed: ${res.status()} ${await res.text()}`).toBeTruthy()
  }

  await ensurePage({ pageType: 'pages:regular', title: PAGE.title, slug: PAGE.slug })
  await ensurePage({
    pageType: 'pages:collection-binder',
    title: BINDER.title,
    slug: BINDER.slug,
    seoDescription: BINDER.seoDescription,
    config: { collection: 'mainArticles' }
  })

  const articlesUrl = `${base}/api/teams/${teamId}/main-articles`
  const articlesRes = await page.request.get(articlesUrl, { headers })
  expect(articlesRes.ok(), `list articles failed: ${articlesRes.status()}`).toBeTruthy()
  const articles = listOf(await articlesRes.json())

  async function ensureArticle(data: Record<string, any>): Promise<string> {
    const found = articles.find(a => a?.title === data.title)?.id
    if (found) return found
    const res = await page.request.post(articlesUrl, { headers, data })
    expect(res.ok(), `create article ${data.title} failed: ${res.status()} ${await res.text()}`).toBeTruthy()
    const id = (await res.json())?.id
    expect(id, `id of created article ${data.title}`).toBeTruthy()
    return id
  }

  return { slug, aId: await ensureArticle(ARTICLE_A), bId: await ensureArticle(ARTICLE_B) }
}

/** Signed-out server HTML of a path. */
async function anonHtml(visitor: APIRequestContext, path: string): Promise<string> {
  const res = await visitor.get(path, { timeout: FIRST_HIT })
  expect(res.status(), `${path} status`).toBe(200)
  return res.text()
}

const titleOf = (html: string) => html.match(/<title>([^<]*)<\/title>/)?.[1]
const metaContent = (html: string, attr: 'name' | 'property', key: string) =>
  html.match(new RegExp(`<meta[^>]*\\s${attr}="${key}"[^>]*>`))?.[0]?.match(/content="([^"]*)"/)?.[1]
const stripScripts = (html: string) => html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')

// Registered only on the with-pages fixture; other fixtures don't define it.
if (isPagesFixture) test.describe('public tab titles and item-page SEO (#4421)', () => {
  // covers: T2
  test('a public page\'s tab title ends in the site name, not the team slug', async ({ page, playwright, baseURL }) => {
    test.setTimeout(FIRST_HIT + 120000)
    const base = baseURL || 'http://localhost:3000'
    const { slug } = await ensureSeoData(page, base)
    const visitor = await playwright.request.newContext({ baseURL: base, storageState: { cookies: [], origins: [] } })
    try {
      const html = await anonHtml(visitor, `/${slug}/en/${PAGE.slug}`)
      expect(titleOf(html)).toBe(`${PAGE.title} | ${SITE}`)
      expect(html).not.toContain(`| ${slug}</title>`)
    }
    finally {
      await visitor.dispose()
    }
  })

  // covers: T3
  test('an item page takes title, description and heading from the item in the page\'s language', async ({ page, playwright, baseURL }) => {
    test.setTimeout(FIRST_HIT + 120000)
    const base = baseURL || 'http://localhost:3000'
    const { slug, aId } = await ensureSeoData(page, base)
    const visitor = await playwright.request.newContext({ baseURL: base, storageState: { cookies: [], origins: [] } })
    try {
      const html = await anonHtml(visitor, `/${slug}/fr/${BINDER.slug}/${aId}`)
      const fr = ARTICLE_A.translations.fr
      expect(titleOf(html)).toBe(`${fr.title} | ${SITE}`)
      expect(metaContent(html, 'name', 'description')).toBe(fr.description)
      expect(metaContent(html, 'property', 'og:title')).toBe(fr.title)
      expect(metaContent(html, 'property', 'og:description')).toBe(fr.description)
      expect(metaContent(html, 'name', 'twitter:title')).toBe(fr.title)
      expect(metaContent(html, 'name', 'twitter:description')).toBe(fr.description)

      // Without scripts: the payload legitimately carries the binder page record.
      const markup = stripScripts(html)
      expect(markup).not.toContain(BINDER.seoDescription)
      expect(markup).toMatch(new RegExp(`<h[1-6][^>]*>\\s*${fr.title}\\s*</h[1-6]>`))
      expect(markup).not.toMatch(new RegExp(`<h[1-6][^>]*>\\s*${ARTICLE_A.title}\\s*</h[1-6]>`))
    }
    finally {
      await visitor.dispose()
    }
  })

  // covers: T4
  test('an item with no description or subtitle gets no description tag — not the list page\'s', async ({ page, playwright, baseURL }) => {
    test.setTimeout(FIRST_HIT + 120000)
    const base = baseURL || 'http://localhost:3000'
    const { slug, bId } = await ensureSeoData(page, base)
    const visitor = await playwright.request.newContext({ baseURL: base, storageState: { cookies: [], origins: [] } })
    try {
      const html = await anonHtml(visitor, `/${slug}/en/${BINDER.slug}/${bId}`)
      expect(titleOf(html)).toBe(`${ARTICLE_B.title} | ${SITE}`)
      expect(html).not.toMatch(/<meta[^>]*\sname="description"/)
      expect(html).not.toMatch(/<meta[^>]*\sproperty="og:description"/)
      expect(html).not.toMatch(/<meta[^>]*\sname="twitter:description"/)
      // Without scripts: the payload legitimately carries the binder page record.
      expect(stripScripts(html)).not.toContain(BINDER.seoDescription)
    }
    finally {
      await visitor.dispose()
    }
  })
})
