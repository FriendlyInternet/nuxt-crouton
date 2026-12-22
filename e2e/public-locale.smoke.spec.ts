/**
 * Public pages render in the address's language (#4417).
 *
 * The rule: the server HTML of `/<team>/<locale>/…` is in `<locale>` —
 * `<html lang>`, the menu and the layout's labels — for every configured
 * language, whatever language the previous request used.
 *
 * The bug: crouton runs @nuxtjs/i18n with `no_prefix` (the language sits after
 * the team), so every request started in the default language. The page
 * switched late, inside its own setup, after the layout had fetched the menu
 * and the SEO module had written `<html lang>`; and the locale objects had no
 * `language`, so `<html lang>` fell back to the default anyway. The fix lives
 * in packages/crouton-pages/app/plugins/route-locale.ts and the `language`
 * field in packages/crouton-i18n/config-utils.ts.
 *
 * Fixture-scoped: only runs on `with-pages` (en/nl/fr, default en). It seeds
 * three published pages with a distinct title per language so a menu in the
 * wrong language is visible in the HTML.
 * The fixture's own layer lists en/nl/fr without `language` on purpose (#5553),
 * so this also proves crouton-i18n fills it in.
 *
 * Also (#4422): on each language the first Tab stop is the layout's
 * skip-to-content link, and Enter moves focus to `<main id="main-content">`.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { test, FIXTURE, ensureAuthed, TEAM_FILE, createTeam, setActiveTeam, activeTeamId } from './helpers'

const isPagesFixture = FIXTURE === 'with-pages'

// Cold `nuxt dev` compiles the public route on first hit.
const FIRST_HIT = 180000

const LOCALES = ['en', 'nl', 'fr'] as const
type Loc = typeof LOCALES[number]

/** The layout's menu-button label (packages/crouton-pages/i18n/locales/*.json `pages.nav.openMenu`). */
const OPEN_MENU: Record<Loc, string> = {
  en: 'Open navigation menu',
  nl: 'Navigatiemenu openen',
  fr: 'Ouvrir le menu de navigation'
}

/** The layout's skip-link label (`pages.nav.skipToContent`, #4422). */
const SKIP: Record<Loc, string> = {
  en: 'Skip to content',
  nl: 'Direct naar de inhoud',
  fr: 'Aller au contenu'
}

type Translations = Record<Loc, { title: string, slug: string }>

function translations(key: string): Translations {
  return {
    en: { title: `E2E Locale ${key} EN`, slug: `e2e-locale-${key.toLowerCase()}-en` },
    nl: { title: `E2E Locale ${key} NL`, slug: `e2e-locale-${key.toLowerCase()}-nl` },
    fr: { title: `E2E Locale ${key} FR`, slug: `e2e-locale-${key.toLowerCase()}-fr` }
  }
}

const A = translations('Home')
const B = translations('Second')
const C = translations('Child')

/**
 * Make sure the fixture team has the three probe pages (idempotent across
 * retries): A and B at the root (two root pages so the menu pill renders), C
 * under A. Returns the team slug.
 */
async function ensureProbePages(page: Page, base: string): Promise<string> {
  const slug = JSON.parse(readFileSync(TEAM_FILE, 'utf8')).slug
  await ensureAuthed(page, base)
  const headers = { Origin: base, Referer: `${base}/` }
  const orgsRes = await page.request.get(`${base}/api/auth/organization/list`, { headers })
  const orgs = orgsRes.ok() ? await orgsRes.json().catch(() => []) : []
  const teamId = (Array.isArray(orgs) ? orgs : []).find((o: any) => o.slug === slug)?.id
  expect(teamId, `team id for slug ${slug}`).toBeTruthy()

  const url = `${base}/api/teams/${teamId}/pages-pages`
  const listRes = await page.request.get(url, { headers })
  expect(listRes.ok(), `list pages failed: ${listRes.status()}`).toBeTruthy()
  const listed = await listRes.json()
  const existing: any[] = Array.isArray(listed) ? listed : (listed?.items ?? [])
  const findId = (t: Translations) => existing.find(p => p?.slug === t.en.slug || p?.translations?.en?.slug === t.en.slug)?.id as string | undefined

  async function ensure(t: Translations, parentId?: string): Promise<string> {
    const found = findId(t)
    if (found) return found
    const res = await page.request.post(url, {
      headers,
      data: {
        pageType: 'pages:regular',
        status: 'published',
        visibility: 'public',
        showInNavigation: true,
        // The root title/slug are NOT NULL; the editor mirrors the default locale there
        title: t.en.title,
        slug: t.en.slug,
        ...(parentId ? { parentId } : {}),
        translations: t
      }
    })
    expect(res.ok(), `create page ${t.en.title} failed: ${res.status()} ${await res.text()}`).toBeTruthy()
    return (await res.json())?.id
  }

  const aId = await ensure(A)
  await ensure(B)
  await ensure(C, aId)
  return slug
}

