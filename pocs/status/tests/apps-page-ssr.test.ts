import { afterEach, describe, expect, it } from 'vitest'
import { resolve } from 'node:path'
import { appDir, cleanupPageSsr, renderPage as render, visible, type RenderOptions } from './helpers/page-ssr'

// Server-renders the REAL pages/apps.vue and the REAL components/dashboard/* tabs (compiled from
// source) with one fixture per branch, so splitting the page into tab components (#3763) is held
// to the same output. The compile step, the stubs and the fixtures live in tests/helpers/page-ssr.ts,
// shared with the map page's test (map-page-ssr.test.ts, #5960). UTabs renders all five tab slots at once.

const pagePath = resolve(appDir, 'pages/apps.vue')
const renderPage = (fixtures?: Record<string, unknown>, status?: string) => render(pagePath, fixtures, status)

afterEach(cleanupPageSsr)

describe('apps dashboard page server render', () => {
  it('Apps tab: apps with the most to test come first, each with its to-test items, staging and previews', async () => {
    const html = visible(await renderPage())
    expect(html.indexOf('>velo<')).toBeLessThan(html.indexOf('>kassa<'))
    expect(html.indexOf('>kassa<')).toBeLessThan(html.indexOf('>notes<')) // ties sort by name
    expect(html).toContain('2 to test')
    expect(html).toContain('Velo changed')
    expect(html).toContain('<li>Open it</li><li>Tap it</li>')
    expect(html).toContain('No staging URL configured.') // kassa
    expect(html).toContain('data-href="/api/status/login/notes?key=main"')
    expect(html).toContain('Updated 2026-11-15')
    expect(html).toContain('data-href="/api/status/login/velo?key=pr77"')
    expect(html).toContain('<reply>pr:77</reply>')
    expect(html).toContain('href="https://github.com/FriendlyInternet/nuxt-crouton/pull/77"')
    expect(html).toMatch(/GitHub read at \d\d:\d\d · [^<]*with problems<\/p><p class="text-xs text-dimmed">GitHub was slow</) // totest's read line, via olderReadAt
  })

  // covers: T4 (#3045)
  it('Apps tab: a preview gets Good to go / Not ok only when the inbox asks the owner about it', async () => {
    const html = visible(await renderPage())
    expect(html).toContain('<reply>pr:77</reply>')
    expect(html).toContain('Velo other preview')
    expect(html).toContain('data-href="/api/status/login/velo?key=pr78"')
    expect(html).not.toContain('<reply>pr:78</reply>')
  })

  // covers: T3 (#5790)
  it('Decisions + Changelog tabs: no "Waiting on you" card, decision row (closed), changelog rows', async () => {
    const html = visible(await renderPage())
    expect(html).not.toContain('Waiting on you')
    expect(html).not.toContain('Pick a colour')
    expect(html).toContain('Cards over tabs')
    expect(html).toContain('aria-expanded="false"')
    expect(html).not.toContain('Fewer taps') // detail only after a tap
    expect(html).not.toContain('No decisions yet.')
    expect(html).toContain('Inbox first')
    expect(html).toContain('data-c="status"') // area filter
  })

  // covers: T2 (#4352)
  it('Changelog tab: day header, kind icon, two-line title button, chores hidden behind a switch', async () => {
    const html = visible(await renderPage())
    expect(html).toContain('>Today<')
    expect(html).toContain('🐞')
    expect(html).toMatch(/<button[^>]*class="[^"]*line-clamp-2[^"]*"[^>]*aria-expanded="false"[^>]*>\s*Inbox first/)
    expect(html).toContain('data-c="Show chores"')
    expect(html).not.toContain('Record context-budget inventory')
    expect(html).not.toContain('data-c="Pipeline"') // the chips count only shown rows
  })

  // covers: T2 (#5790); #5960 (the map moved to its own page: five loading lines, not six)
  it('loading and empty states', async () => {
    const loading = visible(await renderPage({}, 'pending'))
    expect(loading.match(/Loading…/g)?.length).toBe(5)
    expect(loading).not.toContain('No apps found.')
    const empty = visible(await renderPage({}))
    expect(empty).toContain('No apps found.')
    expect(empty).not.toContain('Nothing to test yet.')
    expect(empty).toContain('No decisions yet.')
    expect(empty).toContain('No changes yet.')
    expect(empty).toContain('No clock jobs.')
    expect(empty).toContain('Nothing in the pipeline right now.')
    expect(empty).not.toContain('data-c="All"') // no filter buttons without options
  })

  // covers: T4; T2 (#5790); #5960 (no Map tab)
  it('Clock tab: five tabs ending in Pipeline (no Map tab), a missed job listed before an ok one, badge words + run link', async () => {
    const html = visible(await renderPage())
    expect(html).not.toContain('data-tab="To test"')
    expect(html).not.toContain('data-tab="Map"')
    expect(html).not.toContain('<flow')
    expect(html).not.toContain('data-c="general"')
    expect(html.match(/data-tab="[^"]+"/g)).toEqual(['Apps', 'Decisions', 'Changelog', 'Clock', 'Pipeline'].map(t => `data-tab="${t}"`))
    expect(html.indexOf('>housekeeping<')).toBeGreaterThan(-1)
    expect(html.indexOf('>housekeeping<')).toBeLessThan(html.indexOf('>pipeline-metrics<'))
    expect(html).toContain('daily 06:00 UTC')
    expect(html).toContain('data-color="error"')
    expect(html).toContain('>missed<')
    expect(html).toContain('>ran<')
    expect(html).toContain('href="https://gh/runs/5"')
    expect(html).toContain('Thu 19 Nov, 11:22') // last run in Europe/Brussels (UTC+1)
  })

  it('Clock tab: a job before its move to the clock is a grey "not on the clock yet", after the red rows', async () => {
    const html = visible(await renderPage())
    expect(html).toContain('>not on the clock yet<')
    expect(html.indexOf('>housekeeping<')).toBeLessThan(html.indexOf('>weekly<'))
    expect(html).not.toMatch(/data-color="error"[^>]*>not on the clock yet</)
  })

  it('Clock tab: each row is closed by default — the job description only shows after a tap', async () => {
    const html = visible(await renderPage())
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('data-open="false"')
    expect(html).not.toContain('data-open="true"')
    expect(html).not.toContain('Emails the weekly drift report.')
    expect(html).not.toContain('Copies the run history.')
  })

  it('tabs: below sm only the selected tab (Apps, at first) shows its label; from sm all do', async () => {
    const html = visible(await renderPage())
    expect(html).toContain('data-tab="Apps" data-tab-label>') // empty class: label always shown
    for (const t of ['Decisions', 'Changelog', 'Clock', 'Pipeline']) expect(html).toContain(`data-tab="${t}" data-tab-label="hidden sm:inline"`)
  })

  // covers: T6 (#4349)
  it('Pipeline tab: a read-only kanban with the six columns in order; each card links to GitHub in a new tab', async () => {
    const html = visible(await renderPage())
    expect(html).toContain('<kanban data-readonly="true">')
    expect(html.match(/data-column="[^"]+"/g)).toEqual(['Queued', 'Working', 'In review', 'Waits on you', 'To test', 'Done today'].map(c => `data-column="${c}"`))
    expect(html).toMatch(/data-column="Working"><a href="https:\/\/gh\/501" target="_blank" rel="noopener"/)
    expect(html).toContain('#501')
    expect(html).toContain('Board working ticket')
    expect(html).toContain('crouton-core') // package label without its prefix
    expect(html).toMatch(/data-column="In review">.*Board review ticket.*red check/)
    expect(html).toContain('2 tickets')
  })

  // covers: #6071 — the map's status icons and yellow line are slots, empty on the Pipeline tab
  it('Pipeline tab: the card\'s number line has no icon and the card no "Waits on you" line', async () => {
    const html = visible(await renderPage())
    const start = html.indexOf('<a href="https://gh/502"')
    const card = html.slice(start, html.indexOf('</a>', start))
    expect(card).toContain('<span class="flex items-center gap-1 text-xs text-muted">#502</span>')
    expect(card).not.toContain('<UIcon')
    expect(card).not.toContain('Waits on you')
    // #6097: the map's flex column and chat dot stay off the Pipeline tab (no `fill`, empty `#trail`).
    expect(html.slice(start, html.indexOf('>', start))).toMatch(/class="[^"]*\bblock\b[^"]*"/)
    expect(html.slice(start, html.indexOf('>', start))).not.toContain('flex-col')
    expect(card).not.toContain('role="img"')
  })

  // covers: T3 (#5895) — the Pipeline-card half; the map half lives in map-page-ssr.test.ts (#5960)
  it('Pipeline tab: a Pipeline card keeps its link to GitHub', async () => {
    const html = visible(await renderPage())
    expect(html).toMatch(/data-column="Working"><a href="https:\/\/gh\/501" target="_blank" rel="noopener"/)
  })

  // #6040: the address names the tab, so More's lines open it and reload keeps it.
  describe('?tab= in the address', () => {
    const renderWith = (options: RenderOptions) => render(pagePath, undefined, undefined, options)

    it('?tab=clock opens on Clock without changing the address', async () => {
      const calls: unknown[][] = []
      let attrs: Record<string, unknown> = {}
      const html = visible(await renderWith({ query: { tab: 'clock' }, navigateTo: (...a) => calls.push(a), onTabs: (a) => { attrs = a } }))
      expect(html).toContain('data-tab="Clock" data-tab-label>')
      expect(html).toContain('data-tab="Apps" data-tab-label="hidden sm:inline"')
      expect(attrs.modelValue).toBe('clock')
      expect(calls).toEqual([])
    })

    it('an unknown ?tab= opens on Apps', async () => {
      const html = visible(await renderWith({ query: { tab: 'nope' } }))
      expect(html).toContain('data-tab="Apps" data-tab-label>')
    })

    it('selecting a tab replaces the address, keeping other keys; Apps drops the tab key', async () => {
      const calls: unknown[][] = []
      let attrs: Record<string, unknown> = {}
      await renderWith({ query: { tab: 'clock', x: '1' }, navigateTo: (...a) => calls.push(a), onTabs: (a) => { attrs = a } })
      const update = attrs['onUpdate:modelValue'] as (v: string) => void
      update('pipeline')
      expect(calls.at(-1)).toEqual([{ query: { tab: 'pipeline', x: '1' } }, { replace: true }])
      update('apps')
      expect(calls.at(-1)).toEqual([{ query: { x: '1' } }, { replace: true }])
    })
  })

  // The bottom bar (layouts/with-bar.vue) is the way back to the inbox now (#5961).
  it('no "← Inbox" button on top of the tabs', async () => {
    const html = visible(await renderPage())
    expect(html).not.toContain('data-c="Inbox"')
  })
})
