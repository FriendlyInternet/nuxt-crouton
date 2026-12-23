<script setup lang="ts">
/**
 * e2e surface page (#5626) for e2e/feedback-errors.smoke.spec.ts. Proves the feedback
 * Console plugin leaves Vue's errorHandler to Nuxt:
 *   ?boom=render  — "Break child" mounts a child that throws in render, "Break click"
 *                   throws from a click handler. After loading, neither may replace the
 *                   page with Nuxt's error page; each is logged once.
 *   ?boom=startup — throws in setup() on the client only, so hydration fails while the
 *                   app is still starting up: Nuxt's error page must still show.
 */
import { defineComponent } from 'vue'

definePageMeta({
  layout: 'admin',
  middleware: ['auth', 'team-admin']
})

const route = useRoute()

if (import.meta.client && route.query.boom === 'startup') {
  throw new Error('e2e-boom-startup')
}

const BoomChild = defineComponent({
  name: 'BoomChild',
  render() {
    throw new Error('e2e-boom-render')
  }
})

const showChild = ref(false)

function breakClick() {
  throw new Error('e2e-boom-click')
}
</script>

<template>
  <UDashboardPanel id="error-check">
    <UDashboardNavbar title="Error check">
      <template #leading>
        <UDashboardSidebarCollapse />
      </template>
    </UDashboardNavbar>

    <div class="p-6 space-y-4">
      <h1
        data-testid="error-check-alive"
        class="text-lg font-semibold"
      >
        Error check
      </h1>

      <template v-if="route.query.boom === 'render'">
        <div class="flex gap-2">
          <UButton
            label="Break child"
            @click="showChild = true"
          />
          <UButton
            label="Break click"
            @click="breakClick"
          />
        </div>
        <BoomChild v-if="showChild" />
      </template>
    </div>
  </UDashboardPanel>
</template>
