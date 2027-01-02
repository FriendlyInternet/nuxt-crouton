import { describe, expect, it } from 'vitest'
import { appsKey, appsRead, loadLiveApps, loadPreviews, decidePreview, decidePrLogin, previewNoneHtml, noStagingHtml, notOnMainHtml, loginPlan, liveAppFromConfig, previewGoneHtml, parseDeployComment, resolvePreviewUrl, previewAsksOwner, type Preview } from '../server/utils/live-apps-core'

const body = '<!-- deploy-staging:velo -->\n🚀 **velo** preview for this PR: https://velo-pr12.example.workers.dev\n\n🔑 Review login'

describe('parseDeployComment', () => {
  it('extracts app and url', () => {
    expect(parseDeployComment(body)).toEqual({ app: 'velo', url: 'https://velo-pr12.example.workers.dev' })
  })
  it('ignores other comments and missing urls', () => {
    expect(parseDeployComment('hello')).toBeNull()
    expect(parseDeployComment('<!-- deploy-staging:velo -->\nno link')).toBeNull()
    expect(parseDeployComment(null)).toBeNull()
  })
})

// covers: T1 (#3045)
describe('previewAsksOwner', () => {
  const card = (over: Record<string, unknown>) => ({ kind: 'review', state: 'waiting', sourceType: 'pr', sourceNumber: 77, payload: {}, ...over }) as any
  it('true for a waiting review card on that PR', () => {
    expect(previewAsksOwner(77, [card({})])).toBe(true)
  })
  it('false with no cards', () => {
    expect(previewAsksOwner(77, [])).toBe(false)
  })
  it('false when the review cards for the PR are answered or stale', () => {
    expect(previewAsksOwner(77, [card({ state: 'answered' }), card({ state: 'stale' })])).toBe(false)
  })
  it('false for a waiting review card on another PR', () => {
    expect(previewAsksOwner(77, [card({ sourceNumber: 78 })])).toBe(false)
  })
  it('false for a waiting review card on an issue with the same number', () => {
    expect(previewAsksOwner(77, [card({ sourceType: 'issue' })])).toBe(false)
  })
  it('false for a waiting stuck-draft card on the PR', () => {
    expect(previewAsksOwner(77, [card({ kind: 'issue', payload: { stuck: 'draft' } })])).toBe(false)
  })
  it('false for a waiting link card on the PR', () => {
    expect(previewAsksOwner(77, [card({ kind: 'issue', payload: {} })])).toBe(false)
  })
})

describe('resolvePreviewUrl', () => {
  const previews: Preview[] = [{ app: 'velo', pr: 12, title: 't', updatedAt: '', url: 'https://a' }]
  it('resolves pr keys per app', () => {
    expect(resolvePreviewUrl(previews, 'velo', 'pr12')).toBe('https://a')
    expect(resolvePreviewUrl(previews, 'kassa', 'pr12')).toBeNull()
    expect(resolvePreviewUrl(previews, 'velo', 'pr13')).toBeNull()
    expect(resolvePreviewUrl(previews, 'velo', 'main')).toBeNull()
  })
})

describe('liveAppFromConfig', () => {
  it('honours reviewLogin opt-out', () => {
    expect(liveAppFromConfig('x', { stagingUrl: 'https://x', reviewLogin: false })).toEqual({ app: 'x', stagingUrl: 'https://x', hasSignIn: false })
    expect(liveAppFromConfig('y', {})).toEqual({ app: 'y', stagingUrl: null, hasSignIn: true })
  })
})

describe('decidePreview', () => {
  const open: Preview[] = [{ app: 'velo', pr: 12, title: 't', updatedAt: '', url: 'https://a' }]
  it('redirects to an open PR preview', () => {
    expect(decidePreview(open, 'velo', 'pr12')).toEqual({ gone: false, url: 'https://a' })
  })
  it('reports a merged/closed PR as gone', () => {
    expect(decidePreview(open, 'velo', 'pr99')).toEqual({ gone: true, pr: 99 })
    expect(decidePreview([], 'velo', 'pr12')).toEqual({ gone: true, pr: 12 })
  })
  it('renders a readable page linking to staging', () => {
    const html = previewGoneHtml(99, 'velo', 'https://velo.example')
    expect(html).toContain('PR #99 was merged or closed')
    expect(html).toContain('href="https://velo.example"')
  })
})

