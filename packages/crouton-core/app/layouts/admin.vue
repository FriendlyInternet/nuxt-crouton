<script setup lang="ts">
/**
 * Team Admin Layout
 *
 * Layout for team admin pages (/admin/[team]/*).
 * Provides sidebar + slot - pages provide their own UDashboardPanel.
 *
 * This allows each section (bookings, team settings, etc.) to:
 * - Have its own title in UDashboardNavbar
 * - Add horizontal tabs via UNavigationMenu
 * - Control their own panel structure
 */
</script>

<template>
  <!-- crouton-doc-scroll / crouton-page-frame: below lg the page itself scrolls (admin-doc-scroll.css, #4594);
       bg-default: the fixed frame carries the screen colour so iOS Safari 26 tints its bottom-bar area from it, not from sampled pixels (#5086) -->
  <UDashboardGroup class="crouton-doc-scroll bg-default">
    <CroutonUserPill placement="fixed" />
    <CroutonAdminSidebar context="team" />
    <div class="flex flex-col flex-1 min-w-0 min-h-0">
      <ImpersonationBanner />
      <div class="crouton-page-frame flex flex-1 min-h-0 overflow-hidden [&>div]:min-h-0 max-lg:[--crouton-pill-space:calc(3.5rem_+_max(0px,calc(env(safe-area-inset-bottom)_-_1.25rem)))] max-sm:[--crouton-pill-space:calc(2.75rem_+_max(0px,calc(env(safe-area-inset-bottom)_-_1.25rem)))] max-lg:[&>div>[data-slot=body]]:pb-(--crouton-pill-space)"> <!-- pill space: variable set here (below lg; below sm without the pill's 12px floor, in step with UserPill); end padding on the page panel's body, the super-admin scroller, CollectionViewer's collection and the workspace sidebar (#2745, #4571) -->
        <slot />
      </div>
    </div>
  </UDashboardGroup>
</template>
