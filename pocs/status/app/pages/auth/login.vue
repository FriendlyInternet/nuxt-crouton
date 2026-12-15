<script setup lang="ts">
/**
 * Overrides the shared /auth/login (#4715). Only Claude's signed-out connect request
 * lands here: it is forwarded to /signin with the original authorize address as the
 * return path, so the emailed link resumes the connection. Runs in setup, so on SSR
 * the server answers with the redirect.
 */
import { connectReturnPath } from '~~/shared/connect-return'

definePageMeta({ layout: false })

const route = useRoute()
const path = route.query.sig ? connectReturnPath(route.query) : null

if (!route.query.sig) {
  await navigateTo('/signin', { replace: true })
}
else if (path) {
  await navigateTo({ path: '/signin', query: { redirect: path } }, { replace: true })
}
</script>

<template>
  <main class="min-h-screen flex items-center justify-center p-6">
    <p class="max-w-sm text-center" role="alert">
      This connection link is not valid any more. Start the connection again from Claude.
    </p>
  </main>
</template>