describe('GitHub call budget', () => {
  const cfg = (o: object) => ({ content: btoa(JSON.stringify(o)) })
  const makeGet = (failPath?: string) => {
    const calls: string[] = []
    const get = async (path: string) => {
      calls.push(path)
      if (failPath && path.includes(failPath)) return { data: null, error: 'GitHub 403' }
      if (path.includes('/git/trees/')) {
        const tree = Array.from({ length: 15 }, (_, i) => ({ path: `apps/a${i}/deploy.config.json`, type: 'blob' }))
        return { data: { tree: [...tree, { path: 'apps/x/README.md', type: 'blob' }] }, error: null }
      }
      if (path.includes('/contents/')) return { data: cfg({ stagingUrl: 'https://s' }), error: null }
      if (path.includes('/pulls?')) return { data: Array.from({ length: 50 }, (_, i) => ({ number: i + 1, title: 't', updated_at: '' })), error: null }
      return { data: path.includes('/issues/12/comments') ? [{ body }] : [], error: null }
    }
    return { calls, get: get as never }
  }
  it('makes 1 call per open PR: 15 apps + 50 open PRs stays within 70 calls', async () => {
    const { calls, get } = makeGet()
    const apps = await loadLiveApps(get)
    const previews = await loadPreviews(get)
    expect(apps.data).toHaveLength(15)
    expect(previews.data).toEqual([{ app: 'velo', pr: 12, title: 't', updatedAt: '', url: 'https://velo-pr12.example.workers.dev' }])
    expect(calls.length).toBeLessThanOrEqual(70)
  })
  it('reports failed config reads instead of swallowing them', async () => {
    const { get } = makeGet('/contents/')
    const r = await loadLiveApps(get)
    expect(r.data).toEqual([])
    // #6148: a config read that answers 403 is a request failure → `error`, not `problems`
    expect(r.error).toContain('GitHub 403')
    expect(r.problems).toBeNull()
  })
})

