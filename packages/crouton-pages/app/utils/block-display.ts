/**
 * Display decisions shared by the block renderers (#4599).
 *
 * Kept as plain functions so they can be unit tested — the `.vue` renderers
 * can't be mounted in this package's tests (vitest.config.ts stubs them).
 * Attributes arrive as stored JSON (raw booleans), so no `'false'` strings here;
 * the editor's HTML round trip is normalised by `booleanAttr` in block-utils.ts.
 */
import type { LogoItem } from '../types/blocks'

/** The rounded border + shadow around an image is on unless switched off. */
export function hasImageFrame(attrs: { frame?: boolean } | null | undefined): boolean {
  return attrs?.frame !== false
}

/** Image + text block: the photo comes first (left / top on phones) unless `side` is right. */
export function mediaTextImageFirst(attrs: { side?: string } | null | undefined): boolean {
  return attrs?.side !== 'right'
}

export interface ProcessedLogoItem {
  value: string
  alt: string
  link: string
  isIcon: boolean
}

/** An explicit `type: 'icon'`, or no type and an `i-…` icon name. */
function isIconItem(item: LogoItem): boolean {
  if (item.type) return item.type === 'icon'
  return item.value.startsWith('i-')
}

function toLogoItem(item: LogoItem): ProcessedLogoItem {
  return {
    value: item.value,
    alt: item.alt ?? '',
    link: item.link ?? '',
    isIcon: isIconItem(item)
  }
}

/** Logo row items: drop entries without a value and work out whether each is an icon. */
export function toLogoItems(items: LogoItem[] | null | undefined): ProcessedLogoItem[] {
  return (items ?? []).filter(item => item.value).map(toLogoItem)
}

/** An admin view (editor preview iframe, workspace panels): a route path containing `/admin/`. */
export function isAdminView(path: string): boolean {
  return path.includes('/admin/')
}

/**
 * Blocks that must render in the browser only (#5517): embeds always, an addon block
 * flagged `clientOnly`, and the collection block in admin views (it keeps the members'
 * query there). On public pages the collection block is drawn on the server.
 */
export function isClientOnlyBlock(type: string, opts: { adminView: boolean, addonClientOnly?: boolean }): boolean {
  if (type === 'embedBlock') return true
  if (type === 'collectionBlock') return opts.adminView
  return opts.addonClientOnly === true
}
