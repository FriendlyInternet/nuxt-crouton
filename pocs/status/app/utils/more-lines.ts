// More's lines (#6040): every screen not in the bar, one line each, and a line opens exactly the screen it
// names. Built from APPS_TABS, so a tab added later shows up here by itself. Pure, tested without a browser.
import { APPS_TABS } from './apps-tabs'

export interface MoreLine {
  label: string
  description: string
  icon: string
  to: string
}

export const MORE_LINES: MoreLine[] = [
  { label: 'Inbox', description: 'The full list of what waits on you', icon: 'i-lucide-inbox', to: '/inbox' },
  ...APPS_TABS.map(t => ({
    label: t.label,
    description: t.description,
    icon: t.icon,
    to: t.slot === 'apps' ? '/apps' : `/apps?tab=${t.slot}`
  })),
  { label: 'Claude connections', description: 'Connect Claude to this app', icon: 'i-lucide-plug', to: '/connections' }
]
