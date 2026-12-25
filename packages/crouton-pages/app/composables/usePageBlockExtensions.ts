/**
 * The page block editor's TipTap extensions — the one list (#5660).
 *
 * Used by `Editor/BlockEditorWithPreview.vue` (the content editor) and
 * `Editor/SchemaProbe.vue` (the hidden editor that hands out the schema stored
 * HTML is converted with), so both build the same schema.
 *
 * Call it once per component instance: reusing module-level extensions across
 * editor remounts or HMR throws TipTap's "Adding different instances of a keyed
 * plugin". `markRaw` keeps Vue from proxying TipTap internals.
 * `enableSlashCommands` is false because UEditorSuggestionMenu is used instead.
 */
import { markRaw } from 'vue'
import { PageBlocks } from '../editor/extensions/page-blocks'

export function usePageBlockExtensions() {
  // Addon blocks from the croutonBlocks registry (chart, map, etc.)
  const { blocksList: addonBlocks } = useCroutonBlocks()
  return markRaw([
    PageBlocks.configure({
      enableSlashCommands: false,
      addonBlocks: addonBlocks.value,
    }),
  ])
}
