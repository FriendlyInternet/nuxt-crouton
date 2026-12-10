/**
 * Throw away unsaved live edits (#4743): put one locale's live collab fragment
 * back to the saved page content.
 *
 * Deliberately NOT `seedYFragment`: the seed builds its structs with a client id
 * derived from the content, so a room first seeded with this same saved content
 * already knows those structs (as deleted) and re-applying them leaves the page
 * EMPTY. Inserting with `tiptapToYFragment` into the room's own doc creates new
 * structs and brings the saved text back.
 *
 * `tiptapToYFragment` (crouton-collab's shared/tiptap-yjs) is a server
 * auto-import that ./module.ts adds only when crouton-collab is a layer — no
 * import by name, so crouton-pages does not depend on crouton-collab.
 */
import type * as Y from 'yjs'

/**
 * A mutation for `updateCollabRoomDoc`: empty `fragmentName`, then fill it with
 * `saved` (a TipTap doc; null or anything else leaves the fragment empty, which
 * `tiptapToYFragment` decides). Touches only that one fragment.
 */
export function resetLiveFragment(fragmentName: string, saved: unknown): (doc: Y.Doc) => void {
  return (doc) => {
    const fragment = doc.getXmlFragment(fragmentName)
    if (fragment.length > 0) fragment.delete(0, fragment.length)
    tiptapToYFragment(saved, fragment)
  }
}