function others(loc: Loc): Loc[] {
  return LOCALES.filter(l => l !== loc)
}

// Registered only on the with-pages fixture; other fixtures don't define it.
if (isPagesFixture) test.describe('public pages render in the address\'s language (#4417)', () => {
  // covers: T3
  test('server HTML has lang, menu and labels in the address\'s language, back to back', async ({ page, playwright, baseURL }) => {
    test.setTimeout(FIRST_HIT + 120000)
    const base = baseURL || 'http://localhost:3000'
    const slug = await ensureProbePages(page, base)

    // An anonymous visitor: no session, no cookies carried between requests
    // beyond what the server sets.
    const visitor = await playwright.request.newContext({ baseURL: base, storageState: { cookies: [], origins: [] } })
    try {
      const sequence: Array<{ loc: Loc, path: string }> = [
        { loc: 'fr', path: `/${slug}/fr` },
        { loc: 'nl', path: `/${slug}/nl` },
        { loc: 'fr', path: `/${slug}/fr` },
        { loc: 'en', path: `/${slug}/en` },
        { loc: 'nl', path: `/${slug}/nl/${A.nl.slug}/${C.nl.slug}` }
      ]
      for (const { loc, path } of sequence) {
        const res = await visitor.get(path, { timeout: FIRST_HIT })
        expect(res.status(), `${path} status`).toBe(200)
        const html = await res.text()

        expect(html, `${path}: <html lang>`).toMatch(new RegExp(`<html[^>]*\\slang="${loc}"`))
        // The rendered markup, without scripts: the payload legitimately carries
        // every translation of the page being shown (whichever page is home).
        const markup = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
        expect(markup.includes(B[loc].title), `${path}: menu shows "${B[loc].title}"`).toBe(true)
        for (const other of others(loc)) {
          expect(markup.includes(B[other].title), `${path}: no ${other} menu title "${B[other].title}"`).toBe(false)
        }
        expect(html, `${path}: menu label in ${loc}`).toContain(`aria-label="${OPEN_MENU[loc]}"`)
      }
    }
    finally {
      await visitor.dispose()
    }
  })

  // covers: T5
  test('a client-side move between languages switches lang, menu and labels without a reload', async ({ page, baseURL }) => {
    test.setTimeout(FIRST_HIT + 120000)
    const base = baseURL || 'http://localhost:3000'
    const slug = await ensureProbePages(page, base)

    await page.goto(`${base}/${slug}/fr`, { waitUntil: 'networkidle', timeout: FIRST_HIT })
    await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe('fr')
    await page.evaluate(() => { (window as any).__noReload = 1 })

    async function routerPush(path: string): Promise<void> {
      await page.evaluate((to) => {
        const app = (document.querySelector('#__nuxt') as any).__vue_app__
        return app.config.globalProperties.$router.push(to)
      }, path)
      await expect(page).toHaveURL(new RegExp(`${path}$`), { timeout: 15_000 })
    }

    for (const loc of ['nl', 'fr'] as const) {
      await routerPush(`/${slug}/${loc}`)
      await expect.poll(() => page.evaluate(() => document.documentElement.lang), { timeout: 15_000 }).toBe(loc)
      await expect(page.getByText(B[loc].title).first()).toBeVisible({ timeout: 15_000 })
      await expect(page.locator(`[aria-label="${OPEN_MENU[loc]}"]`)).toHaveCount(1, { timeout: 15_000 })
    }

    expect(await page.evaluate(() => (window as any).__noReload), 'no full reload').toBe(1)
  })

  // covers: T2
  test('first Tab is a visible skip link in the page\'s language; Enter moves focus to main (#4422)', async ({ page, baseURL }) => {
    test.setTimeout(FIRST_HIT + 120000)
    const base = baseURL || 'http://localhost:3000'
    const slug = await ensureProbePages(page, base)

    for (const loc of LOCALES) {
      await page.goto(`${base}/${slug}/${loc}`, { waitUntil: 'networkidle', timeout: FIRST_HIT })
      await page.keyboard.press('Tab')

      const first = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null
        const box = el?.getBoundingClientRect()
        return {
          tag: el?.tagName,
          href: el?.getAttribute('href'),
          text: el?.textContent?.trim(),
          w: box?.width ?? 0,
          h: box?.height ?? 0
        }
      })
      expect(first.tag, `${loc}: first Tab stop`).toBe('A')
      expect(first.href, `${loc}: first Tab stop href`).toBe('#main-content')
      expect(first.text, `${loc}: skip-link label`).toBe(SKIP[loc])
      expect(first.w > 0 && first.h > 0, `${loc}: skip link visible when focused`).toBe(true)

      await page.keyboard.press('Enter')
      await expect.poll(() => page.evaluate(() => {
        const el = document.activeElement
        return el ? `${el.tagName.toLowerCase()}#${el.id}` : ''
      }), { timeout: 5_000 }).toBe('main#main-content')

      await page.keyboard.press('Tab')
      const afterMain = await page.evaluate(() => {
        const main = document.getElementById('main-content')
        const active = document.activeElement
        if (!main || !active) return false
        return main.contains(active) || Boolean(main.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_FOLLOWING)
      })
      expect(afterMain, `${loc}: next Tab stays at or after main, not back in the menu`).toBe(true)
    }
  })

  // covers: T1
  test('signed in with another team active, /<team>/en is 200 and shows the team\'s page (#5004)', async ({ page, baseURL }) => {
    test.setTimeout(FIRST_HIT + 120000)
    const base = baseURL || 'http://localhost:3000'
    const slug = await ensureProbePages(page, base)

    const headers = { Origin: base, Referer: `${base}/` }
    const listOrgs = async (): Promise<any[]> => {
      const res = await page.request.get(`${base}/api/auth/organization/list`, { headers })
      const orgs = res.ok() ? await res.json().catch(() => []) : []
      return Array.isArray(orgs) ? orgs : []
    }
    const orgs = await listOrgs()
    const fixtureTeamId = orgs.find((o: any) => o.slug === slug)?.id as string | undefined
    expect(fixtureTeamId, `team id for slug ${slug}`).toBeTruthy()

    // A second team for the same user, reused across retries (unique slug).
    const otherSlug = 'e2e-other-team'
    const other = orgs.find((o: any) => o.slug === otherSlug)
      ?? await createTeam(page, base, 'E2E Other Team', otherSlug)
    await setActiveTeam(page, base, other.id)
    // setActiveTeam does not check its response: this proves the switch happened.
    expect(await activeTeamId(page, base), 'other team is active').toBe(other.id)

    try {
      const res = await page.goto(`${base}/${slug}/en`, { waitUntil: 'networkidle', timeout: FIRST_HIT })
      expect(res?.status(), `/${slug}/en status with another team active`).toBe(200)
      await expect(page.getByRole('heading', { name: A.en.title }).or(page.getByText(A.en.title).first()).first()).toBeVisible()
      await expect(page.getByText(/page not found/i)).toHaveCount(0)
    }
    finally {
      // Later specs expect the fixture team to be the active one.
      await setActiveTeam(page, base, fixtureTeamId!)
    }
  })
})
