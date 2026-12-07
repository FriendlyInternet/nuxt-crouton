/**
 * useAccountSettingsSections
 *
 * The account-settings sections the app actually has, in display order:
 * `{ value, label, icon }`. Which sections appear depends on the app's
 * enabled sign-in methods (`useAuth()` flags). Shared by `<AccountSettings>`
 * (the section list) and `<AccountSettingsModal>` (the "‹ <section>" title on
 * a phone), so the two can never drift.
 */
export interface AccountSettingsSection {
  value: string
  label: string
  icon: string
}

export function useAccountSettingsSections() {
  const { t } = useT()
  const { hasPassword, hasOAuth, hasPasskeys, has2FA } = useAuth()

  // Every section, in display order, with when it applies
  const all: Array<{ value: string, labelKey: string, icon: string, shown: () => boolean }> = [
    { value: 'profile', labelKey: 'account.profile', icon: 'i-lucide-user', shown: () => true },
    // Only when password auth is enabled
    { value: 'password', labelKey: 'auth.password', icon: 'i-lucide-lock', shown: () => hasPassword.value },
    // Passkeys and 2FA
    { value: 'security', labelKey: 'account.security', icon: 'i-lucide-shield', shown: () => hasPasskeys.value || has2FA.value },
    { value: 'sessions', labelKey: 'account.sessions.title', icon: 'i-lucide-monitor-smartphone', shown: () => true },
    // Only when OAuth is enabled
    { value: 'linked', labelKey: 'account.linkedAccounts', icon: 'i-lucide-link', shown: () => hasOAuth.value },
    { value: 'danger', labelKey: 'account.dangerZone', icon: 'i-lucide-alert-triangle', shown: () => true }
  ]

  return computed<AccountSettingsSection[]>(() => all
    .filter(s => s.shown())
    .map(s => ({ value: s.value, label: t(s.labelKey), icon: s.icon })))
}
