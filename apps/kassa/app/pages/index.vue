<script setup lang="ts">
// Root dispatcher: send users straight to the sales events page for their team.
// Signed out on a paired till (`/api/crouton-sales/till` answers): render
// `<TillStart>` instead (#5964); anywhere else: the account login, as before.
//
// The redirect lives in ROUTE MIDDLEWARE, not a watchEffect (#1703). A
// watchEffect re-runs on every reactive change and re-issues navigateTo, which
// cancels its own in-flight navigation — and since the team middleware calls
// setActive (which used to re-emit better-auth's $sessionSignal), each redirect
// attempt retriggered the effect that started it. The router never settled and
// the page sat on its spinner until a manual reload.
//
// Route middleware runs once per navigation, on the server as well as the
// client, can await its data, and returns a single navigateTo. It cannot
// restart itself.
definePageMeta({
  layout: false,
  middleware: [
    async () => {
      // Captured BEFORE the await below (#1839).
      //
      // Nuxt's context is only bound for the SYNCHRONOUS part of a middleware;
      // normally its build-time unctx transform patches every `await` to re-bind
      // afterwards. That transform does not reach this callback: it descends into
      // `definePageMeta.middleware` only when the value is directly a function,
      // and skips it when the value is an ARRAY (unctx `transformFunctionBody`
      // early-returns on anything that isn't a Function/Arrow expression).
      //
      // So here the context really is gone after `await`, and a bare navigateTo()
      // threw "[nuxt] instance unavailable" — a 500 on every signed-in load of
      // '/'. runWithContext re-binds it explicitly, which also means this keeps
      // working regardless of the array form or the transform's coverage.
      const nuxtApp = useNuxtApp()
      const till = useState<{ teamSlug: string | null, eventSlug: string | null } | null>('kassa-till', () => null)

      const { loggedIn } = useAuth()
      if (!loggedIn.value) {
        // Only a paired till answers; any error (404 on the online kassa) keeps
        // today's redirect, so the online kassa never shows the till screen.
        const answer = await $fetch<{ teamSlug: string | null, eventSlug: string | null }>('/api/crouton-sales/till').catch(() => null)
        if (!answer) return nuxtApp.runWithContext(() => navigateTo('/auth/login'))
        till.value = answer
        return // render the till screen
      }

      const slug = await resolveTeamSlug(useTeam())
      // No slug: fall through and render the team-less message. Never spin.
      if (!slug) return

      return nuxtApp.runWithContext(() =>
        navigateTo(`/admin/${slug}/sales/events`, { replace: true })
      )
    }
  ]
})

/**
 * The team this account should land in.
 *
 * On a cold load `team-context.global.ts` (a global middleware, so it always
 * runs first) has already populated the team list during SSR, so the refresh
 * below rarely fires. It matters after a client-side login, where nothing has
 * fetched yet.
 */
async function resolveTeamSlug(team: ReturnType<typeof useTeam>): Promise<string | null> {
  const pick = () => {
    const active = team.currentTeam.value ?? team.teams.value[0]
    return active?.slug ?? null
  }

  const known = pick()
  if (known || import.meta.server) return known

  await team.refreshTeams().catch(() => {})
  return pick()
}

const till = useState<{ teamSlug: string | null, eventSlug: string | null } | null>('kassa-till', () => null)

const { logout } = useAuth()

async function signOut() {
  await logout()
  navigateTo('/auth/login')
}
</script>

<template>
  <!--
    Signed out on a paired till: the till screen (#5964). Otherwise, reaching
    this template means the middleware ran and found no team — the
    account genuinely belongs to none. That is a terminal, actionable state, not
    a loading state, so there is deliberately no spinner here: if this page
    renders at all, waiting cannot help.
  -->
  <TillStart v-if="till" />
  <div v-else class="min-h-screen flex items-center justify-center bg-(--ui-bg)">
    <div class="text-center space-y-3 px-6">
      <UIcon name="i-lucide-users" class="size-8 text-(--ui-text-dimmed)" aria-hidden="true" />
      <p class="text-(--ui-text-muted)">
        Geen team gevonden voor dit account. Vraag een uitnodiging aan je teambeheerder.
      </p>
      <UButton variant="outline" color="neutral" size="sm" @click="signOut">
        Uitloggen
      </UButton>
    </div>
  </div>
</template>
