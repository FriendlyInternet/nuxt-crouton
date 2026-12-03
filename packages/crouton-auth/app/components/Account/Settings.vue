<script setup lang="ts">
/**
 * Account Settings Component
 *
 * Main container component for user account settings. Shows the sections as
 * a list: `stacked` = the list, or only the one open section; otherwise the
 * list sits beside the open section (one section is always open).
 * The title lives on the surrounding overlay/page, not here.
 *
 * @example
 * ```vue
 * <AccountSettings />
 * <AccountSettings v-model:section="section" stacked />
 * ```
 */
import type { Component } from 'vue'
import ProfileForm from './ProfileForm.vue'
import PasswordForm from './PasswordForm.vue'
import SecuritySettings from './SecuritySettings.vue'
import Sessions from './Sessions.vue'
import LinkedAccounts from './LinkedAccounts.vue'
import DeleteAccount from './DeleteAccount.vue'

const props = defineProps<{
  /** Section to open first. Absent: stacked starts on the list, otherwise on `profile` */
  defaultTab?: string
  /** Phone layout: the list OR one open section, never both */
  stacked?: boolean
}>()

/** The open section; `null` = the list (only when stacked) */
const section = defineModel<string | null>('section')

const { t } = useT()

const sections = useAccountSettingsSections()

/** What each section renders */
const SECTION_CONTENT: Record<string, Component> = {
  profile: ProfileForm,
  password: PasswordForm,
  security: SecuritySettings,
  sessions: Sessions,
  linked: LinkedAccounts,
  danger: DeleteAccount
}

// `undefined` = not chosen yet (use defaultTab); `null` = show the list.
const picked = computed(() => section.value === undefined ? props.defaultTab : section.value)
const fallback = computed(() => props.stacked ? null : 'profile')
const current = computed<string | null>(() => picked.value ?? fallback.value)

const showList = computed(() => !props.stacked || current.value === null)
const openContent = computed(() => current.value === null ? undefined : SECTION_CONTENT[current.value])

const layout = computed(() => props.stacked
  ? { root: 'space-y-4', nav: 'flex flex-col gap-1' }
  : { root: 'flex gap-6', nav: 'flex flex-col gap-1 w-48 shrink-0' })

const ITEM_UI = { base: 'justify-start', label: 'whitespace-normal text-start', trailingIcon: 'ms-auto' }

const navItems = computed(() => sections.value.map((item) => {
  const active = current.value === item.value
  return {
    value: item.value,
    attrs: {
      label: item.label,
      icon: item.icon,
      color: active && !props.stacked ? 'primary' as const : 'neutral' as const,
      trailingIcon: props.stacked ? 'i-lucide-chevron-right' : undefined,
      'aria-current': active ? 'page' as const : undefined
    }
  }
}))
</script>

<template>
  <div :class="layout.root">
    <!-- Sections list -->
    <nav
      v-if="showList"
      :aria-label="t('navigation.accountSettings')"
      :class="layout.nav"
    >
      <UButton
        v-for="item in navItems"
        :key="item.value"
        v-bind="item.attrs"
        block
        variant="ghost"
        :ui="ITEM_UI"
        @click="section = item.value"
      />
    </nav>

    <!-- Open section -->
    <div
      v-if="openContent"
      class="min-w-0 flex-1"
    >
      <component :is="openContent" />
    </div>
  </div>
</template>
