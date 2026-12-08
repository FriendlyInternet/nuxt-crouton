<script setup lang="ts">
/**
 * Domains Page
 *
 * Custom domain management and public site settings.
 * Only accessible by team admins/owners.
 * Draws its own CroutonPageHeader (`pageHeader: true`): the component's own
 * title is hidden, so the page has one bar (#4929).
 *
 * @route /admin/[team]/team/domains
 */
definePageMeta({
  middleware: ['auth', 'can'],
  can: 'team:domains',
  pageHeader: true
})

const { t } = useT()

// Same label the side menu shows for this page ("Domeinen")
const domainsPage = TEAM_ADMIN_PAGES.find(p => p.key === 'domains') ?? { label: 'teams.domains.title', fallback: 'Domains' }
const title = computed(() => t(domainsPage.label) || domainsPage.fallback)

const canManage = useCan('team:domains')
</script>

<template>
  <div>
    <CroutonPageHeader
      :title="title"
      :section="t('navigation.team') || 'Team'"
    />

    <div class="p-4 sm:p-6 max-w-5xl">
      <TeamAccessRestricted v-if="!canManage" />

      <TeamDomainSettings
        v-else
        hide-header
      />
    </div>
  </div>
</template>
