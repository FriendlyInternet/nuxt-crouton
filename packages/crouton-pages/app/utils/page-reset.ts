/**
 * Reset to last save for a page stored as HTML on a co-editing site (#5697).
 *
 * The server resets the live copy from the saved TipTap doc. For stored HTML it
 * can't (it needs a browser and the editor's block list), so `discard-live`
 * answers 409 with the stored text and changes nothing. The editor converts that
 * text with its own schema and puts it back in the live copy.
 *
 * Rule: settings go back only once the text did — a failed reset changes nothing,
 * settings included (the same rule as offline, #5620).
 *
 * Pure (no Vue): `Workspace/Editor.vue` hands in the request and the live copy.
 * Contract: `test/page-reset.test.ts`.
 */
import type { Schema } from '@tiptap/pm/model'
import { isMarkupString, toEditorDoc } from '@fyit/crouton-editor/app/utils/editor-doc'

/** The stored markup as an editor doc, or null (= change nothing) when it can't be converted. */
export function resetDocFromStored(stored: unknown, schema: Schema | null): unknown | null {
  if (!schema || !isMarkupString(stored)) return null
  return convertMarkup(stored, schema)
}

/** `toEditorDoc`, with "lost something" and a throw both read as null. */
function convertMarkup(markup: string, schema: Schema): unknown | null {
  try {
    const { doc, lost } = toEditorDoc(markup, schema)
    return lost ? null : doc
  } catch {
    return null
  }
}

export interface DiscardLiveDeps {
  locale: string
  /** POST `discard-live` for `locale`. */
  post: () => Promise<unknown>
  schema: () => Schema | null
  setContentJson: (locale: string, doc: unknown, force: boolean) => void
  restoreSettings: () => void
}

interface RefusalBody { content?: unknown, data?: { content?: unknown } }
interface FetchError { status?: number, statusCode?: number, data?: RefusalBody }

const statusOf = (e: FetchError): number | undefined => e.status ?? e.statusCode

/** h3 puts the thrown `data` inside the response body (`data.data`); a flat body is read too. */
function bodyContent(body: RefusalBody): unknown {
  const inner = body.data ?? {}
  return inner.content ?? body.content
}

const stringOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null)

/** The stored text a 409 refusal carries, or null for any other error. */
function refusedContent(err: unknown): string | null {
  const e = (err ?? {}) as FetchError
  if (statusOf(e) !== 409) return null
  return stringOrNull(bodyContent(e.data ?? {}))
}

/** Reset the live copy of `locale`; settings go back only when the text did. */
export async function discardLiveContent(deps: DiscardLiveDeps): Promise<'done' | 'failed'> {
  try {
    await deps.post()
  } catch (err) {
    const content = refusedContent(err)
    if (content === null) return 'failed'
    const doc = resetDocFromStored(content, deps.schema())
    if (doc === null) return 'failed'
    deps.setContentJson(deps.locale, doc, true)
  }
  deps.restoreSettings()
  return 'done'
}
