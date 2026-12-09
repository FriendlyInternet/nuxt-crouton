<script setup lang="ts">
// Tab title = "<page> | <site name>" from the app's site config (@nuxtjs/seo).
// No site name → the bare page title; never the team slug (#4421).
const site = useSiteConfig()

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
        <CroutonForm />
        <AuthRouteModal />
      </NuxtLayout>
    </div>
  </UApp>
</template>
