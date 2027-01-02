import { describe, it, expect } from 'vitest'
import { extractHowToTest, extractSteps, appFromFiles, hasOwnerOk, extractTargetPath, isSafePath, isGithubOnly, loadToTest, totestKey } from '../server/utils/totest-core'

const body = `Closes #1

## 👤 Summary
Does a thing.

## 🧪 How to test
1. Open the page
2. Click **Go**
- bullet step

## Other
ignored`

describe('extractHowToTest', () => {
  it('returns the section up to the next heading', () => {
    const s = extractHowToTest(body)!
    expect(s).toContain('Open the page')
    expect(s).not.toContain('ignored')
  })
  it('returns null when absent or empty', () => {
    expect(extractHowToTest('## Summary\nx')).toBeNull()
    expect(extractHowToTest('## How to test\n\n## Next')).toBeNull()
    expect(extractHowToTest(null)).toBeNull()
  })
})

describe('extractSteps', () => {
  it('strips numbering and bullets', () => {
    expect(extractSteps(extractHowToTest(body))).toEqual(['Open the page', 'Click **Go**', 'bullet step'])
  })
})

describe('appFromFiles', () => {
  it('finds the first app or poc', () => {
    expect(appFromFiles(['README.md', 'pocs/status/a.ts', 'apps/velo/b.ts'])).toBe('status')
    expect(appFromFiles(['packages/x/y.ts'])).toBeNull()
  })
})

describe('hasOwnerOk', () => {
  it('only counts the owner', () => {
    expect(hasOwnerOk([{ body: 'ok', user: { login: 'bot' } }], 'pmcp')).toBe(false)
    expect(hasOwnerOk([{ body: 'LGTM thanks', user: { login: 'PMCP' } }], 'pmcp')).toBe(true)
  })
})

describe('extractTargetPath', () => {
  it('finds an app path in backticks', () => {
    expect(extractTargetPath(['Open `/__review?file=packages/a/B.vue` and look'])).toBe('/__review?file=packages/a/B.vue')
  })
  it('finds a bare path and trims trailing punctuation', () => {
    expect(extractTargetPath(['Go to /admin/bookings.'])).toBe('/admin/bookings')
  })
  it('accepts same-host URLs only', () => {
    expect(extractTargetPath(['Visit https://a.pmcp.dev/x/y?z=1'], 'https://a.pmcp.dev')).toBe('/x/y?z=1')
    expect(extractTargetPath(['Visit https://evil.com/x'], 'https://a.pmcp.dev')).toBe('')
  })
  it('ignores words like and/or and returns empty when nothing matches', () => {
    expect(extractTargetPath(['Check this and/or that'])).toBe('')
    expect(extractTargetPath([])).toBe('')
  })
})

describe('isSafePath', () => {
  it('accepts plain absolute paths', () => {
    expect(isSafePath('/admin?x=1')).toBe(true)
  })
  it('rejects protocol-relative, schemes, backslashes, relative', () => {
    for (const bad of ['//evil.com', 'https://evil.com', '/\\evil.com', 'admin', '', '/a\nb', undefined]) {
      expect(isSafePath(bad)).toBe(false)
    }
  })
})

describe('isGithubOnly', () => {
  it('flags steps about the PR itself', () => {
    expect(isGithubOnly(['On this PR, the comment appears'])).toBe(true)
  })
  it('keeps app steps', () => {
    expect(isGithubOnly(['Open /admin', 'On this PR, see the diff'])).toBe(false)
    expect(isGithubOnly([])).toBe(false)
  })
})

