<script setup lang="ts">
// The paired till's start page (#5964): what a helper sees on the Pi's address
// when nobody is signed in. `pages/index.vue` fills `kassa-till` from
// `/api/crouton-sales/till` (only a paired till answers).
//
// - No team yet (before the first pull) or no current event: a short message,
//   and the till asks again every 5 s until both are there.
// - Otherwise: the current event's name-and-PIN form (`helperOnly` panel), and
//   once a helper is in, "Volgende helper" signs them out. The panel's
//   watch(isHelper) then clears the form and emits `session-ended`, which
//   re-reads the till (the current event may have changed meanwhile).
//   No polling while the panel shows, so a logged-in helper triggers no calls.
interface TillAnswer { teamSlug: string | null, eventSlug: string | null }

const till = useState<TillAnswer | null>('kassa-till', () => null)
const { t } = useT()
const { isHelper, logout } = useHelperAuth()

const ready = computed(() => !!(till.value?.teamSlug && till.value?.eventSlug))

function refresh() {
  return $fetch<TillAnswer>('/api/crouton-sales/till')
    .then((v) => { till.value = v })
    .catch(() => {})
}

let timer: ReturnType<typeof setInterval> | null = null

function stopPolling() {
  if (timer) clearInterval(timer)
  timer = null
}

function syncPolling() {
  if (ready.value) stopPolling()
  else if (!timer) timer = setInterval(refresh, 5000)
}

onMounted(syncPolling)
watch(ready, syncPolling)
onBeforeUnmount(stopPolling)
</script>

<template>
  <div class="min-h-dvh bg-(--ui-bg)">
    <div v-if="!till?.teamSlug" class="min-h-dvh flex items-center justify-center px-6">
      <p class="text-center text-(--ui-text-muted)">
        {{ t('sales.till.noTeam') }}
      </p>
    </div>
    <div v-else-if="!till.eventSlug" class="min-h-dvh flex items-center justify-center px-6">
      <p class="text-center text-(--ui-text-muted)">
        {{ t('sales.till.noEvent', { field: t('sales.events.fields.isCurrent', 'Current Event') }) }}
      </p>
    </div>
    <!-- Kassa (helper in): exactly one screen tall, so the panel's h-full has a
         height to fill — the product list scrolls and the cart bar stays at the
         bottom. PIN form (no helper yet): min-h-dvh, so it can scroll on a small screen. -->
    <div v-else class="flex flex-col" :class="isHelper ? 'h-dvh' : 'min-h-dvh'">
      <div v-if="isHelper" class="flex justify-end px-3 py-2 border-b border-(--ui-border)">
        <UButton color="neutral" variant="outline" icon="i-lucide-user-round-plus" @click="logout()">
          {{ t('sales.till.nextHelper') }}
        </UButton>
      </div>
      <!-- runtime-cost-ok: the key is the current event's slug; it changes only when the owner switches the current event, and the panel must restart with that event's helper form -->
      <SalesPosPanel
        :key="till.eventSlug"
        class="flex-1 min-h-0"
        :event-slug="till.eventSlug"
        :team-param="till.teamSlug"
        :editable="false"
        helper-only
        @session-ended="refresh"
      />
    </div>
  </div>
</template>