// T1 (#6148): the stored Apps copy — its key, the two kinds of trouble, and the join of apps + previews.
describe('the Apps copy (#6148)', () => {
  const cfg = (o: object) => ({ content: btoa(JSON.stringify(o)) })
  const treeOf = (...apps: string[]) => ({ tree: apps.map(a => ({ path: `apps/${a}/deploy.config.json`, type: 'blob' })) })
  const getWith = (contents: Record<string, { data: unknown, error: string | null }>, tree: unknown = treeOf('velo', 'kassa', 'crate')) =>
    (async (path: string) => {
      if (path.includes('/git/trees/')) return { data: tree, error: null }
      const hit = Object.keys(contents).find(k => path.includes(k))
      return hit ? contents[hit] : { data: cfg({ stagingUrl: 'https://s' }), error: null }
    }) as never

  // covers: T1
  it('appsKey names the team', () => {
    expect(appsKey('t1')).toBe('status-apps:t1')
  })

  // covers: T1
  it('one malformed config → the other apps, no error, problems names the file', async () => {
    const r = await loadLiveApps(getWith({ 'apps/kassa/': { data: { content: btoa('{nope') }, error: null } }))
    expect(r.data.map(a => a.app)).toEqual(['crate', 'velo'])
    expect(r.error).toBeNull()
    expect(r.problems).toBe('apps/kassa/deploy.config.json: malformed JSON')
  })

  // covers: T1
  it('an empty config and a truncated tree are problems too, not errors', async () => {
    const r = await loadLiveApps(getWith({ 'apps/kassa/': { data: {}, error: null } }, { ...treeOf('velo', 'kassa'), truncated: true }))
    expect(r.data.map(a => a.app)).toEqual(['velo'])
    expect(r.error).toBeNull()
    expect(r.problems).toBe('git tree truncated; apps/kassa/deploy.config.json: no content')
  })

  // covers: T1
  it('a failed config request → error', async () => {
    const r = await loadLiveApps(getWith({ 'apps/kassa/': { data: null, error: 'GitHub 500' } }))
    expect(r.data.map(a => a.app)).toEqual(['crate', 'velo'])
    expect(r.error).toBe('apps/kassa/deploy.config.json: GitHub 500')
    expect(r.problems).toBeNull()
  })

  const apps = [
    { app: 'kassa', stagingUrl: null, hasSignIn: false },
    { app: 'velo', stagingUrl: 'https://velo.staging', hasSignIn: true }
  ]
  const previews: Preview[] = [
    { app: 'velo', pr: 77, title: 'A', updatedAt: 'u1', url: 'https://velo-pr77' },
    { app: 'velo', pr: 78, title: 'B', updatedAt: 'u2', url: 'https://velo-pr78' },
    { app: 'gone', pr: 79, title: 'C', updatedAt: 'u3', url: 'https://gone-pr79' }
  ]

  // covers: T1
  it('appsRead joins each app with its own previews (no asksOwner); an app with none → previews []', () => {
    expect(appsRead({ data: apps, error: null, problems: 'x: malformed JSON' }, { data: previews, error: null })).toEqual({
      rows: [
        { app: 'kassa', stagingUrl: null, hasSignIn: false, previews: [] },
        { app: 'velo', stagingUrl: 'https://velo.staging', hasSignIn: true, previews: [
          { pr: 77, title: 'A', updatedAt: 'u1', url: 'https://velo-pr77' },
          { pr: 78, title: 'B', updatedAt: 'u2', url: 'https://velo-pr78' }
        ] }
      ],
      error: null,
      problems: 'x: malformed JSON'
    })
  })

  // covers: T1
  it('appsRead: a request error in the apps or in the previews → rows null and that error', () => {
    expect(appsRead({ data: apps, error: 'GitHub 500', problems: null }, { data: previews, error: null })).toEqual({ rows: null, error: 'GitHub 500' })
    expect(appsRead({ data: apps, error: null, problems: null }, { data: [], error: '#10: GitHub 502' })).toEqual({ rows: null, error: '#10: GitHub 502' })
    expect(appsRead({ data: [], error: 'a' }, { data: [], error: 'b' })).toEqual({ rows: null, error: 'a; b' })
  })
})

describe('decidePrLogin', () => {
  const deploy = '<!-- deploy-staging:velo -->\npreview for this PR: https://velo-pr7.example.dev'
  const mk = (state: string, pages: Array<Array<{ body: string }>>) => (async (path: string) => {
    if (path.includes('/pulls/')) return { data: { state }, error: null }
    const page = Number(/&page=(\d+)/.exec(path)?.[1] ?? 1)
    return { data: pages[page - 1] ?? [], error: null }
  }) as never
  const filler = Array.from({ length: 100 }, () => ({ body: 'x' }))
  it('finds a deploy comment on page 3 of the PR own comments', async () => {
    const get = mk('open', [filler, filler, [{ body: deploy }]])
    expect(await decidePrLogin(get, 'velo', 'pr7')).toEqual({ gone: false, url: 'https://velo-pr7.example.dev' })
  })
  it('reports gone only when the PR is closed', async () => {
    expect(await decidePrLogin(mk('closed', [[{ body: deploy }]]), 'velo', 'pr7')).toEqual({ gone: true, pr: 7 })
  })
  it('says no build yet for an open PR without a comment', async () => {
    expect(await decidePrLogin(mk('open', [[{ body: 'hi' }]]), 'velo', 'pr7')).toEqual({ gone: 'none', pr: 7 })
    expect(previewNoneHtml(7, 'velo', 'https://s')).toContain('PR #7 has no test build yet')
  })
  it('finds a deploy comment older than 400 other repo comments, and skips merged PRs', async () => {
    const paths: string[] = []
    const get = (async (p: string) => {
      paths.push(p)
      if (p.includes('/pulls?')) return { data: [{ number: 5, title: 'open', updated_at: 'u' }], error: null }
      if (p.includes('/issues/5/comments')) return { data: [{ body: deploy }], error: null }
      return { data: [], error: null }
    }) as never
    const r = await loadPreviews(get)
    expect(r.data).toEqual([{ app: 'velo', pr: 5, title: 'open', updatedAt: 'u', url: 'https://velo-pr7.example.dev' }])
    expect(paths).toHaveLength(2)
    expect(paths.some(p => p.includes('issues/comments'))).toBe(false)
  })
})

