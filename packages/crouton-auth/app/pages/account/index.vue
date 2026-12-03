<script setup lang="ts">
/**
 * Account Page — Redirect to the after-login page and open the settings overlay.
 *
 * Account settings live in an overlay (useAccountSettingsModal) over a real
 * page. A direct link to /account (e.g. /account?tab=sessions from an email or
 * a bookmark) lands on the after-login page with the overlay open on the
 * section `?tab=` names (profile when absent) — same pattern as /auth/login.
 *
 * @route /account
 */
definePageMeta({
  middleware: ['auth']
})

// Composables first, before any await: they need the Nuxt setup context.
const route = useRoute()
const { afterLogin } = useAuthRedirects()
const accountSettings = useAccountSettingsModal()

onMounted(async () => {
  const tab = (route.query.tab as string | undefined) || 'profile'
  await navigateTo(afterLogin, { replace: true })
  accountSettings.open(tab)
})
</script>

<template>
  <div />
</template>
