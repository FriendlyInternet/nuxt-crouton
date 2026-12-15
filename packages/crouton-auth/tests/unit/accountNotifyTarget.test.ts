/**
 * Account settings messages show as toasts (#3239, T3)
 *
 * Rule: every save or error in account settings is visible while the settings
 * overlay is open. useNotify() otherwise routes to the user pill's status feed,
 * which sits under the bottom sheet; `target: 'toast'` wins over that routing
 * (crouton-core useNotify routeNotification). So every notify.success/error call
 * in the Account forms must pass it.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'

const dir = resolve(__dirname, '../../app/components/Account')

const PAREN_DELTA: Record<string, number> = { '(': 1, ')': -1 }

/** Text from `start` up to the `)` that closes an already-open paren (balanced scan) */
function argsFrom(src: string, start: number): string {
  let depth = 1
  let i = start
  for (; depth > 0 && i < src.length; i++) depth += PAREN_DELTA[src[i]!] ?? 0
  return src.slice(start, i - 1)
}

/** Argument text of every `notify.success(` / `notify.error(` call */
function notifyCalls(src: string): string[] {
  return [...src.matchAll(/notify\.(?:success|error)\(/g)].map(m => argsFrom(src, m.index! + m[0].length))
}

describe('Account forms notify as toasts (T3)', () => {
  const files = readdirSync(dir).filter(f => f.endsWith('.vue'))
  const all = files.flatMap(f => notifyCalls(readFileSync(resolve(dir, f), 'utf8')).map(args => ({ file: f, args })))

  it('finds the account notify calls (an empty scan cannot pass)', () => {
    expect(all.length).toBeGreaterThanOrEqual(20)
  })

  it('every notify.success / notify.error call passes target: \'toast\'', () => {
    const missing = all.filter(c => !/target:\s*'toast'/.test(c.args))
    expect(missing).toEqual([])
  })
})
