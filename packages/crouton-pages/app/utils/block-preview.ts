/**
 * One registered layout block by itself (#5686): the unsaved page the
 * `/admin/[team]/block-preview/[blockId]` route hands to `CroutonPagesRenderer`.
 *
 * The page holds a single layout box (`paneBlock`) whose tree is one leaf showing the
 * block, at the default box height — drawn by the same code a published page uses.
 * Only own keys of the block registry count, so an unknown id (or an inherited key such
 * as `constructor`) gives `null` and the route answers « not found ».
 */
import { contentPreviewPage } from './preview-frame'
import { PANE_HEIGHT_DEFAULT } from './pane-block-height'

export function buildBlockPreviewPage(blockId: string, registry: Record<string, unknown>): Record<string, unknown> | null {
  if (typeof blockId !== 'string' || !Object.hasOwn(registry, blockId)) return null
  return contentPreviewPage({
    type: 'doc',
    content: [{
      type: 'paneBlock',
      attrs: {
        layout: { renderer: 'panes', root: { type: 'leaf', blockId } },
        height: PANE_HEIGHT_DEFAULT
      }
    }]
  })
}
