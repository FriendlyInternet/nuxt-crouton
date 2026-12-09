<!-- _Form.vue -->
<template>
  <!-- Modals -->
  <UModal
    v-for="(state, index) in modalStates"
    :key="state.id"
    v-model:open="state.isOpen"
    :title="getFormTitle(state)"
    :description="getFormDescription(state)"
    size="lg"
    @update:open="(val: boolean) => handleClose(state.id, val)"
    @after:leave="() => handleAfterLeave(state.id)"
  >
    <template #actions>
      <UButton
        v-if="canShowHistory(state)"
        icon="i-lucide-history"
        variant="ghost"
        color="neutral"
        size="xs"
        :aria-label="t('form.history')"
        :title="t('form.history')"
        @click.stop="openHistory(state)"
      />
    </template>

    <template #body>
      <CroutonLoading
        v-if="state.loading !== 'notLoading'"
        class="h-full w-full"
      />

      <CroutonFormDynamicLoader
        v-else
        :key="`${state.collection}-${state.action}-${state.activeItem?.id || 'new'}-${state.id}`"
        :collection="state.collection ?? undefined"
        :loading="state.loading"
        :action="state.action"
        :items="state.items"
        :active-item="state.activeItem"
      />
    </template>
  </UModal>

  <!-- Dialogs -->
  <UModal
    v-for="(state, index) in dialogStates"
    :key="state.id"
    v-model:open="state.isOpen"
    :title="getFormTitle(state)"
    :description="getFormTitle(state)"
    @update:open="(val: boolean) => handleClose(state.id, val)"
    @after:leave="() => handleAfterLeave(state.id)"
  >
    <template #content="{ close }">
      <div class="p-6">
        <div class="flex items-center justify-between mb-4">
          <h2>
            {{ getFormTitle(state) }}
          </h2>
          <UButton
            icon="i-lucide-x"
            variant="ghost"
            size="xs"
            @click.stop="close()"
          />
        </div>

        <div class="w-full">
          <CroutonLoading
            v-if="state.loading !== 'notLoading'"
            class="h-full w-full"
          />
          <CroutonFormDynamicLoader
            v-else
            :key="`${state.collection}-${state.action}-${state.activeItem?.id || 'new'}-${state.id}`"
            :collection="state.collection ?? undefined"
            :loading="state.loading"
            :action="state.action"
            :items="state.items"
            :active-item="state.activeItem"
          />
        </div>
      </div>
    </template>
  </UModal>

  <!-- Expandable Slideovers -->
  <USlideover
    v-for="state in slideoverStates"
    :key="state.id"
    v-model:open="state.isOpen"
    :title="getFormTitle(state)"
    :description="getFormDescription(state)"
    side="right"
    :close="false"
    :ui="getSlideoverUi(state, levelOf(state))"
    :style="getSlideoverStyle(state, levelOf(state))"
    :class="[
      `crouton-slideover-level-${levelOf(state)}`,
      state.isExpanded ? 'crouton-slideover-expanded' : ''
    ]"
    @update:open="(val: boolean) => handleSlideoverClose(state.id, val)"
    @after:leave="() => handleAfterLeave(state.id)"
  >
    <!-- Enhanced actions with presence avatars, expand button, and close -->
    <template #actions>
      <div class="flex items-center gap-2 ml-auto">
        <!-- Collab presence avatars (shows who else is editing) -->
        <!-- Stub in crouton-core, real component in crouton-collab -->
        <CollabEditingBadge
          v-if="state.action === 'update' && state.activeItem?.id"
          :room-id="`${state.collection}-${state.activeItem.id}`"
          :room-type="state.collection || 'generic'"
          :poll-interval="5000"
          size="sm"
          variant="avatars"
        />

        <!-- History of this item (#5037) — shown on all screen sizes -->
        <UButton
          v-if="canShowHistory(state)"
          icon="i-lucide-history"
          variant="ghost"
          color="neutral"
          size="xs"
          :aria-label="t('form.history')"
          :title="t('form.history')"
          @click.stop="openHistory(state)"
        />

        <!-- Expand/Collapse button -->
        <UButton
          :icon="state.isExpanded ? 'i-lucide-minimize-2' : 'i-lucide-maximize-2'"
          variant="ghost"
          color="neutral"
          size="xs"
          class="hidden md:inline-flex"
          :title="state.isExpanded ? t('form.collapse') : t('form.expand')"
          @click.stop="toggleExpand(state.id)"
        />

        <!-- Close button (inline with other actions) -->
        <UButton
          icon="i-lucide-x"
          variant="ghost"
          color="neutral"
          size="xs"
          :title="t('form.close')"
          @click.stop="handleSlideoverClose(state.id, false)"
        />
      </div>
    </template>

    <!-- Body content -->
    <template #body>
      <div
        v-if="state.isOpen && state.collection"
        class="w-full h-full "
      >
        <CroutonLoading
          v-if="state.loading !== 'notLoading'"
          class="h-full w-full"
        />
        <CroutonFormDynamicLoader
          v-else
          :key="`${state.collection}-${state.action}-${state.activeItem?.id || 'new'}-${state.id}`"
          :collection="state.collection"
          :loading="state.loading"
          :action="state.action"
          :items="state.items"
          :active-item="state.activeItem"
        />
      </div>
    </template>
  </USlideover>

  <!-- Item history panel (#5037). Mounted on tap and unmounted after it closes,
       so it teleports after every open form and opens on top of them (open order,
       no z-index). Never keep it mounted while closed. -->
  <CroutonPanel
    v-if="historyFor"
    v-model:open="historyOpen"
    :title="t('form.history')"
    :level="historyFor.level"
    @after:leave="historyFor = null"
  >
    <template #body>
      <CroutonActivityItemHistory
        :collection-name="historyFor.collection"
        :item-id="historyFor.itemId"
      />
    </template>
  </CroutonPanel>
</template>

<script setup lang="ts">
import type { CroutonState } from '../composables/useCrouton'

// Use the composables - destructure only needed properties
const { croutonStates, close, closeAll, removeState } = useCrouton()
const { formName, formTitle } = useCollectionFormLabel()
const { t } = useT()
const { hasApp } = useCroutonApps()
const { getConfig } = useCollections()

// History button rule (#5037): Activité installed, editing a saved item, not opted out
const canShowHistory = (s: CroutonState): boolean => showItemHistory({
  hasEvents: hasApp('events'),
  action: s.action,
  itemId: s.activeItem?.id != null ? String(s.activeItem.id) : undefined,
  config: s.collection ? getConfig(s.collection) : undefined
})

const historyFor = ref<{ collection: string, itemId: string, level: number } | null>(null)
const historyOpen = ref(false)

const openHistory = (state: CroutonState): void => {
  historyFor.value = {
    collection: state.collection!,
    itemId: String(state.activeItem!.id),
    level: state.containerType === 'modal' ? slideoverStates.value.length : levelOf(state) + 1
  }
  historyOpen.value = true
}

// Filter states by container type
const modalStates = computed(() =>
  croutonStates.value.filter(state => state.containerType === 'modal')
)

const dialogStates = computed(() =>
  croutonStates.value.filter(state => state.containerType === 'dialog')
)

const slideoverStates = computed(() =>
  croutonStates.value.filter(state => state.containerType === 'slideover' || !state.containerType)
)

// A slideover's level = the slideover and 'block' entries before it in the stack,
// so a form opened over a block panel sits one level above it (#4988)
const levelOf = (state: CroutonState): number => {
  const i = croutonStates.value.indexOf(state)
  return croutonStates.value
    .slice(0, i)
    .filter(s => s.containerType === 'slideover' || s.containerType === 'block' || !s.containerType)
    .length
}

// Get formatted collection name
const getCollectionName = (collection: string | null): string => {
  return collection ? formName(collection) : ''
}

// Translated title, e.g. "Create Booking" / "Modifier emplacement" (#4768)
const getFormTitle = (state: CroutonState): string => {
  return state.action ? formTitle(state.action, state.collection ?? '') : getCollectionName(state.collection)
}

// Translated (screen-reader) description of the open form
const getFormDescription = (state: CroutonState): string =>
  t(`form.descriptions.${state.action || 'manage'}`, { collection: getCollectionName(state.collection) })

// Helper for getting previous slideover safely
const getPreviousSlideover = (index: number) => {
  const prev = slideoverStates.value[index - 1]
  if (index > 0 && prev) {
    return {
      action: prev.action,
      collection: getCollectionName(prev.collection)
    }
  }
  return null
}

// Simple close handler for modals/dialogs
const handleClose = (stateId: string, isOpen: boolean): void => {
  if (!isOpen) {
    const state = croutonStates.value.find(s => s.id === stateId)
    if (state) state.isOpen = false
  }
}

// Handle slideover close event - just update the open state
const handleSlideoverClose = (stateId: string, isOpen: boolean): void => {
  if (!isOpen) {
    // Find the state and set isOpen to false to trigger animation
    const state = slideoverStates.value.find(s => s.id === stateId)
    if (state) {
      state.isOpen = false
    }
  }
}

// Handle after leave animation complete - actually remove the state
const handleAfterLeave = (stateId: string): void => {
  removeState(stateId)
}

// Toggle expand/collapse state for a slideover
const toggleExpand = (stateId: string): void => {
  const state = slideoverStates.value.find(s => s.id === stateId)
  if (state) {
    state.isExpanded = !state.isExpanded
  }
}

// Get dynamic UI configuration based on expand state
const getSlideoverUi = (state: CroutonState, index: number) => {
  const baseTransition = 'transition-[width,max-width,left,right] duration-[400ms] ease-in-out'

  if (state.isExpanded) {
    // Fullscreen mode - override to full width
    return {
      content: `fixed inset-0 w-screen max-w-none ${baseTransition}`,
      overlay: 'fixed inset-0 bg-gray-900/80 backdrop-blur-sm transition-opacity duration-300',
      body: `flex-1 overflow-y-auto p-6 ${baseTransition}`,
      header: 'flex items-center gap-1.5 px-4 py-2 sm:p-4 sm:px-6 sm:min-h-16 border-b border-gray-200 dark:border-gray-700',
      // Phones: the description repeats the title — keep it for screen readers only
      description: 'sr-only sm:not-sr-only'
    }
  }

  // Sidebar mode - right-side panel with custom width
  return {
    content: `fixed right-0 inset-y-0 w-full max-w-2xl ${baseTransition}`,
    body: `flex-1 overflow-y-auto p-4 ${baseTransition}`,
    header: 'flex items-center gap-1.5 px-4 py-2 sm:p-4 sm:px-6 sm:min-h-16 border-b border-gray-200 dark:border-gray-700',
      // Phones: the description repeats the title — keep it for screen readers only
      description: 'sr-only sm:not-sr-only'
  }
}

// Get dynamic style based on expand state with smooth transitions
const getSlideoverStyle = (state: CroutonState, index: number) => {
  const baseZIndex = 40 + (index * 10)

  // For expanded state, only adjust positioning, let CSS handle width
  if (state.isExpanded) {
    return {
      zIndex: baseZIndex + 100
      // Remove transition from inline styles - handle in CSS
    }
  }
  // Cascading offsets for stacked view
  return {
    zIndex: baseZIndex,
    top: `${index * 40}px`,
    height: `calc(100vh - ${index * 40}px)`
    // Remove transition from inline styles
  }
}

// Clean up on unmount
onBeforeUnmount(() => {
  closeAll()
})
</script>

<style scoped>
/* Smooth animations for all slideover levels */
:deep(.crouton-slideover-level-0 [data-headlessui-state="open"]),
:deep(.crouton-slideover-level-1 [data-headlessui-state="open"]),
:deep(.crouton-slideover-level-2 [data-headlessui-state="open"]),
:deep(.crouton-slideover-level-3 [data-headlessui-state="open"]),
:deep(.crouton-slideover-level-4 [data-headlessui-state="open"]) {
  transition: width 400ms ease-in-out,
  max-width 400ms ease-in-out,
  left 400ms ease-in-out,
  right 400ms ease-in-out !important;
}

/* When expanded, override to fullscreen */
:deep(.crouton-slideover-expanded [data-headlessui-state="open"]) {
  left: 0 !important;
  right: 0 !important;
  width: 100vw !important;
  max-width: none !important;
}

/* Expanded body gets more padding */
:deep(.crouton-slideover-expanded .p-4) {
  padding: 1.5rem !important;
}
</style>
