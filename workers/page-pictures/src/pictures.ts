/**
 * page-pictures — the pure parts (#6036, step 2 of epic #4121): input checks, the empty-page rule,
 * the snapshot request body and the verdict on one snapshot answer. No I/O here, so the bare-Node
 * test (`scripts/page-pictures.test.mjs`) runs it with no install. Plain TypeScript Node can strip:
 * no enum, no namespace, no parameter properties. Relative imports only, with their extension.
 *
 * Moved from the trial (#6012): isRegularPage, pickContent, injectedScript, snapshotBody.
 * Imported, not copied: the renderer's own empty rule (content-detector.ts) and the capture checks
 * (capture-validate.mjs), so neither drifts from the code it mirrors.
 */
import { detectContentFormat, isEmptyBlockContent } from '../../../packages/crouton-pages/app/utils/content-detector.ts'
import { landedWhereAsked, looksLikeErrorPage } from '../../../scripts/lib/capture-validate.mjs'

export const VIEWPORTS = [{ width: 390, height: 844 }, { width: 1280, height: 900 }]

/** Block pages draw children inside `.block-content`; old HTML pages and other page types draw a direct child. */
const RENDER_SELECTOR = '.page-renderer > :not(.block-content), .page-renderer > .block-content > *'

export const REASONS = {
  signIn: 'not signed in, or no right to edit',
  empty: 'the page is empty',
  errorPage: 'error page',
  notDrawn: 'the page did not draw',
  busy: 'too busy, try again',
  browser: 'browser error'
}

const TEAM_RE = /^[A-Za-z0-9][A-Za-z0-9:_-]{0,99}$/
const BAD_COOKIE_RE = /[;,\s]/

export interface Cookie { name: string, value: string, domain: string, path: string, secure: boolean, httpOnly: boolean }
export interface Input { url: string, origin: string, host: string, askedPath: string, cookies: Cookie[], page: Record<string, unknown>, locale: string }

/** Renderer.vue — only a regular page draws block content. */
function isRegularPage(pageType: unknown): boolean {
  const pt = pageType
  return !pt || pt === 'regular' || pt === 'core:regular' || pt === 'pages:regular' || String(pt).endsWith(':regular')
}

function parseMaybeJson(value: unknown): unknown {
  if (typeof value !== 'string') return value
  try { return JSON.parse(value) } catch { return value }
}

/** Renderer.vue exactly: no translations → row.content; else (tr[locale] || tr.en)?.content || row.content. */
export function pickContent(row: any, locale: string): unknown {
  const parsed = parseMaybeJson(row?.translations)
  const tr = parsed && typeof parsed === 'object' ? parsed as Record<string, any> : null
  if (!tr) return row?.content
  const localeData = tr[locale] || tr.en
  return localeData?.content || row?.content
}

/** Empty by the renderer's own rule: a regular page whose picked content is empty or holds only empty paragraphs. */
export function isEmptyPage(page: any, locale: string): boolean {
  if (!isRegularPage(page?.pageType)) return false
  const c = pickContent(page, locale)
  return detectContentFormat(c) === 'empty' || isEmptyBlockContent(c)
}

/** The site address, https only → URL or `{ error }`. */
function siteOf(siteUrl: unknown): { error: string } | URL {
  let site: URL
  try { site = new URL(String(siteUrl ?? '')) } catch { return { error: 'siteUrl is not an address' } }
  return site.protocol === 'https:' ? site : { error: 'siteUrl must be https' }
}

/** First problem with team, locale or page, or ''. */
function fieldProblem({ team, locale, page }: any): string {
  if (typeof team !== 'string' || !TEAM_RE.test(team)) return 'team is not a valid team id'
  if (typeof locale !== 'string' || !locale) return 'locale is required'
  if (!page || typeof page !== 'object' || Array.isArray(page)) return 'page must be an object'
  return ''
}

function cookieProblem(c: any): string {
  const { name, value } = c ?? {}
  if (typeof name !== 'string' || !name || typeof value !== 'string') return 'every cookie needs a name and a value'
  return BAD_COOKIE_RE.test(name) || BAD_COOKIE_RE.test(value) ? 'a cookie name or value holds a forbidden character' : ''
}

/** The cookies as the browser needs them, scoped to `host` → list or `{ error }`. */
function cookiesFor(cookies: unknown, host: string): { error: string } | Cookie[] {
  if (!Array.isArray(cookies)) return { error: 'cookies must be a list of { name, value }' }
  const problem = cookies.map(cookieProblem).find(Boolean)
  if (problem) return { error: problem }
  return cookies.map(c => ({ name: c.name, value: c.value, domain: host, path: '/', secure: true, httpOnly: true }))
}

/** Check the request body → `{ error }` or the input the handler works with. */
export function validateInput(body: any): { error: string } | Input {
  if (!body || typeof body !== 'object') return { error: 'the body must be a JSON object' }
  const site = siteOf(body.siteUrl)
  if ('error' in site) return site
  const problem = fieldProblem(body)
  if (problem) return { error: problem }
  const cookies = cookiesFor(body.cookies, site.hostname)
  if ('error' in cookies) return cookies
  const askedPath = `/admin/${body.team}/pages-preview`
  return { url: `${site.origin}${askedPath}`, origin: site.origin, host: site.hostname, askedPath, cookies, page: body.page, locale: body.locale }
}

/** The script handed to the page: post the page every 250 ms until the preview has drawn. */
function injectedScript(page: unknown, locale: string): string {
  const payload = JSON.stringify({ type: 'crouton-pages:preview', page, locale }).replace(/<\//g, '<\\/')
  return `(function(){var msg=${payload};var t=setInterval(function(){` +
    `if(document.querySelector('.page-renderer')){clearInterval(t);return}` +
    `window.postMessage(msg,location.origin)},250)})();`
}

/** Request body for the browser binding's snapshot action. */
export function snapshotBody({ url, cookies, viewport, page, locale }: { url: string, cookies: Cookie[], viewport: { width: number, height: number }, page: unknown, locale: string }) {
  return {
    url,
    cookies,
    viewport: { width: viewport.width, height: viewport.height },
    gotoOptions: { waitUntil: 'load' },
    addScriptTag: [{ content: injectedScript(page, locale) }],
    waitForSelector: { selector: RENDER_SELECTOR, timeout: 20000 },
    waitForTimeout: 1500,
    screenshotOptions: { fullPage: true },
    cacheTTL: 0
  }
}

/** Verdict on one snapshot answer → `{ width, png }` or `{ width, reason }`. Reads status, title and address only. */
export function judge({ width, status, json, askedPath }: { width: number, status: number, json: any, askedPath: string }): { width: number, png: string } | { width: number, reason: string } {
  if (status === 422) return { width, reason: REASONS.notDrawn }
  if (status === 429) return { width, reason: REASONS.busy }
  if (status !== 200) return { width, reason: REASONS.browser }
  const png = json?.result?.screenshot
  const meta = json?.meta && typeof json.meta === 'object' ? json.meta : {}
  if (typeof png !== 'string' || !png) return { width, reason: REASONS.errorPage }
  if (looksLikeErrorPage({ status: meta.status, title: typeof meta.title === 'string' ? meta.title : '' })) return { width, reason: REASONS.errorPage }
  if (typeof meta.finalUrl === 'string' && !landedWhereAsked(askedPath, meta.finalUrl)) return { width, reason: REASONS.errorPage }
  return { width, png }
}
