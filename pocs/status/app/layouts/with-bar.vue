<template>
  <!-- Every signed-in page declares this layout (#5961; tests/app-bar-rule.test.ts enforces it). The padding keeps the page's end clear of the bar. -->
  <div class="pb-[calc(4.5rem+env(safe-area-inset-bottom))]">
    <slot />
    <AppBar />
  </div>
</template>
