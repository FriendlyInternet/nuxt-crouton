<script setup lang="ts">
/**
 * Team Redirects Page
 *
 * Manage URL redirects for the team.
 * Only accessible by team admins/owners.
 * Draws its own CroutonPageHeader (`pageHeader: true`): the list's own
 * TableHeader is hidden, so the page has one bar (#4836).
 *
 * @route /admin/[team]/team/redirects
 */
definePageMeta({
  middleware: ['auth', 'can'],
  can: 'site:manage',
  pageHeader: true
})

const { t } = useT()

// Same label the side menu shows for this page ("Omleidingen")
const redirectsPage = TEAM_ADMIN_PAGES.find(p => p.key === 'redirects') ?? { label: 'redirects.title', fallback: 'Redirects' }
const title = computed(() => t(redirectsPage.label) || redirectsPage.fallback)

const canManage = useCan('site:manage')

// Opens the create form the same way CroutonTableHeader's "+" does
const { open } = useCrouton()
const { getConfig } = useCollections()
function handleCreate() {
  open('create', 'croutonRedirects', [], getConfig('croutonRedirects')?.container ?? 'slideover')
}

const actions = computed(() => canManage.value
  ? [{ label: t('common.create'), icon: 'i-lucide-plus', color: 'primary' as const, onClick: handleCreate }]
  : [])
</script>

<template>
  <div>
    <CroutonPageHeader
      :title="title"
      :section="t('navigation.team') || 'Team'"
      :actions="actions"
    >
      <template #controls>
        <!-- Import keeps its CSV/JSON dropdown; icon-only below sm, but screen readers always read the word -->
        <CroutonImportButton
          v-if="canManage"
          collection="croutonRedirects"
          color="neutral"
          variant="ghost"
          size="sm"
        >
          <template #default>
            <span class="sr-only sm:not-sr-only">{{ t('common.import') }}</span>
          </template>
        </CroutonImportButton>
      </template>
    </CroutonPageHeader>

    <div class="p-4 sm:p-6 max-w-5xl">
      <TeamAccessRestricted v-if="!canManage" />

      <!-- Redirects -->
      <CroutonRedirectsList
        v-else
        hide-header
      />
    </div>
  </div>
</template>
