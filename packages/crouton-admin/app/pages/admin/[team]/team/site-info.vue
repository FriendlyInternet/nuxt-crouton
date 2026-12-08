<script setup lang="ts">
/**
 * Site Info Page
 *
 * Team favicon and site information settings (contact email, URLs, social links).
 * Only accessible by team admins/owners.
 * Draws its own CroutonPageHeader (`pageHeader: true`) with Opslaan; the
 * site-info title and bottom save row are hidden and "Favicon" is a small
 * section heading, so the page has one bar (#4961).
 *
 * @route /admin/[team]/team/site-info
 */
definePageMeta({
  middleware: ['auth', 'can'],
  can: 'site:manage',
  pageHeader: true
})

const { t } = useT()

// Same label the side menu shows for this page ("Site-info")
const siteInfoPage = TEAM_ADMIN_PAGES.find(p => p.key === 'site-info') ?? { label: 'teams.siteInfo.tab', fallback: 'Site info' }
const title = computed(() => t(siteInfoPage.label) || siteInfoPage.fallback)

const canManage = useCan('site:manage')

const siteInfo = ref<{ save: () => Promise<void>, saving: boolean, canSave: boolean } | null>(null)

const actions = computed(() => {
  if (!canManage.value) return []
  return [{
    label: t('common.save'),
    icon: 'i-lucide-check',
    color: 'primary' as const,
    loading: !!siteInfo.value?.saving,
    disabled: !siteInfo.value?.canSave,
    onClick: () => { siteInfo.value?.save() }
  }]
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

      <div
        v-else
        class="space-y-8"
      >
        <TeamFaviconSettings section-heading />
        <USeparator />
        <TeamSiteInfoSettings
          ref="siteInfo"
          hide-header
        />
      </div>
    </div>
  </div>
</template>
