/**
 * The app's default interface texts (the merged locale files every layer
 * contributes) for ONE language, read on the server (#5085).
 *
 * Source: `@nuxtjs/i18n`'s `event.context.nuxtI18n.loadMessages(locale)`, set on
 * every Nitro request by its server plugin. That context is marked `@internal`
 * in `@nuxtjs/i18n` 10.6 (`dist/runtime/server/context.d.ts`), so:
 * - a missing context or a changed return shape throws a clear error naming
 *   `@nuxtjs/i18n` (never a silent empty result), and
 * - a 10.6.x version guard in `server/__tests__/defaultTexts.test.ts`
 *   (`checkI18nVersion`) fails CI on any upgrade until someone re-checks it.
 *
 * In 10.6 `loadMessages(locale)` returns `{ [locale]: messages }` plus one entry
 * per fallback language; only `result[locale]` is this language.
 */
import type { H3Event } from 'h3'

type LoadMessages = (locale: string) => Promise<unknown> | unknown

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Nested messages → flat `{ 'a.b': text }` (string leaves only); flat input comes back unchanged. */
export function flattenTexts(messages: Record<string, unknown>, prefix = ''): Record<string, string> {
  return Object.assign({}, ...Object.entries(messages).map(([key, value]) => flattenEntry(joinPath(prefix, key), value)))
}

const joinPath = (prefix: string, key: string): string => (prefix ? `${prefix}.${key}` : key)

/** One message entry → its flat texts (a string leaf, a nested object, or nothing). */
function flattenEntry(path: string, value: unknown): Record<string, string> {
  if (typeof value === 'string') return { [path]: value }
  return isPlainObject(value) ? flattenTexts(value, path) : {}
}

/**
 * `event.context.nuxtI18n.loadMessages` bound to its object (it reads `this.localeConfigs`
 * etc., #6155), or a clear error naming `@nuxtjs/i18n`.
 */
function loaderOf(event: H3Event): LoadMessages {
  const i18n = (event.context as { nuxtI18n?: { loadMessages?: LoadMessages } }).nuxtI18n
  if (typeof i18n?.loadMessages !== 'function') {
    throw new Error('@nuxtjs/i18n server context (event.context.nuxtI18n.loadMessages) is missing; the default texts cannot be read')
  }
  return i18n.loadMessages.bind(i18n)
}

/** `result[locale]` when it is a plain object, else undefined. */
const ownMessages = (result: unknown, locale: string): unknown => (isPlainObject(result) ? result[locale] : undefined)

/** Flat `{ keyPath: text }` of the merged locale files for that one language. */
export async function loadDefaultTexts(event: H3Event, locale: string): Promise<Record<string, string>> {
  const own = ownMessages(await loaderOf(event)(locale), locale)
  if (!isPlainObject(own)) {
    throw new Error(`@nuxtjs/i18n loadMessages('${locale}') returned no '${locale}' object: its return shape changed; re-check dist/runtime/server/context.js`)
  }
  return flattenTexts(own)
}

/** null on a 10.6.x `@nuxtjs/i18n`, else the re-check message (the upgrade guard). */
export function checkI18nVersion(version: string): string | null {
  return /^10\.6\./.test(version)
    ? null
    : `@nuxtjs/i18n is ${version}, not 10.6.x: re-check \`loadMessages\`' return shape and its \`@internal\` marking in \`dist/runtime/server/context.js\` / \`utils/messages.js\`, then update this guard`
}
