<script setup lang="ts">
/**
 * Team Settings Page
 *
 * Team configuration settings including name, slug and logo.
 * Only accessible by team admins/owners.
 * Draws its own CroutonPageHeader (`pageHeader: true`) with Resetten and
 * Opslaan; the component's own title and buttons are hidden, so the page has
 * one bar (#4961).
 *
 * @route /admin/[team]/team/settings
 */
definePageMeta({
  middleware: ['auth', 'can'],
  can: 'team:manage',
  pageHeader: true
})

const { t } = useT()
const { currentTeam, isOwner, deleteTeam } = useTeam()
const canManage = useCan('team:manage')
const notify = useNotify()

// Same label the side menu shows for this page ("Teaminstellingen")
const settingsPage = TEAM_ADMIN_PAGES.find(p => p.key === 'settings') ?? { label: 'teams.teamSettings', fallback: 'Settings' }
const title = computed(() => t(settingsPage.label) || settingsPage.fallback)

const settings = ref<{
  save: () => Promise<void>
  reset: () => void
  hasChanges: boolean
  saving: boolean
  canSave: boolean
} | null>(null)

const saving = computed(() => settings.value?.saving === true)
const resetDisabled = computed(() => settings.value?.hasChanges !== true || saving.value)
const saveDisabled = computed(() => settings.value?.canSave !== true)

const barActions = computed(() => [
  {
    label: t('common.reset'),
    icon: 'i-lucide-rotate-ccw',
    color: 'neutral' as const,
    disabled: resetDisabled.value,
    onClick: () => { settings.value?.reset() }
  },
  {
    label: t('common.save'),
    icon: 'i-lucide-check',
    color: 'primary' as const,
    loading: saving.value,
    disabled: saveDisabled.value,
    onClick: () => { settings.value?.save() }
  }
])

const actions = computed(() => canManage.value ? barActions.value : [])

// Leaving with unsaved settings asks first (#5244); an invalid form keeps
// hasChanges true after save, so the guard stays
useLeaveGuard({
  hasChanges: () => settings.value?.hasChanges === true,
  save: async () => { await settings.value?.save() },
  label: title
})

// Show delete confirmation modal
const showDeleteModal = ref(false)

// Handle team deletion
async function handleDelete() {
  try {
    await deleteTeam()
    notify.success(t('teams.teamDeleted'), { description: t('teams.teamDeletedDescription') })
    // Redirect to home (will need to select new team)
    await navigateTo('/')
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : t('errors.generic')
    notify.error(t('common.error'), { description: message })
  }
}
</script>

<template>
  <div>
    <CroutonPageHeader
      :title="title"
      :actions="actions"
    />

    <div class="p-4 sm:p-6 max-w-5xl">
      <TeamAccessRestricted v-if="!canManage" />

      <!-- Team General Settings -->
      <template v-else>
        <TeamSettings
          ref="settings"
          hide-header
          @delete="showDeleteModal = true"
        />

        <!-- Delete Confirmation Modal -->
        <TeamDeleteConfirm
          v-if="currentTeam && isOwner"
          v-model:open="showDeleteModal"
          :team-name="currentTeam.name"
          @confirm="handleDelete"
        />
      </template>
    </div>
  </div>
</template>
