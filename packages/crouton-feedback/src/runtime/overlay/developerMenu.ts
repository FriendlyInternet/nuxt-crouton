import type { DropdownMenuItem } from '@nuxt/ui'
import type { FeedbackTool } from '../composables/useFeedbackTools'

/**
 * Class that marks our own UI where Nuxt UI only lets us set a class, not an
 * attribute — the Developer row + slide-out inside crouton-auth's initials menu
 * (#4686). Annotate's `isOurs` recognises it so it never annotates that menu.
 */
export const CROUTON_UI_CLASS = 'crouton-ui'

/**
 * The "Developer" row for crouton-auth's initials menu (`$croutonUserPillExtras`):
 * a slide-out with one tick row per available feedback tool. `null` when no tool
 * is available (no row at all). Pure, so it is unit-tested without Nuxt.
 *
 * With `devMode` (a staging review build, #5307): `null` for a non-reviewer; for a
 * reviewer a "Mode développeur" tick row comes first (even with zero tools) and the
 * tool rows follow only while it is on. Without `devMode`: exactly as before.
 *
 * Lives in `overlay/` because the build (`build.config.ts`) only packs the
 * `src/runtime/*` folders it lists — a file directly in `src/runtime/` would be
 * missing from `dist/`.
 */
export function buildDeveloperMenuItem(
  tools: FeedbackTool[],
  isActive: (id: string) => boolean,
  toggle: (tool: FeedbackTool) => unknown,
  devMode?: DevModeMenu
): DropdownMenuItem | null {
  const children = developerRows(tools.map(tool => toolRow(tool, isActive, toggle)), devMode)
  if (!children) return null
  return {
    label: 'Developer',
    icon: 'i-lucide-glasses',
    class: CROUTON_UI_CLASS,
    ui: { content: CROUTON_UI_CLASS },
    children
  }
}

export interface DevModeMenu { reviewer: boolean, on: boolean, set: (on: boolean) => void }

/** Keep the slide-out open so several rows can be toggled in a row. */
const keepOpen = (e: Event) => { e.preventDefault() }

/** One tick row for a tool, its badge in the label. */
function toolRow(tool: FeedbackTool, isActive: (id: string) => boolean, toggle: (tool: FeedbackTool) => unknown) {
  const badge = tool.badge?.()
  return {
    type: 'checkbox' as const,
    label: badge != null ? `${tool.label} (${badge})` : tool.label,
    icon: tool.icon,
    class: CROUTON_UI_CLASS,
    checked: isActive(tool.id),
    onUpdateChecked: () => { toggle(tool) },
    onSelect: keepOpen
  }
}

/** The "Mode développeur" tick row (#5307). */
function devModeRow(devMode: DevModeMenu) {
  return {
    type: 'checkbox' as const,
    label: 'Mode développeur',
    icon: 'i-lucide-code',
    class: CROUTON_UI_CLASS,
    checked: devMode.on,
    onUpdateChecked: (v: boolean) => { devMode.set(!!v) },
    onSelect: keepOpen
  }
}

type Row = ReturnType<typeof toolRow> | ReturnType<typeof devModeRow>

/** The slide-out's rows, or null when there is no row at all. */
function developerRows(toolRows: Row[], devMode?: DevModeMenu): Row[] | null {
  if (!devMode) return toolRows.length ? toolRows : null
  return reviewerRows(toolRows, devMode)
}

/** Staging review: nothing for a non-reviewer, else the dev-mode row + tools while it is on. */
function reviewerRows(toolRows: Row[], devMode: DevModeMenu): Row[] | null {
  if (!devMode.reviewer) return null
  return devMode.on ? [devModeRow(devMode), ...toolRows] : [devModeRow(devMode)]
}
