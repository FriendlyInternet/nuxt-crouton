/**
 * Inject key for the pane block's "follow saved blocks" function (#6081).
 *
 * The editor's preview route (`pages-preview.vue`) loads the team's saved blocks and
 * provides `layout => followPaneLayout(layout, rows, blocks)`; `Blocks/Render/PaneBlock.vue`
 * applies it before `sanitizeLayoutTree`. With nothing provided (a published page, which
 * the server already followed) PaneBlock draws the layout unchanged and loads nothing.
 */
import type { InjectionKey } from 'vue'

export const PANE_LAYOUT_FOLLOW_KEY: InjectionKey<(layout: unknown) => unknown> = Symbol('croutonPaneLayoutFollow')
