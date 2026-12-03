<script setup lang="ts">
/**
 * Team Invitations Page
 *
 * View and manage pending team invitations.
 * Uses the TeamInvitations component for the list.
 * Draws its own CroutonPageHeader (`pageHeader: true`): the component's own
 * heading row is hidden, so the page has one bar (#4836).
 *
 * @route /admin/[team]/team/invitations
 */
definePageMeta({
  middleware: ['auth', 'can'],
  can: 'team:manage',
  pageHeader: true
})

const { t } = useT()

// Same label the side menu shows for this page ("Uitnodigingen")
const invitationsPage = TEAM_ADMIN_PAGES.find(p => p.key === 'invitations') ?? { label: 'teams.invitations', fallback: 'Invitations' }
const title = computed(() => t(invitationsPage.label) || invitationsPage.fallback)

// The list reports its size and exposes refresh(), so the bar's button needs no second fetch
const list = ref<{ refresh: () => Promise<void>, isLoading: boolean } | null>(null)
const count = ref(0)

// Refresh only when there are invitations, as the component did before
const actions = computed(() => count.value > 0
  ? [{
      label: t('common.refresh'),
      icon: 'i-lucide-refresh-cw',
      color: 'neutral' as const,
      loading: !!list.value?.isLoading,
      onClick: () => { list.value?.refresh() }
    }]
  : [])
</script>

<template>
  <div>
    <CroutonPageHeader
      :title="title"
      :section="t('navigation.team') || 'Team'"
      :actions="actions"
    />

    <div class="p-4 sm:p-6 max-w-5xl">
      <!-- Pending Invitations List -->
      <TeamInvitations
        ref="list"
        :show-team-invitations="true"
        hide-header
        @update:count="n => count = n"
      />
    </div>
  </div>
</template>
