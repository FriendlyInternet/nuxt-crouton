import { afterEach, describe, expect, it } from 'vitest'
import { resolve } from 'node:path'
import { appDir, cleanupPageSsr, mapNode, renderPage as render, visible, type RenderOptions } from './helpers/page-ssr'

// Server-renders the REAL pages/index.vue — the map, the app's first screen since #6028 (#5960: the map moved out
// of the All apps tabs onto its own page) — with the REAL components/dashboard/* components, through the same stubs
// and fixtures as the apps page test (tests/helpers/page-ssr.ts). These are the Map tab's cases from
// apps-page-ssr.test.ts, plus the first screen's GitHub read (#6028).

const pagePath = resolve(appDir, 'pages/index.vue')
const renderPage = (fixtures?: Record<string, unknown>, status?: string, options?: RenderOptions) => render(pagePath, fixtures, status, options)

afterEach(cleanupPageSsr)

describe('map page server render', () => {
  // covers: #5749 (Map tab)
  it('Map tab: an ephemeral read-only canvas of the epic box, its two cards and one arrowed line; parked and other issues counted', async () => {
    const html = visible(await renderPage())
    expect(html).toContain('<flow data-mode="ephemeral" data-controls="false" data-fit="false" data-background="false">')
    expect(html.match(/data-id="\d+" data-type="\w+" data-parent(="\d+")?/g)).toEqual([
      'data-id="700" data-type="mapGroup" data-parent', // empty = top level
      'data-id="701" data-type="mapTicket" data-parent="700"',
      'data-id="702" data-type="mapTicket" data-parent="700"'
    ])
    expect(html).not.toContain('data-locked="false"')
    expect(html).toContain('<edge data-edge="701 to 702" data-marker="arrowclosed">')
    // The epic box: number (a button, #5895), chat, title, progress line.
    expect(html).not.toContain('href="https://gh/700"')
    expect(html).toMatch(/<button type="button" class="font-medium text-highlighted hover:underline">#700<\/button>/)
    expect(html).toContain('Map epic')
    expect(html).toContain('25 of 26 done')
    // covers: T6 — the epic box is a grey patch: its chat colour (sky) no longer shows on it (#6048).
    const box = html.slice(html.indexOf('data-id="700"'), html.indexOf('data-id="701"'))
    expect(box).not.toContain('sky')
    // The cards: the Pipeline card as a button (a tap opens it in place, #5895), with its status icon (#6071), draft PR, area, chat and red check.
    // #6097: with `fill` the card is a top-aligned flex column.
    expect(html).toMatch(/<button type="button" class="[^"]*\bh-full\b[^"]*"><span class="flex items-center gap-1 text-xs text-muted"><UIcon [^>]*aria-label="Waits on #701"><\/UIcon>#702</)
    expect(html).toMatch(/<button type="button" class="[^"]*\boverflow-hidden\b[^"]*"><span class="flex items-center gap-1 text-xs text-muted"><UIcon [^>]*aria-label="Waits on #701"><\/UIcon>#702</)
    expect(html).not.toContain('href="https://gh/702"')
    expect(html).toMatch(/aria-label="Waits on #701".*Map waiting ticket.*draft PR #802/)
    // #5994: the red check comes first in the badge row, the area last (a crowded card cuts from the end).
    // #6097: the chat is a dot in the number line (before the title), never its name in the badge row.
    expect(html).toMatch(/aria-label="Working".*aria-label="mint chat".*Map blocker ticket.*red check.*crouton-flow/)
    expect(html).not.toContain('Map parked')
    expect(html).not.toContain('Map other issue')
    expect(html).toContain('1 parked epic and 1 parked ticket are not shown. 1 other issue is not shown.')
  })

  // covers: T3 (#5895) — the map half; the Pipeline card's link stays in apps-page-ssr.test.ts
  it('Map tab: a tap on the map never leaves the app: no link inside the canvas', async () => {
    const html = visible(await renderPage())
    const flow = html.slice(html.indexOf('<flow'), html.indexOf('</flow>'))
    expect(flow).toContain('data-id="702"')
    expect(flow).not.toMatch(/<a[\s>]/)
    expect(flow).toMatch(/<button type="button"[^>]*><span class="flex items-center gap-1 text-xs text-muted"><UIcon [^>]*><\/UIcon>#702</)
    expect(html).not.toContain('role="dialog"') // nothing opened before a tap
  })

  // covers: T9 (#5777); T13 (#5872, #5918)
  it('Map tab: a "Show parked" switch (off at first) and a "Top" button over the canvas', async () => {
    const html = visible(await renderPage())
    expect(html).toContain('data-c="Show parked"')
    expect(html).toMatch(/<button data-c="Top"[^>]*class="absolute bottom-3 left-3 z-10"/)
    expect(html).not.toContain('Running now')
    expect(html).toContain('1 parked epic and 1 parked ticket are not shown. 1 other issue is not shown.')
    expect(html).not.toContain('Map parked')
  })

  // covers: T14 (#5872)
  it('Map tab: one section heading per initiative; nodes without an initiative go under "None"', async () => {
    const html = visible(await renderPage())
    expect(html).toMatch(/<node data-id="h-none" data-type="mapHeading" data-parent data-locked="true">/)
    expect(html).toMatch(/<span class="text-sm font-semibold text-muted">None<\/span><span class="text-sm text-muted"> · 1 epic, 2 tickets<\/span>/)
  })

  // covers: T2 (#5994) — each status means one thing; "Blocked" is gone. #6071: a status is an icon, "Waits on you" a line.
  it('Map tab: a pause icon for a held node with no card, "Waits on you" under the title for a card, "To test" wins on an epic', async () => {
    const nodes = [
      mapNode({ number: 800, title: 'Held epic', kind: 'epic', labels: { toTest: true }, cards: ['c-800'] }),
      mapNode({ number: 801, title: 'Held ticket', parent: 800, labels: { blocked: true } }),
      mapNode({ number: 802, title: 'Asking ticket', parent: 800, labels: { blocked: true }, cards: ['c-802'], blockedBy: [801] }),
      mapNode({ number: 803, title: 'Asking epic', kind: 'epic', cards: ['c-803'] }),
      mapNode({ number: 804, title: 'Working epic', kind: 'epic', stage: 'working' })
    ]
    const html = visible(await renderPage({ '/api/status/map': { data: { updatedAt: '2026-12-25T10:00:00Z', nodes }, error: null } }))
    const at = (n: number) => html.slice(html.indexOf(`data-id="${n}"`), html.indexOf('</node>', html.indexOf(`data-id="${n}"`)))
    expect(html).not.toContain('Blocked')
    const held = at(801)
    expect(held).toMatch(/<UIcon [^>]*aria-label="On hold"><\/UIcon>#801/)
    expect(held).not.toContain('>On hold<')
    const asking = at(802)
    expect(asking).toMatch(/Asking ticket.*Waits on you/)
    expect(asking).toMatch(/<UIcon [^>]*aria-label="Waits on #801">/)
    expect(asking).not.toContain('data-variant="outline">Waits on #801<')
    const epicBox = at(800)
    expect(epicBox).toContain('To test')
    expect(epicBox).not.toContain('Waits on you')
    // #6097: a yellow dot, no hand.
    expect(at(803)).toMatch(/Asking epic<\/p><span [^>]*><span class="[^"]*rounded-full bg-warning"[^>]*><\/span>Waits on you<\/span>/)
    expect(at(803)).not.toContain('i-lucide-hand')
    expect(asking).toMatch(/<span class="[^"]*rounded-full bg-warning"[^>]*><\/span>Waits on you/)
    expect(asking).not.toContain('i-lucide-hand')
    expect(at(804)).not.toContain('<UIcon')
  })

  // covers: #6071 — the rule: on the map a status is a small grey icon, never a word
  it('Map tab: no status word inside the canvas; "To test" and "Waits on you" once each, nothing yellow but the yellow dot', async () => {
    const stages = ['queued', 'working', 'review', 'test', 'done'] as const
    const nodes = [
      ...stages.map((stage, i) => mapNode({ number: 900 + i, title: `Stage ${stage}`, stage })),
      mapNode({ number: 910, title: 'Rule held', labels: { blocked: true } }),
      mapNode({ number: 911, title: 'Rule chore', labels: { chore: true } }),
      mapNode({ number: 912, title: 'Rule idle' }),
      mapNode({ number: 913, title: 'Rule waiting', blockedBy: [912] }),
      mapNode({ number: 914, title: 'Rule asking', cards: ['c-914'] })
    ]
    const html = visible(await renderPage({ '/api/status/map': { data: { updatedAt: '2026-12-25T10:00:00Z', nodes }, error: null } }))
    const flowHtml = html.slice(html.indexOf('<flow'), html.indexOf('</flow>'))
    const text = flowHtml.replace(/<[^>]*>/g, ' ')
    for (const word of ['Queued', 'Working', 'In review', 'Done today', 'On hold', 'Recurring chore', 'Not started', 'Waits on #']) {
      expect(text).not.toContain(word)
    }
    expect(text.split('To test').length - 1).toBe(1)
    expect(text.split('Waits on you').length - 1).toBe(1)
    expect(flowHtml).not.toContain('data-color="warning"')
    const at = (n: number) => flowHtml.slice(flowHtml.indexOf(`data-id="${n}"`), flowHtml.indexOf('</node>', flowHtml.indexOf(`data-id="${n}"`)))
    expect(at(901)).toMatch(/<UIcon [^>]*animate-pulse[^>]*>/)
    expect(at(912)).not.toContain('<UIcon')
  })

  // covers: T1 (#6097) — a chat is a small dot in its colour at the right end of the number line, never its name
  it('Map tab: a chat-run card shows a dot in its colour after the number, no chat name; no chat, no dot', async () => {
    const nodes = [
      mapNode({ number: 920, title: 'Sky ticket', chat: 'sky' }),
      mapNode({ number: 921, title: 'Lone ticket' })
    ]
    const html = visible(await renderPage({ '/api/status/map': { data: { updatedAt: '2026-12-25T10:00:00Z', nodes }, error: null } }))
    const flowHtml = html.slice(html.indexOf('<flow'), html.indexOf('</flow>'))
    const at = (n: number) => flowHtml.slice(flowHtml.indexOf(`data-id="${n}"`), flowHtml.indexOf('</node>', flowHtml.indexOf(`data-id="${n}"`)))
    const sky = at(920)
    const dots = sky.match(/<span [^>]*role="img"[^>]*>/g) ?? []
    expect(dots).toHaveLength(1)
    expect(dots[0]).toContain('ml-auto')
    expect(dots[0]).toContain('aria-label="sky chat"')
    expect(dots[0]).toContain('background-color:#0ea5e9')
    expect(sky).toMatch(/#920<span [^>]*role="img"[^>]*aria-label="sky chat"/)
    expect(sky.replace(/<[^>]*>/g, ' ')).not.toContain('sky')
    expect(at(921)).not.toContain('role="img"')
    expect(at(921)).not.toContain(' chat"')
    expect(flowHtml).not.toContain('i-lucide-hand')
  })

  // covers: #6002 — the "Waits on you" strip above the map
  it('Map page: a "Waits on you" strip with one pill per node with questions ("· 2" for two) and a pill for a parked ticket\'s question', async () => {
    const nodes = [
      mapNode({ number: 810, title: 'Strip one-question ticket', cards: ['c-1'] }),
      mapNode({ number: 811, title: 'Strip two-question ticket', cards: ['c-2', 'c-3'] }),
      mapNode({ number: 812, title: 'Strip parked epic', kind: 'epic', labels: { parked: true } }),
      mapNode({ number: 813, title: 'Strip parked ticket', parent: 812, cards: ['c-4'] })
    ]
    const card = (id: string, sourceNumber: number, title: string) => ({ id, kind: 'review', state: 'waiting', askedAt: '2026-12-01T00:00:00Z', title, ask: 'ok?', link: `https://gh/${sourceNumber}`, payload: null, sourceType: 'issue', sourceNumber })
    const inbox = [card('c-1', 810, 'Q1'), card('c-2', 811, 'Q2'), card('c-3', 811, 'Q3'), card('c-4', 813, 'Parked question')]
    const html = visible(await renderPage({
      '/api/status/map': { data: { updatedAt: '2026-12-25T10:00:00Z', nodes }, error: null },
      '/api/teams/team-1/inbox-cards': inbox
    }))
    const strip = html.slice(0, html.indexOf('<flow'))
    expect(strip).toContain('Waits on you · 3')
    expect(strip).toContain('#810 Strip one-question ticket')
    expect(strip).toMatch(/#811 Strip two-question ticket<\/span><span class="shrink-0">· 2<\/span>/)
    expect(strip).toContain('#813 Parked question')
    expect(strip).not.toContain('Nothing waits on you.')
    expect(html).not.toContain('role="dialog"') // a pill opens nothing before a tap
  })

  // covers: #6028 — until the first screen's GitHub read is over, an empty inbox is not "nothing"
  it('Map page: with an empty inbox the strip says "Checking GitHub…" in the first HTML, and no "Waits on you ·" label', async () => {
    const html = visible(await renderPage({ '/api/status/map': { data: { updatedAt: null, nodes: [mapNode({ number: 820, title: 'Calm ticket' })] }, error: null }, '/api/teams/team-1/inbox-cards': [] }))
    const strip = html.slice(0, html.indexOf('<flow'))
    expect(strip).toContain('Checking GitHub…')
    expect(strip).not.toContain('Waits on you ·')
    expect(strip).not.toContain('Nothing waits on you.')
  })

  // covers: #6028 — the rule: the first screen is the one that reads GitHub when the app opens
  it('Map page: the server render calls $fetch zero times; on mount it starts exactly one GitHub read', async () => {
    const fetchCalls: unknown[][] = []
    const mounted: Array<() => unknown> = []
    await renderPage(undefined, undefined, {
      fetchCalls,
      onMounted: (cb) => { mounted.push(cb) },
      fetchAnswer: url => (url.endsWith('/inbox-cards') ? [] : null)
    })
    expect(fetchCalls).toEqual([]) // nothing during the server render (the sync runs on mount only)
    expect(mounted.length).toBeGreaterThan(0)
    for (const cb of mounted) await cb()
    expect(fetchCalls.filter(c => c[0] === '/api/cards/sync')).toEqual([['/api/cards/sync', { method: 'POST' }]])
    // The read is followed by the GitHub notes (on mount, then again after the read).
    expect(fetchCalls.some(c => c[0] === '/api/cards/read-at')).toBe(true)
  })

  // covers: #6028 — the read-time line and the sync alert sit above the map
  it('Map page: the GitHub notes sit above the strip, inside one spaced wrapper', async () => {
    const html = visible(await renderPage())
    expect(html.indexOf('<div class="mb-3 space-y-3">')).toBeGreaterThan(-1)
    expect(html.indexOf('<div class="mb-3 space-y-3">')).toBeLessThan(html.indexOf('<flow'))
  })

  // covers: T2 (#5790) — the map's line of the loading/empty case
  it('Map tab: no map before the first sync', async () => {
    const empty = visible(await renderPage({}))
    expect(empty).not.toContain('<flow')
    // The page itself is only the map: no tabs.
    expect(empty).not.toContain('data-tab=')
  })
})
