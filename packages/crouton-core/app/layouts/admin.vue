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
    <!-- In #teleports (outside this fixed group) the pill's z-50 beats every slide-over and modal (#5077).
         Messages and page notices show in the status bar, mounted after the pill so it draws over it (#5193) -->
    <Teleport to="#teleports">
      <CroutonUserPill placement="fixed" on-top :floating-status="false" />
      <CroutonStatusBar />
    </Teleport>
    <CroutonAdminSidebar context="team" />
    <div class="flex flex-col flex-1 min-w-0 min-h-0">
      <ImpersonationBanner />
      <div class="crouton-page-frame flex flex-1 min-h-0 overflow-hidden [&>div]:min-h-0 max-lg:[&>div>[data-slot=body]]:pb-(--crouton-pill-space)"> <!-- pill space: set by CroutonUserPill (crouton-auth, pillSpaceCss); end padding on the page panel's body, the super-admin scroller, CollectionViewer's collection and the workspace sidebar (#2745, #4571) -->
        <slot />
      </div>
    </div>
  </UDashboardGroup>
</template>
