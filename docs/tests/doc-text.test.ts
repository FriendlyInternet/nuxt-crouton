import { describe, expect, it } from 'vitest'
import { minimarkToText } from '../server/utils/doc-text'

// #4311: get_page squashed code blocks (each Shiki token trimmed) and appended Shiki CSS.
const tokens = [
  'code', {},
  ['span', { class: 'line' }, ['span', {}, 'npx'], ['span', {}, ' crouton'], ['span', {}, ' config\n']],
  ['span', { class: 'line' }, ['span', {}, '  --force']],
]
const style = ['style', {}, 'html pre.shiki code .x{}']

describe('minimarkToText', () => {
  it('T1 — a highlighted pre keeps its source whitespace and drops the Shiki style', () => {
    const out = minimarkToText([
      ['pre', { className: 'language-bash shiki', code: 'npx crouton config\n  --force\n' }, tokens],
      style,
    ])
    expect(out).toContain('npx crouton config\n  --force')
    expect(out).not.toContain('pre.shiki')
  })

  it('T2 — a pre without props.code rebuilds the same text from its tokens', () => {
    const out = minimarkToText([['pre', { className: 'language-bash shiki' }, tokens], style])
    expect(out).toContain('npx crouton config\n  --force')
    expect(out).not.toContain('pre.shiki')
  })

  it('T3 — nested blocks (loose list items, blockquote) stay separated by one blank line', () => {
    const out = minimarkToText([
      ['h2', {}, 'T'],
      ['p', {}, 'a'],
      ['ul', {}, ['li', {}, ['p', {}, 'one']], ['li', {}, ['p', {}, 'last item']]],
      ['blockquote', {}, ['p', {}, 'q']],
      ['p', {}, 'Next paragraph'],
    ])
    expect(out).toBe('T\n\na\n\none\n\nlast item\n\nq\n\nNext paragraph')
    expect(out).not.toMatch(/\n{3,}/)
  })
})
