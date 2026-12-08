<script setup lang="ts">
/**
 * Team Email Logs Page
 *
 * Shows auth email log history for the current team.
 * Draws its own CroutonPageHeader (`pageHeader: true`) with the refresh
 * action; the component's own heading + ↻ row is hidden, so the page has
 * one bar (#4929).
 *
 * @route /admin/[team]/team/email-logs
 */
definePageMeta({
  middleware: ['auth', 'can'],
  can: 'team:manage',
  pageHeader: true
})

const { t } = useT()

// Same label the side menu shows for this page ("E-mail logs")
const emailLogsPage = TEAM_ADMIN_PAGES.find(p => p.key === 'email-logs') ?? { label: 'emailLogs.title', fallback: 'Email Logs' }
const title = computed(() => t(emailLogsPage.label) || emailLogsPage.fallback)

const logs = ref<{ refresh: () => void, pending: boolean } | null>(null)

const actions = computed(() => [{
  label: t('common.refresh'),
  icon: 'i-lucide-refresh-cw',
  color: 'neutral' as const,
  loading: !!logs.value?.pending,
  onClick: () => { logs.value?.refresh() }
}])
</script>

<template>
  <div>
    <CroutonPageHeader
      :title="title"
      :section="t('navigation.team') || 'Team'"
      :actions="actions"
    />

    <div class="p-4 sm:p-6 max-w-5xl">
      <AdminEmailLogs
        ref="logs"
        hide-header
      />
    </div>
  </div>
</template>
