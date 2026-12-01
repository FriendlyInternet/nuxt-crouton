/**
 * Pill notice — what the user pill's slide-out shows (#4612).
 *
 * Two sources: the timed status feed (`useCroutonStatus`) and page notices a page
 * mounts with `<CroutonPillNotice>`. Pure helpers here; state lives in
 * `useCroutonPillNotice()`.
 */
import type { ButtonProps, DropdownMenuItem } from '@nuxt/ui'
import type { StatusMessage } from './status-feed'

export type PillNoticeColor = 'success' | 'info' | 'warning' | 'error' | 'primary' | 'neutral'

/** Same shape as `UAlert` actions. */
export type PillNoticeAction = ButtonProps

export interface PillNoticeData {
  id: string
  title?: string
  icon?: string
  color?: PillNoticeColor
  actions?: PillNoticeAction[]
  menuItems?: DropdownMenuItem[]
  /** The page notice has custom content (default slot), teleported into the pill */
  hasSlot?: boolean
}

/** A status-feed message as a pill notice. Only an error with `retry` gets the retry action. */
export function statusToNotice(msg: StatusMessage, retry?: { label: string, onClick: () => void }): PillNoticeData {
  return {
    id: msg.id,
    title: msg.text,
    icon: msg.icon || 'i-lucide-check',
    color: msg.type,
    actions: retryActions(msg, retry)
  }
}

/** The retry button, for an error message that can be retried and a pill that offers it. */
function retryActions(msg: StatusMessage, retry?: { label: string, onClick: () => void }): PillNoticeAction[] {
  if (msg.type !== 'error' || !msg.retry || !retry) return []
  return [{ label: retry.label, color: 'error', variant: 'link', size: 'sm', onClick: retry.onClick }]
}

/** A timed status wins; otherwise the newest page notice (the last one mounted). */
export function pickPillNotice(status: PillNoticeData | undefined, pageNotices: PillNoticeData[]): PillNoticeData | undefined {
  return status ?? pageNotices[pageNotices.length - 1]
}

/** One menu group per page notice with menu items, newest first. */
export function pillNoticeMenuGroups(pageNotices: PillNoticeData[]): DropdownMenuItem[][] {
  return [...pageNotices]
    .reverse()
    .filter(n => n.menuItems?.length)
    .map(n => n.menuItems as DropdownMenuItem[])
}
