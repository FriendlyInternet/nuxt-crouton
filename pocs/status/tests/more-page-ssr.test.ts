import { afterEach, describe, expect, it } from 'vitest'
import { resolve } from 'node:path'
import { appDir, cleanupPageSsr, renderPage } from './helpers/page-ssr'

// The Inbox list is reachable from More (#6028): the map took its place in the bar, so More's first line is Inbox.
// Server-renders the REAL pages/more.vue (the ULink stub prints `<a href="…">`).

afterEach(cleanupPageSsr)

describe('more page server render', () => {
  it('the first link is the Inbox, then Apps and Claude connections', async () => {
    const html = await renderPage(resolve(appDir, 'pages/more.vue'))
    const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map(m => m[1])
    expect(hrefs[0]).toBe('/inbox')
    expect(hrefs.indexOf('/apps')).toBeGreaterThan(0)
    expect(hrefs.indexOf('/connections')).toBeGreaterThan(0)
    expect(html).toContain('Inbox: the full list of what waits on you')
  })
})
