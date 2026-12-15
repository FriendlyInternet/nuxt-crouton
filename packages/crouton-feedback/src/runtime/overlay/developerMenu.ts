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
 * Lives in `overlay/` because the build (`build.config.ts`) only packs the
 * `src/runtime/*` folders it lists — a file directly in `src/runtime/` would be
 * missing from `dist/`.
 */
export function buildDeveloperMenuItem(
  tools: FeedbackTool[],
  isActive: (id: string) => boolean,
  toggle: (tool: FeedbackTool) => unknown
): DropdownMenuItem | null {
  if (!tools.length) return null
  return {
    label: 'Developer',
    icon: 'i-lucide-glasses',
    class: CROUTON_UI_CLASS,
    ui: { content: CROUTON_UI_CLASS },
    children: tools.map((tool) => {
      const badge = tool.badge?.()
      return {
        type: 'checkbox' as const,
        label: badge != null ? `${tool.label} (${badge})` : tool.label,
        icon: tool.icon,
        class: CROUTON_UI_CLASS,
        checked: isActive(tool.id),
        onUpdateChecked: () => { toggle(tool) },
        // keep the slide-out open so several tools can be toggled in a row
        onSelect: (e: Event) => { e.preventDefault() }
      }
    })
  }
}
