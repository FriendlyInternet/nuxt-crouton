import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { generateKeyPairSync } from 'node:crypto'
import { githubSink } from '../src/runtime/server/sinks/github'
import type { Annotation } from '../src/runtime/overlay/capture'
import type { SinkContext } from '../src/runtime/server/sinks/types'
import { parseLogLine } from '../src/runtime/shared/logLine.mjs'

const annotation: Annotation = {
  route: '/x', cssSelector: '#b', componentFile: 'app/X.vue',
  boundingBox: { x: 0, y: 0, width: 1, height: 1 }, commentText: 'hi', createdAt: 't'
}
const ctx = (config: Record<string, unknown>): SinkContext => ({ config, event: {} as never })

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' }
})

const g = globalThis as Record<string, unknown>
const originalFetch = g.fetch
const original$fetch = g.$fetch

function stubCommentPost() {
  g.$fetch = vi.fn(async () => ({ html_url: 'https://github.com/o/r/pull/5#issuecomment-1' }))
}
function stubTokenMint(token = 'minted-tok') {
  g.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ token }) }))
}

describe('github sink', () => {
  beforeEach(() => { stubCommentPost(); stubTokenMint() })
  afterEach(() => { g.fetch = originalFetch; g.$fetch = original$fetch })

  it('errors (no network) when neither App creds nor PAT are set', async () => {
    const res = await githubSink(annotation, '# md', ctx({ githubRepository: 'o/r', githubPr: '5' }))
    expect(res.ok).toBe(false)
    expect(res.error).toMatch(/not configured/i)
    expect(g.$fetch).not.toHaveBeenCalled()
    expect(g.fetch).not.toHaveBeenCalled()
  })

  it('errors when repository / pr are missing even with a token', async () => {
    const res = await githubSink(annotation, '# md', ctx({ githubToken: 'pat' }))
    expect(res.ok).toBe(false)
    expect(res.error).toMatch(/not configured/i)
  })

  it('posts via the interim PAT (no token mint) to issues/{pr}/comments', async () => {
    const res = await githubSink(annotation, '# md', ctx({ githubToken: 'pat-123', githubRepository: 'o/r', githubPr: '5' }))
    expect(res.ok).toBe(true)
    expect(res.data?.commentUrl).toContain('issuecomment')
    expect(g.fetch).not.toHaveBeenCalled() // no mint when using the PAT
    const [url, opts] = (g.$fetch as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(url).toBe('https://api.github.com/repos/o/r/issues/5/comments')
    expect(opts.headers.Authorization).toBe('Bearer pat-123')
    expect(opts.body).toEqual({ body: '# md' })
  })

  it('mints a short-lived App token and posts with it', async () => {
    const res = await githubSink(annotation, '# md', ctx({
      githubAppId: '123', githubAppPrivateKey: privateKey, githubAppInstallationId: '999',
      githubRepository: 'o/r', githubPr: '5'
    }))
    expect(res.ok).toBe(true)
    expect(g.fetch).toHaveBeenCalledOnce() // minted the installation token
    const [, opts] = (g.$fetch as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(opts.headers.Authorization).toBe('Bearer minted-tok')
  })

  it('prefers App credentials over the interim PAT', async () => {
    await githubSink(annotation, '# md', ctx({
      githubAppId: '123', githubAppPrivateKey: privateKey, githubAppInstallationId: '999',
      githubToken: 'pat-should-not-be-used', githubRepository: 'o/r', githubPr: '5'
    }))
    const [, opts] = (g.$fetch as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(opts.headers.Authorization).toBe('Bearer minted-tok')
  })

  // covers: T1 — staging review build opens a new issue per note (#5350).
  describe('staging review mode (issue per note)', () => {
    const staging = (extra: Record<string, unknown> = {}) => ctx({
      stagingReview: true, githubToken: 'pat', githubRepository: 'o/r', appName: 'velo', ...extra
    })
    const visitAnn: Annotation = { ...annotation, route: '/admin/x', commentText: 'Button is cut off', visit: { session: '8vpxq0yg', start: Date.now() - 60_000 } }
    const calls = () => (g.$fetch as ReturnType<typeof vi.fn>).mock.calls
    beforeEach(() => {
      g.$fetch = vi.fn(async () => ({ html_url: 'https://github.com/o/r/issues/77', number: 77 }))
    })

    it('ignores a stale PR number: one POST to /issues, none to /issues/5/comments', async () => {
      const res = await githubSink(visitAnn, '# md', staging({ githubPr: '5' }))
      expect(res.ok).toBe(true)
      expect(calls()).toHaveLength(1)
      expect(calls()[0][0]).toBe('https://api.github.com/repos/o/r/issues')
      expect(calls().some(c => String(c[0]).includes('/issues/5/comments'))).toBe(false)
    })

    it('is not refused without a PR, and answers { issueUrl, issueNumber }', async () => {
      const res = await githubSink(visitAnn, '# md\npage /admin/x', staging())
      expect(res).toEqual({ ok: true, data: { issueUrl: 'https://github.com/o/r/issues/77', issueNumber: 77 } })
      const [url, opts] = calls()[0]
      expect(url).toBe('https://api.github.com/repos/o/r/issues')
      expect(opts.method).toBe('POST')
      expect(opts.headers.Authorization).toBe('Bearer pat')
      expect(opts.body.title).toBe('Button is cut off')
      expect(opts.body.body).toContain('# md\npage /admin/x')
      expect(opts.body.labels).toEqual(['app:velo', 'needs-triage', 'check-log'])
      const parsed = parseLogLine(opts.body.body)
      expect(parsed.error).toBeNull()
      expect(parsed.data).toMatchObject({ app: 'velo', key: 'staging', session: '8vpxq0yg' })
    })

    it('cuts the title at 80 chars from the first non-empty line, else uses the page', async () => {
      await githubSink({ ...visitAnn, commentText: `\n   ${'x'.repeat(120)}  \nsecond` }, '# md', staging())
      expect(calls()[0][1].body.title).toBe('x'.repeat(80))
      await githubSink({ ...visitAnn, commentText: '  \n ' }, '# md', staging())
      expect(calls()[1][1].body.title).toBe('Feedback from /admin/x')
    })

    it('no visit → no log line', async () => {
      const { visit: _v, ...noVisit } = visitAnn
      await githubSink(noVisit as Annotation, '# md', staging())
      expect(calls()[0][1].body.body).toBe('# md')
    })

    it('an invalid session still opens the issue, without a log line', async () => {
      const res = await githubSink({ ...visitAnn, visit: { session: 'AB 12', start: Date.now() - 1000 } }, '# md', staging())
      expect(res.ok).toBe(true)
      expect(calls()[0][1].body.body).toBe('# md')
    })

    it('no appName → no log line and no app: label', async () => {
      await githubSink(visitAnn, '# md', staging({ appName: '' }))
      expect(calls()[0][1].body.body).toBe('# md')
      expect(calls()[0][1].body.labels).toEqual(['needs-triage', 'check-log'])
    })

    it('still refuses without credentials or repository', async () => {
      expect((await githubSink(visitAnn, '# md', ctx({ stagingReview: true, githubRepository: 'o/r' }))).ok).toBe(false)
      expect((await githubSink(visitAnn, '# md', ctx({ stagingReview: true, githubToken: 'pat' }))).ok).toBe(false)
      expect(g.$fetch).not.toHaveBeenCalled()
    })
  })

  // covers: T1 (#5415) — on a per-PR preview a note may go to a new issue instead of the PR.
  describe('per-PR preview: target routes a note to its PR or a new issue', () => {
    const preview = (extra: Record<string, unknown> = {}) => ctx({
      githubPr: '5', appName: 'velo', previewBuild: true, githubToken: 'pat', githubRepository: 'o/r', ...extra
    })
    const visitAnn: Annotation = { ...annotation, commentText: 'Wrong colour', visit: { session: '8vpxq0yg', start: Date.now() - 60_000 } }
    const calls = () => (g.$fetch as ReturnType<typeof vi.fn>).mock.calls
    const urls = () => calls().map(c => String(c[0]))
    beforeEach(() => {
      g.$fetch = vi.fn(async (url: string) => url.endsWith('/comments')
        ? { html_url: 'https://github.com/o/r/pull/5#issuecomment-1' }
        : { html_url: 'https://github.com/o/r/issues/88', number: 88 })
    })

    it('(a) preview build + target issue → one new issue, never a PR comment', async () => {
      const res = await githubSink({ ...visitAnn, target: 'issue' }, '# md', preview())
      expect(res).toEqual({ ok: true, data: { issueUrl: 'https://github.com/o/r/issues/88', issueNumber: 88 } })
      expect(urls()).toEqual(['https://api.github.com/repos/o/r/issues'])
      const body = calls()[0][1].body
      expect(body.body).toContain('# md')
      expect(body.body).toContain('From the preview of #5')
      expect(body.labels).toEqual(['app:velo', 'needs-triage', 'check-log'])
      const parsed = parseLogLine(body.body)
      expect(parsed.error).toBeNull()
      expect(parsed.data).toMatchObject({ app: 'velo', key: 'pr5', session: '8vpxq0yg' })
    })

    it.each([false, undefined])('(b) PR set but previewBuild=%s + target issue → PR comment, no issue', async (flag) => {
      const res = await githubSink({ ...visitAnn, target: 'issue' }, '# md', preview({ previewBuild: flag }))
      expect(res.ok).toBe(true)
      expect(res.data?.commentUrl).toContain('issuecomment')
      expect(urls()).toEqual(['https://api.github.com/repos/o/r/issues/5/comments'])
    })

    it.each(['pr', undefined] as const)('(c) target %s → PR comment, no issue', async (target) => {
      const res = await githubSink({ ...visitAnn, target }, '# md', preview())
      expect(res.data?.commentUrl).toContain('issuecomment')
      expect(urls()).toEqual(['https://api.github.com/repos/o/r/issues/5/comments'])
    })

    it.each(['pr', 'issue', undefined] as const)('(d) stagingReview opens an issue whatever target says (%s), key staging', async (target) => {
      await githubSink({ ...visitAnn, target }, '# md', preview({ stagingReview: true }))
      expect(urls()).toEqual(['https://api.github.com/repos/o/r/issues'])
      const body = calls()[0][1].body.body
      expect(body).not.toContain('From the preview')
      expect(parseLogLine(body).data).toMatchObject({ key: 'staging' })
    })

    it('a non-numeric PR still opens the issue but writes no pr<N> log line', async () => {
      await githubSink({ ...visitAnn, target: 'issue' }, '# md', preview({ githubPr: 'x5' }))
      expect(urls()).toEqual(['https://api.github.com/repos/o/r/issues'])
      expect(calls()[0][1].body.body).not.toMatch(/· pr/)
      expect(parseLogLine(calls()[0][1].body.body).data).toBeFalsy()
    })
  })

  it('never echoes the token in a failure message', async () => {
    g.$fetch = vi.fn(async () => { throw Object.assign(new Error('boom'), { statusCode: 403 }) })
    const res = await githubSink(annotation, '# md', ctx({ githubToken: 'super-secret-pat', githubRepository: 'o/r', githubPr: '5' }))
    expect(res.ok).toBe(false)
    expect(res.error).toContain('403')
    expect(res.error).not.toContain('super-secret-pat')
  })
})
