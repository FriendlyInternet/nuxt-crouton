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

const SURFACE: Record<PillNoticeColor, string> = {
  success: 'bg-default bg-linear-to-r from-success/10 to-success/10 border-success/30 text-success',
  info: 'bg-default bg-linear-to-r from-info/10 to-info/10 border-info/30 text-info',
  // Warning text in yellow is unreadable on the pale tint (#4612): only the border/tint is yellow
  warning: 'bg-default bg-linear-to-r from-warning/15 to-warning/15 border-warning text-highlighted',
  error: 'bg-default bg-linear-to-r from-error/10 to-error/10 border-error/30 text-error',
  primary: 'bg-default bg-linear-to-r from-primary/10 to-primary/10 border-primary/30 text-primary',
  neutral: 'bg-muted border-default text-default'
}

/** Surface classes (tint, border, text) for a notice colour — one source for the pill and the status bar (#5193). */
export function pillNoticeSurface(color?: PillNoticeColor): string {
  return SURFACE[color ?? 'neutral']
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
