<script setup lang="ts">
/**
 * Team Members Page (Default Tab)
 *
 * Manage team members - view, invite, change roles, and remove members.
 * Draws its own CroutonPageHeader (`pageHeader: true`), so the Team section's
 * CroutonTabsPanel draws no bar above it (#4749).
 *
 * @route /admin/[team]/team
 */
definePageMeta({
  middleware: ['auth', 'can'],
  can: 'team:manage',
  pageHeader: true
})

const { t } = useT()

// Same label the side menu shows for this page ("Leden")
const membersPage = TEAM_ADMIN_PAGES.find(p => p.key === 'members') ?? { label: 'teams.members', fallback: 'Members' }
const title = computed(() => t(membersPage.label) || membersPage.fallback)

const layout = ref<'grid' | 'table'>('grid')
const count = ref(0)
const memberCount = computed(() => t('teams.memberCount', { count: count.value }))

// Inviting is `team:manage`, the same rule TeamMembers uses
const canInvite = useCan('team:manage')
const actions = computed(() => canInvite.value
  ? [{ label: t('teams.invite'), icon: 'i-lucide-user-plus', color: 'primary' as const, onClick: handleInvite }]
  : [])

// Invite modal state
const showInviteModal = ref(false)

function handleInvite() {
  showInviteModal.value = true
}

function handleInvited() {
  showInviteModal.value = false
}
</script>

<template>
  <div>
    <CroutonPageHeader
      :title="title"
      :meta="memberCount"
      :section="t('navigation.team') || 'Team'"
      :actions="actions"
    >
      <template #controls>
        <div class="flex items-center rounded-md border border-default">
          <UButton
            icon="i-lucide-layout-grid"
            :variant="layout === 'grid' ? 'subtle' : 'ghost'"
            :color="layout === 'grid' ? 'primary' : 'neutral'"
            size="xs"
            :aria-label="t('teams.gridLayout')"
            :aria-pressed="layout === 'grid'"
            @click="layout = 'grid'"
          />
          <UButton
            icon="i-lucide-list"
            :variant="layout === 'table' ? 'subtle' : 'ghost'"
            :color="layout === 'table' ? 'primary' : 'neutral'"
            size="xs"
            :aria-label="t('teams.tableLayout')"
            :aria-pressed="layout === 'table'"
            @click="layout = 'table'"
          />
        </div>
      </template>
    </CroutonPageHeader>

    <div class="p-4 sm:p-6 max-w-5xl">
      <!-- Members List -->
      <TeamMembers
        v-model:layout="layout"
        hide-header
        @update:count="n => count = n"
      />

      <!-- Invite Modal -->
      <UModal v-model:open="showInviteModal">
        <template #content>
          <div class="p-6">
            <TeamMemberInviteForm
              @cancel="showInviteModal = false"
              @success="handleInvited"
            />
          </div>
        </template>
      </UModal>
    </div>
  </div>
</template>
