/**
 * page-pictures — one private Worker that photographs a page editor preview for every site
 * (#6036, step 2 of epic #4121). No public address: sites reach it through a Cloudflare service
 * binding, so it holds no secret. See README.md for the input, output, reasons and known limits.
 *
 *   POST /pictures  { siteUrl, team, page, locale, cookies: [{ name, value }] }
 *     → 200 { pictures: [{ width: 390, png } | { width: 390, reason }, { width: 1280, … }] }
 *     → 400 { reason } on bad input
 *
 * Never logs the page, the cookies, the HTML or the pictures — only host, width, seconds, reason.
 */
import { REASONS, VIEWPORTS, isEmptyPage, judge, snapshotBody, validateInput } from './pictures.ts'

interface Browser {
  quickAction: (action: string, body: unknown) => Promise<Response>
}

export interface Env {
  BROWSER: Browser
  /** Test hook: capture log lines. Defaults to console.log. */
  LOG?: (line: string) => void
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** One plain request to the preview address: is this session signed in with the right to edit? → reason or ''. */
async function gate(url: string, cookie: string): Promise<string> {
  let res: Response
  try {
    res = await fetch(url, { headers: { cookie }, redirect: 'manual' })
  } catch {
    return REASONS.errorPage
  }
  if ((res.status >= 300 && res.status < 400) || res.status === 401 || res.status === 403) return REASONS.signIn
  if (res.status < 200 || res.status >= 300) return REASONS.errorPage
  return ''
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url)
    if (request.method !== 'POST' || pathname !== '/pictures') return json({ reason: 'not found' }, 404)

    const log = env.LOG ?? ((line: string) => console.log(line))
    const now = Date.now

    const body = await request.json().catch(() => null)
    const input = validateInput(body)
    if ('error' in input) return json({ reason: input.error }, 400)

    const t0 = now()
    const say = (width: number, reason: string) =>
      log(`page-pictures host=${input.host} width=${width} seconds=${((now() - t0) / 1000).toFixed(1)} reason=${reason || 'picture'}`)
    const allFail = (reason: string) => {
      for (const v of VIEWPORTS) say(v.width, reason)
      return json({ pictures: VIEWPORTS.map(v => ({ width: v.width, reason })) })
    }

    const cookie = input.cookies.map(c => `${c.name}=${c.value}`).join('; ')
    const gateReason = await gate(input.url, cookie)
    if (gateReason) return allFail(gateReason)

    if (isEmptyPage(input.page, input.locale)) return allFail(REASONS.empty)

    const pictures = await Promise.all(VIEWPORTS.map(async (viewport) => {
      let entry: { width: number, png: string } | { width: number, reason: string }
      try {
        const res = await env.BROWSER.quickAction('snapshot', snapshotBody({ url: input.url, cookies: input.cookies, viewport, page: input.page, locale: input.locale }))
        const answer = res.status === 200 ? await res.json().catch(() => null) : null
        entry = judge({ width: viewport.width, status: res.status, json: answer, askedPath: input.askedPath })
      } catch {
        entry = { width: viewport.width, reason: REASONS.browser }
      }
      say(viewport.width, 'reason' in entry ? entry.reason : '')
      return entry
    }))
    return json({ pictures })
  }
}