// T4 (#6148): the To-test read moved out of the endpoint, against a fake `get`.
describe('loadToTest (#6148)', () => {
  const HOW = '## 🧪 How to test\n1. Open https://velo.staging/admin/x\n2. Click Go'
  const pull = (n: number, extra: Record<string, unknown> = {}) => ({
    number: n, title: `PR ${n}`, body: `Does ${n}.\n\n${HOW}`, html_url: `https://github.com/o/r/pull/${n}`, merged_at: '2027-01-01T10:00:00Z', ...extra
  })
  type Answer = { data: unknown, error: string | null }
  function fake(pulls: unknown[], o: { comments?: Record<number, unknown[]>, files?: Record<number, string[]>, fail?: string } = {}) {
    const calls: Array<{ path: string, fresh?: boolean }> = []
    const get = (async (path: string, opts?: { fresh?: boolean }): Promise<Answer> => {
      calls.push({ path, fresh: opts?.fresh })
      if (o.fail && path.includes(o.fail)) return { data: null, error: 'GitHub 500' }
      if (path.includes('/pulls?')) return { data: pulls, error: null }
      const c = /\/issues\/(\d+)\/comments/.exec(path)
      if (c) return { data: o.comments?.[Number(c[1])] ?? [], error: null }
      const f = /\/pulls\/(\d+)\/files/.exec(path)
      if (f) return { data: (o.files?.[Number(f[1])] ?? ['pocs/velo/app/x.vue']).map(filename => ({ filename })), error: null }
      return { data: null, error: 'GitHub 404' }
    }) as never
    return { calls, get }
  }
  const apps = [{ app: 'velo', stagingUrl: 'https://velo.staging' }]

  // covers: T4
  it('totestKey names the team', () => {
    expect(totestKey('t1')).toBe('status-totest:t1')
  })

  // covers: T4
  it('a merged PR with steps, an app and no owner ok → one pr row, staging address from apps; no status:to-test read; every read fresh', async () => {
    const { calls, get } = fake([pull(5)])
    const r = await loadToTest(get, apps)
    expect(r.error).toBeNull()
    expect(r.rows).toEqual([{
      kind: 'pr', number: 5, title: 'PR 5', url: 'https://github.com/o/r/pull/5', app: 'velo', what: 'Does 5.',
      steps: ['Open https://velo.staging/admin/x', 'Click Go'], to: '/admin/x', stagingUrl: 'https://velo.staging', mergedAt: '2027-01-01T10:00:00Z'
    }])
    expect(calls.some(c => c.path.includes('status:to-test'))).toBe(false)
    expect(calls.every(c => c.fresh === true)).toBe(true)
    expect(calls).toHaveLength(3) // the PR list, #5 comments, #5 files
  })

  // covers: T4
  it('an owner ok → no row (and no files read); no app in the files → no row', async () => {
    const ok = fake([pull(5)], { comments: { 5: [{ body: 'ok', user: { login: 'pmcp' } }] } })
    expect((await loadToTest(ok.get, apps)).rows).toEqual([])
    expect(ok.calls.some(c => c.path.includes('/files'))).toBe(false)
    const noApp = fake([pull(6)], { files: { 6: ['scripts/x.mjs'] } })
    expect((await loadToTest(noApp.get, apps)).rows).toEqual([])
  })

  // covers: T4
  it('GitHub-only steps → no row and no read for that PR; an unmerged or step-less PR is skipped too', async () => {
    const { calls, get } = fake([
      pull(7, { body: '## How to test\n1. On this PR, the comment appears' }),
      pull(8, { merged_at: null }),
      pull(9, { body: 'no steps here' })
    ])
    expect((await loadToTest(get, apps)).rows).toEqual([])
    expect(calls.map(c => c.path)).toEqual(['/repos/FriendlyInternet/nuxt-crouton/pulls?state=closed&sort=updated&direction=desc&per_page=30'])
  })

  // covers: T4
  it('an app not in apps → stagingUrl null', async () => {
    const { get } = fake([pull(5)], { files: { 5: ['apps/kassa/x.ts'] } })
    const r = await loadToTest(get, apps)
    expect(r.rows![0]).toMatchObject({ app: 'kassa', stagingUrl: null, to: '' })
  })

  // covers: T4
  it.each([
    ['the PR list', '/pulls?', 'GitHub 500'],
    ['a comments read', '/issues/6/comments', '#6: GitHub 500'],
    ['a files read', '/pulls/6/files', '#6: GitHub 500']
  ])('a failed read of %s → rows null with the error', async (_n, fail, error) => {
    const { get } = fake([pull(5), pull(6)], { fail })
    expect(await loadToTest(get, apps)).toEqual({ rows: null, error })
  })

  // covers: T4
  it('rows keep GitHub\'s order, even when a later PR answers first', async () => {
    const slow = (async (path: string) => {
      if (path.includes('/pulls?')) return { data: [pull(3), pull(2), pull(1)], error: null }
      if (path.includes('/issues/3/')) await new Promise(r => setTimeout(r, 20))
      if (path.includes('/files')) return { data: [{ filename: 'pocs/velo/a' }], error: null }
      return { data: [], error: null }
    }) as never
    expect((await loadToTest(slow, apps)).rows!.map(r => r.number)).toEqual([3, 2, 1])
  })
})
