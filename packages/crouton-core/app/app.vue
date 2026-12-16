<script setup lang="ts">
// Tab title = "<page> | <site name>" from the app's site config (@nuxtjs/seo).
// No site name → the bare page title; never the team slug (#4421).
const site = useSiteConfig()

// The admin form container loads only once a form is opened, so visitors never
// download it (#4429). croutonStates is emptied only after the close animation.
const { croutonStates } = useCrouton()

useHead({
  link: [{ rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }],
  titleTemplate: (title) => {
    const name = site.name
    return title && name ? `${title} | ${name}` : title || name || ''
  }
})
</script>

<template>
  <UApp>
    <NuxtRouteAnnouncer />
    <div class="bg-default" data-vaul-drawer-wrapper>
      <NuxtLayout>
        <NuxtPage />
        <LazyCroutonForm v-if="croutonStates.length > 0" />
        <AuthRouteModal />
      </NuxtLayout>
    </div>
  </UApp>
</template>
