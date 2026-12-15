/**
 * Pure helpers for the E-mailsjablonen page (`pages/admin/[team]/team/email-templates.vue`, #4982).
 *
 * `cleanEmailSettings` is the clean-up the page's save sends (trim, drop empty
 * fields, drop types left empty); `emailTemplatesChanged` greys the bar's
 * Opslaan until the cleaned texts really differ from the last saved copy, so
 * typing a text and clearing it again counts as no change.
 *
 * Pure — no Nuxt imports — so vitest can load it directly.
 */

export type EmailTypeKey = 'password-reset' | 'verification' | 'magic-link' | 'team-invite' | 'welcome'
export type OverrideFields = { subject?: string, greeting?: string, body?: string, buttonText?: string, footer?: string }
export type EmailSettings = Partial<Record<EmailTypeKey, OverrideFields>>

type Entry<T> = [string, T]

/** The trimmed, non-empty fields of one e-mail type. */
function cleanOverrides(overrides: OverrideFields | undefined): Entry<string>[] {
  return Object.entries(overrides ?? {})
    .map(([field, value]): Entry<string> => [field, String(value ?? '').trim()])
    .filter(([, value]) => value !== '')
}

/** Trim every text, drop empty / whitespace-only fields, drop types left with no fields. */
export function cleanEmailSettings(settings: EmailSettings | null | undefined): EmailSettings {
  const types = Object.entries(settings ?? {})
    .map(([key, overrides]): Entry<Entry<string>[]> => [key, cleanOverrides(overrides)])
    .filter(([, fields]) => fields.length > 0)
  return Object.fromEntries(types.map(([key, fields]) => [key, Object.fromEntries(fields)])) as EmailSettings
}

function byKey(a: Entry<unknown>, b: Entry<unknown>): number {
  return a[0].localeCompare(b[0])
}

/** One string per content, the same whatever the key order. */
function canonical(settings: EmailSettings | null | undefined): string {
  const types = Object.entries(cleanEmailSettings(settings)).sort(byKey)
  return JSON.stringify(types.map(([key, fields]) => [key, Object.entries(fields).sort(byKey)]))
}

/** True when the cleaned settings differ from the cleaned snapshot (key order ignored). */
export function emailTemplatesChanged(settings: EmailSettings | null | undefined, snapshot: EmailSettings | null | undefined): boolean {
  return canonical(settings) !== canonical(snapshot)
}
