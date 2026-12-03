<script setup lang="ts">
/**
 * Account Page — Redirect to the after-login page and open the settings overlay.
 *
 * Account settings live in an overlay (useAccountSettingsModal) over a real
 * page. A direct link to /account (e.g. /account?tab=sessions from an email or
 * a bookmark) lands on the after-login page with the overlay open on the
 * section `?tab=` names — or, with no `?tab=`, on the default view (the
 * section list on a phone) — same pattern as /auth/login.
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
  const tab = (route.query.tab as string | undefined) || undefined
  await navigateTo(afterLogin, { replace: true })
  if (tab) accountSettings.open(tab)
  else accountSettings.open()
})
</script>

<template>
  <div />
</template>
