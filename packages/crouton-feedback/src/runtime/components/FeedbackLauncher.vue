<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useState } from 'nuxt/app'
import { useFeedbackTools } from '../composables/useFeedbackTools'
import { useDevMode } from '../composables/useDevMode'
import { isPageBlockedByPopup } from '../overlay/popupBlock'

/**
 * The unified feedback-tools launcher.
 *
 * One neutral glasses button (bottom-right) → a Nuxt UI dropdown of the
 * registered tools, each a toggle row. ACTIVE tools also surface as small
 * quick-toggle chips STACKED ABOVE the glasses (#810 follow-up): you see at a
 * glance what's on, and one tap turns it off — no digging into the menu, and no
 * tool drawing its own floating button over the launcher (eruda's entry button
 * is hidden; the chip is its control instead).
 *
 * The launcher only renders the registry (`useFeedbackTools`); it owns no tool
 * logic. Hidden when no tool is available. Built entirely on Nuxt UI 4. Mounted
 * into the host app's context by `feedback.client.ts`.
 *
 * Where crouton-auth's initials menu is on screen it carries a "Developer" row
 * (`$croutonUserPillExtras`, #4686), so the glasses button hides — every page has
 * exactly one way in. Except while a pop-up blocks the page: the initials menu
 * can't be tapped then, so the glasses come back. Chips always show.
 */
const { tools, isActive, toggle } = useFeedbackTools()

// Staging review build (#5307): nothing renders (no glasses, no chips) unless dev mode
// is on for a verified reviewer. Always true on PR previews and local dev.
const { allowed } = useDevMode()
const hasTools = computed(() => tools.value.length > 0)
const activeTools = computed(() => tools.value.filter(t => isActive(t.id)))

// Shared with the host app (mounted with its context): UserPill counts itself here.
const pillHosts = useState<number>('crouton-user-pill-extras-hosts', () => 0)
const blocked = ref(false)
let observer: MutationObserver | null = null

onMounted(() => {
  blocked.value = isPageBlockedByPopup(document)
  observer = new MutationObserver(() => { blocked.value = isPageBlockedByPopup(document) })
  observer.observe(document.body, { attributes: true, attributeFilter: ['style'], childList: true, subtree: true })
})
onUnmounted(() => {
  observer?.disconnect()
  observer = null
})

const showGlasses = computed(() => pillHosts.value === 0 || blocked.value)
</script>

<template>
  <!-- z above eruda's panel (~1e7): eruda is full-screen, so the active-Console chip must
       float OVER it to stay tappable — otherwise opening the console traps you with no close. -->
  <div
    v-if="hasTools && allowed"
    class="fixed bottom-4 right-4 flex flex-col items-end gap-2"
    style="z-index: 2147483646"
    data-crouton-ui
  >
    <!-- active-tool quick toggles: one filled chip per active tool, tap to turn off -->
    <TransitionGroup name="crouton-chip" tag="div" class="flex flex-col items-end gap-2">
      <button
        v-for="tool in activeTools"
        :key="tool.id"
        type="button"
        :title="`Turn off ${tool.label}`"
        :aria-label="`Turn off ${tool.label}`"
        class="group relative flex size-11 items-center justify-center rounded-xl bg-primary text-inverted shadow-lg ring-1 ring-primary/30 transition-transform active:scale-90"
        @click="toggle(tool)"
      >
        <UIcon :name="tool.icon" class="size-5" />
        <!-- ✕ hint on hover (pointer); the whole chip is the off switch -->
        <span class="absolute -right-1 -top-1 flex size-4 items-center justify-center rounded-full bg-default text-default opacity-0 shadow ring-1 ring-default transition-opacity group-hover:opacity-100">
          <UIcon name="i-lucide-x" class="size-3" />
        </span>
      </button>
    </TransitionGroup>

    <UPopover v-if="showGlasses" :content="{ side: 'top', align: 'end', sideOffset: 8 }">
      <UButton
        icon="i-lucide-glasses"
        color="neutral"
        variant="outline"
        size="lg"
        square
        aria-label="Feedback tools"
        class="rounded-xl bg-default shadow-lg"
      />

      <template #content>
        <!-- data-crouton-ui: this popover is teleported to <body> (outside the launcher root), so the
             Annotate select-mode guard (`isOurs`) keys off this marker to never annotate our own UI. -->
        <div class="w-64 p-1 pointer-events-auto" data-crouton-ui>
          <p class="px-2.5 py-1.5 text-[11px] font-medium tracking-wide text-muted">
            Feedback tools
          </p>

          <div
            v-for="tool in tools"
            :key="tool.id"
            class="flex items-center gap-2.5 rounded-md px-2.5 py-2 transition-colors hover:bg-elevated/50"
          >
            <UIcon :name="tool.icon" class="size-4 shrink-0 text-dimmed" />
            <span class="flex-1 truncate text-sm">{{ tool.label }}</span>
            <UBadge
              v-if="tool.badge?.() != null"
              color="neutral"
              variant="soft"
              size="sm"
            >
              {{ tool.badge() }}
            </UBadge>
            <USwitch
              :model-value="isActive(tool.id)"
              size="sm"
              :aria-label="`Toggle ${tool.label}`"
              @update:model-value="toggle(tool)"
            />
          </div>
        </div>
      </template>
    </UPopover>
  </div>
</template>

<style scoped>
/* chips spring in/out as a tool toggles on/off */
.crouton-chip-enter-active { transition: transform 0.28s cubic-bezier(0.34, 1.56, 0.64, 1), opacity 0.2s ease; }
.crouton-chip-leave-active { transition: transform 0.18s ease, opacity 0.18s ease; }
.crouton-chip-enter-from,
.crouton-chip-leave-to { opacity: 0; transform: scale(0.6) translateY(8px); }
</style>
