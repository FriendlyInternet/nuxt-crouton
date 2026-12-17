/**
 * Where a note goes on a per-PR preview (#5433): a comment on this PR (its builder
 * acts on it) or a new ticket (the PR is left alone). Pure — no Vue or Nuxt imports.
 * The server accepts `target: 'pr' | 'issue'` only on a preview build (#5415).
 */
export type NoteTarget = 'pr' | 'issue'

/** The switch opens on "This PR" every time. */
export const DEFAULT_NOTE_TARGET: NoteTarget = 'pr'

/** The `UTabs` items, in order. */
export const NOTE_TARGET_ITEMS: { label: string, value: NoteTarget }[] = [
  { label: 'This PR', value: 'pr' },
  { label: 'New ticket', value: 'issue' }
]

/** The grey hint line under the switch. */
export function noteTargetHint(t: NoteTarget): string {
  return t === 'issue' ? 'New issue — this PR is left alone' : 'Comment on this PR — its builder acts on it'
}

/** The target to send: the choice on a preview build, nothing anywhere else. */
export function targetToSend(previewFlag: unknown, choice: NoteTarget): NoteTarget | undefined {
  return previewFlag === true ? choice : undefined
}
