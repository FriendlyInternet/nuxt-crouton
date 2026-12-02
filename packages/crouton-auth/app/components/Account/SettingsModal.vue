<script setup lang="ts">
/**
 * Account Settings overlay
 *
 * The single account-settings overlay: a bottom sheet below `lg`, a centred
 * modal at `lg`+. Opened only through `useAccountSettingsModal().open(tab)`
 * (Nuxt UI `useOverlay()`), never mounted by hand. One root element, so the
 * `open` / `update:open` / `after:leave` bindings from OverlayProvider fall
 * through to the UDrawer / UModal.
 */
withDefaults(defineProps<{
  /** Section to show first */
  defaultTab?: string
  /** Changes on every open so the content restarts on `defaultTab` */
  openCount?: number
}>(), {
  defaultTab: 'profile',
  openCount: 0
})

const { t } = useT()
const isDesktop = useMediaQuery('(min-width: 1024px)')
</script>

<template>
  <UModal
    v-if="isDesktop"
    :title="t('navigation.accountSettings')"
    :ui="{ content: 'sm:max-w-2xl' }"
  >
    <template #body>
      <!-- runtime-cost-ok: openCount changes once per open so the sheet restarts on the chosen tab -->
      <AccountSettings :key="openCount" :default-tab="defaultTab" />
    </template>
  </UModal>
  <UDrawer
    v-else
    direction="bottom"
    :title="t('navigation.accountSettings')"
    :ui="{ body: 'max-h-[80vh] overflow-y-auto' }"
  >
    <template #body>
      <!-- runtime-cost-ok: openCount changes once per open so the sheet restarts on the chosen tab -->
      <AccountSettings :key="openCount" :default-tab="defaultTab" />
    </template>
  </UDrawer>
</template>
