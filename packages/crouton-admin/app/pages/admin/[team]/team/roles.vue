<script setup lang="ts">
/**
 * Team Roles Page (#4106)
 *
 * The fixed base roles (read-only) and the team's own roles: a name plus
 * ticked actions. Uses the TeamRolesSettings component.
 * Draws its own CroutonPageHeader (`pageHeader: true`): the component's own
 * title row is hidden, so the page has one bar (#4836).
 *
 * @route /admin/[team]/team/roles
 */
definePageMeta({
  middleware: ['auth', 'can'],
  can: 'team:manage',
  pageHeader: true
})

const { t } = useT()

// Same label the side menu shows for this page ("Rollen")
const rolesPage = TEAM_ADMIN_PAGES.find(p => p.key === 'roles') ?? { label: 'teams.rolesScreen.tab', fallback: 'Roles' }
const title = computed(() => t(rolesPage.label) || rolesPage.fallback)

const settings = ref<{ openCreate: () => void } | null>(null)

// Always shown: the page itself is gated by team:manage, as before
const actions = computed(() => [{
  label: t('teams.rolesScreen.new') || 'New role',
  icon: 'i-lucide-plus',
  color: 'primary' as const,
  onClick: () => { settings.value?.openCreate() }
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
      <TeamRolesSettings
        ref="settings"
        hide-header
      />
    </div>
  </div>
</template>
