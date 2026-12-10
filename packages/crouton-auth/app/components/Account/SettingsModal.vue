<script setup lang="ts">
/**
 * Account Settings overlay
 *
 * The single account-settings overlay: a bottom sheet below `lg`, a centred
 * modal at `lg`+. Opened only through `useAccountSettingsModal().open(tab?)`
 * (Nuxt UI `useOverlay()`), never mounted by hand. One root element, so the
 * `open` / `update:open` / `after:leave` bindings from OverlayProvider fall
 * through to the UDrawer / UModal.
 *
 * It carries the only title. On a phone (stacked) the sheet starts on the
 * section list; with a section open the title becomes "‹ <section>".
 */
const props = withDefaults(defineProps<{
  /** Section to open first; absent = the list on a phone, Profiel on desktop */
  defaultTab?: string
  /** Changes on every open so the content restarts on `defaultTab` */
  openCount?: number
}>(), {
  openCount: 0
})

const { t } = useT()
const isDesktop = useMediaQuery('(min-width: 1024px)')
const stacked = computed(() => !isDesktop.value)

const sections = useAccountSettingsSections()

/** The open section; `null` = the list */
const section = ref<string | null>(null)
// The drawer stays mounted after closing, so every open resets the section.
watch(() => props.openCount, () => {
  section.value = props.defaultTab ?? null
}, { immediate: true })

const sectionLabel = computed(() => sections.value.find(s => s.value === section.value)?.label)
</script>

<template>
  <UModal
    v-if="isDesktop"
    :ui="{ content: 'sm:max-w-2xl' }"
  >
    <template #title>
      {{ t('navigation.accountSettings') }}
    </template>
    <template #body>
      <!-- runtime-cost-ok: openCount changes once per open so the sheet restarts on the chosen tab -->
      <AccountSettings
        :key="openCount"
        v-model:section="section"
        :default-tab="defaultTab"
        :stacked="stacked"
      />
    </template>
  </UModal>
  <UDrawer
    v-else
    direction="bottom"
    :ui="{ body: 'max-h-[80vh] overflow-y-auto' }"
  >
    <template #title>
      <span
        v-if="stacked && section"
        class="flex items-center gap-1"
      >
        <UButton
          icon="i-lucide-chevron-left"
          variant="ghost"
          color="neutral"
          size="sm"
          :aria-label="t('common.back')"
          @click="section = null"
        />
        {{ sectionLabel }}
      </span>
      <template v-else>
        {{ t('navigation.accountSettings') }}
      </template>
    </template>
    <template #body>
      <!-- runtime-cost-ok: openCount changes once per open so the sheet restarts on the chosen tab -->
      <AccountSettings
        :key="openCount"
        v-model:section="section"
        :default-tab="defaultTab"
        :stacked="stacked"
      />
    </template>
  </UDrawer>
</template>
