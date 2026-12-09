<script setup lang="ts">
/**
 * Look and Feel Page
 *
 * Team theme and appearance settings.
 * Favicon + site information live on the sibling Site info tab (site-info.vue).
 * Only accessible by team admins/owners.
 * Draws its own CroutonPageHeader (`pageHeader: true`) with Ongedaan maken +
 * Opslaan; the theme form's title and unsaved pill notice are hidden, so the
 * page has one bar (#4982).
 *
 * @route /admin/[team]/team/look-and-feel
 */
definePageMeta({
  middleware: ['auth', 'can'],
  can: 'site:manage',
  pageHeader: true
})

const { t } = useT()

// Same label the side menu shows for this page ("Uiterlijk")
const lookAndFeelPage = TEAM_ADMIN_PAGES.find(p => p.key === 'look-and-feel') ?? { label: 'teams.lookAndFeel', fallback: 'Look and feel' }
const title = computed(() => t(lookAndFeelPage.label) || lookAndFeelPage.fallback)

const canManage = useCan('site:manage')

const theme = ref<{
  save: () => Promise<void>
  undo: () => void
  hasChanges: boolean
  saving: boolean
  canSave: boolean
} | null>(null)

// The form's exposed state, read once each so the actions stay plain
const saving = computed(() => theme.value?.saving === true)
const canUndo = computed(() => theme.value?.hasChanges === true && !saving.value)
const canSave = computed(() => theme.value?.canSave === true)

function undo() {
  theme.value?.undo()
}

function save() {
  theme.value?.save()
}

const actions = computed(() => {
  if (!canManage.value) return []
  return [
    { label: t('themeSettings.undo'), icon: 'i-lucide-undo-2', color: 'neutral' as const, disabled: !canUndo.value, onClick: undo },
    { label: t('common.save'), icon: 'i-lucide-check', color: 'primary' as const, loading: saving.value, disabled: !canSave.value, onClick: save }
  ]
})
</script>

<template>
  <div>
    <CroutonPageHeader
      :title="title"
      :actions="actions"
    />

    <div class="p-4 sm:p-6 max-w-5xl">
      <TeamAccessRestricted v-if="!canManage" />

      <TeamThemeSettings
        v-else
        ref="theme"
        hide-header
      />
    </div>
  </div>
</template>
