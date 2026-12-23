/**
 * Live-copy rules for the page editor that must hold while the live connection is gone (#5620).
 * Pure, so they are tested without mounting the editor. Contract: `test/live-copy.test.ts`.
 */

/** What « Reset to last save » may do now. */
export type ThrowAwayAction = 'settings-only' | 'discard-live' | 'offline'

/**
 * - `settings-only`: the content is saved (or there is no live copy) — only settings go back.
 * - `offline`: unsaved content but no connection — change nothing (the server would reset the
 *   room and the reconnect would put the unwanted text back).
 * - `discard-live`: unsaved content, connected — the server resets the live room.
 */
export function throwAwayAction(input: { contentUnsaved: boolean, hasLiveCopy: boolean, connected: boolean }): ThrowAwayAction {
  if (!input.contentUnsaved || !input.hasLiveCopy) return 'settings-only'
  if (!input.connected) return 'offline'
  return 'discard-live'
}

/** « Restaurer cette version » shows only in update mode, with a connected live copy, the block editor, for an editor. */
export function canRestorePage(input: { isUpdate: boolean, hasLiveCopy: boolean, connected: boolean, showBlockEditor: boolean, canEdit: boolean }): boolean {
  return input.isUpdate && input.hasLiveCopy && input.connected && input.showBlockEditor && input.canEdit
}