describe('apps without a staging address', () => {
  it('none/gone pages omit the staging link when stagingUrl is empty', () => {
    expect(previewNoneHtml(7, 'spike', '')).not.toContain('href=""')
    expect(previewNoneHtml(7, 'spike', '')).not.toContain('staging</a>')
    expect(previewGoneHtml(7, 'spike', '')).not.toContain('href=""')
    expect(previewNoneHtml(7, 'spike', 'https://s')).toContain('Open spike staging')
  })
  it('main 404 says the app only has PR test builds', () => {
    const html = noStagingHtml('spike')
    expect(html).toContain('only has PR test builds')
    expect(html).not.toContain('deploy.config.json')
  })
})

describe('loginPlan', () => {
  const open = { gone: false as const, url: 'https://pr3188.example.dev' }
  it('PR key for an app not on main signs in on the PR preview', () => {
    expect(loginPlan(null, 'devframe-spike', 'pr3188', true, open)).toEqual({ kind: 'redirect', base: 'https://pr3188.example.dev', signIn: true })
  })
  it('PR key with an empty staging address still signs in on the preview', () => {
    expect(loginPlan({ stagingUrl: '', hasSignIn: true }, 'spike', 'pr3188', true, open)).toEqual({ kind: 'redirect', base: 'https://pr3188.example.dev', signIn: true })
  })
  it('main with an empty staging address is a 404 page', () => {
    const p = loginPlan({ stagingUrl: '', hasSignIn: true }, 'spike', 'main', true)
    expect(p).toMatchObject({ kind: 'page', status: 404 })
  })
  it('main for an unknown app is a not-on-main 404', () => {
    expect(loginPlan(null, 'x', 'main', true)).toMatchObject({ kind: 'page', status: 404 })
  })
  it('not-on-main page text says it only has PR test builds', () => {
    const p = loginPlan(null, 'x', 'main', true)
    expect(p).toMatchObject({ kind: 'page', status: 404 })
    const html = (p as { html: string }).html
    expect(html).toBe(notOnMainHtml('x'))
    expect(html).toContain('not on main yet — it only has PR test builds')
  })
  it('PR key for an app with a staging address redirects to the PR preview, not staging', () => {
    expect(loginPlan({ stagingUrl: 'https://x', hasSignIn: true }, 'a', 'pr7', true, { gone: false, url: 'https://pr7.example.dev' }))
      .toEqual({ kind: 'redirect', base: 'https://pr7.example.dev', signIn: true })
  })
  it('main with an address is unchanged; opt-out or no secret skips sign-in', () => {
    expect(loginPlan({ stagingUrl: 'https://s', hasSignIn: true }, 'a', 'main', true)).toEqual({ kind: 'redirect', base: 'https://s', signIn: true })
    expect(loginPlan({ stagingUrl: 'https://s', hasSignIn: false }, 'a', 'main', true)).toMatchObject({ signIn: false })
    expect(loginPlan({ stagingUrl: 'https://s', hasSignIn: true }, 'a', 'main', false)).toMatchObject({ signIn: false })
  })
  it('gone / none PR previews map to 410 / 404', () => {
    expect(loginPlan(null, 'a', 'pr1', true, { gone: true, pr: 1 })).toMatchObject({ status: 410 })
    expect(loginPlan(null, 'a', 'pr1', true, { gone: 'none', pr: 1 })).toMatchObject({ status: 404 })
  })
})

describe('decidePrLogin for an app not on main', () => {
  it('devframe-spike pr3188 resolves from the PR own comments', async () => {
    const get = (async (path: string) => {
      if (path.includes('/pulls/3188')) return { data: { state: 'open' }, error: null }
      return { data: [{ body: '<!-- deploy-staging:devframe-spike -->\npreview for this PR: https://devframe-spike-pr3188.example.dev' }], error: null }
    }) as never
    expect(await decidePrLogin(get, 'devframe-spike', 'pr3188')).toEqual({ gone: false, url: 'https://devframe-spike-pr3188.example.dev' })
  })
})
