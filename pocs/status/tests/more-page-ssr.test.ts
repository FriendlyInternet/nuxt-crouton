import { afterEach, describe, expect, it } from 'vitest'
import { resolve } from 'node:path'
import { appDir, cleanupPageSsr, renderPage } from './helpers/page-ssr'

// More lists every screen not in the bar, one line each (#6040; Inbox first since #6028). Server-renders the
// REAL pages/more.vue (the UPageFeature stub prints `<a href="…">` with the title and the description).

afterEach(cleanupPageSsr)

describe('more page server render', () => {
  it('seven links in order, each with its name and grey sentence', async () => {
    const html = await renderPage(resolve(appDir, 'pages/more.vue'))
    const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map(m => m[1])
    expect(hrefs).toEqual(['/inbox', '/apps', '/apps?tab=decisions', '/apps?tab=changelog', '/apps?tab=clock', '/apps?tab=pipeline', '/connections'])
    for (const name of ['Inbox', 'Apps', 'Decisions', 'Changelog', 'Clock', 'Pipeline', 'Claude connections']) expect(html).toContain(`>${name}<`)
    expect(html).toContain('scheduled jobs and when each last ran')
    expect(html).toContain('The full list of what waits on you')
  })
})
