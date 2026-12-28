<!-- _Form.vue -->
<template>
  <!-- Modals -->
  <UModal
    v-for="(state, index) in modalStates"
    :key="state.id"
    :open="state.isOpen"
    :title="getFormTitle(state)"
    :description="getFormDescription(state)"
    size="lg"
    :ui="{ body: 'p-3 sm:p-4 [--crouton-panel-pad:0.75rem] sm:[--crouton-panel-pad:1rem]' }"
    @update:open="(val: boolean) => requestClose(state, val)"
    @after:leave="() => handleAfterLeave(state.id)"
  >
    <template #actions>
      <!-- ms-auto me-8: push to the right, clear of the modal's absolute ✕ -->
      <div class="ms-auto me-8 flex items-center gap-2">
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
        <!-- CroutonFormActionButton moves Save in here -->
        <div
          data-crouton-form-actions
          class="flex items-center"
        />
      </div>
    </template>

    <template #body>
      <CroutonLoading
        v-if="state.loading !== 'notLoading'"
        class="h-full w-full"
      />

      <FormGuardScope
        v-else
        :state-id="state.id"
        :label="getFormTitle(state)"
      >
        <CroutonFormDynamicLoader
          :key="`${state.collection}-${state.action}-${state.activeItem?.id || 'new'}-${state.id}`"
          :collection="state.collection ?? undefined"
          :loading="state.loading"
          :action="state.action"
          :items="state.items"
          :active-item="state.activeItem"
        />
      </FormGuardScope>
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

  <!-- Side-panel record forms — the shared CroutonPanel (#5047). Panel owns the
       look, the expand and ✕ buttons; ✕/Esc/outside tap ask requestClose (#5712),
       after:leave removes it. -->
  <CroutonPanel
    v-for="state in slideoverStates"
    :key="state.id"
    :open="state.isOpen"
    @update:open="(val: boolean | undefined) => requestClose(state, !!val)"
    v-model:expanded="state.isExpanded"
    :title="getFormTitle(state)"
    :description="getFormDescription(state)"
    :level="levelOf(state)"
    @after:leave="() => handleAfterLeave(state.id)"
  >
    <template #actions>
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
    </template>

    <!-- CroutonFormActionButton moves Save in here (between Expand and ✕) -->
    <template #primary>
      <div
        data-crouton-form-actions
        class="flex items-center"
      />
    </template>

    <template #body>
      <div
        v-if="state.isOpen && state.collection"
        class="w-full h-full"
      >
        <CroutonLoading
          v-if="state.loading !== 'notLoading'"
          class="h-full w-full"
        />
        <FormGuardScope
          v-else
          :state-id="state.id"
          :label="getFormTitle(state)"
        >
          <CroutonFormDynamicLoader
            :key="`${state.collection}-${state.action}-${state.activeItem?.id || 'new'}-${state.id}`"
            :collection="state.collection"
            :loading="state.loading"
            :action="state.action"
            :items="state.items"
            :active-item="state.activeItem"
          />
        </FormGuardScope>
      </div>
    </template>
  </CroutonPanel>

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
import { defineComponent, onBeforeUnmount, provide } from 'vue'
import type { CroutonState } from '../composables/useCrouton'
import { recordFormGuardKey, type RecordFormGuard } from '../utils/record-form-guard'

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

// Leave guards of the open modal / side-panel forms, by state id (#5712). Each form
// registers its own through `useRecordFormGuard` (CroutonFormActionButton, or a form with
// its own Save button such as the asset edit window) via the FormGuardScope around it.
const guards = new Map<string, RecordFormGuard>()

const FormGuardScope = defineComponent({
  name: 'CroutonFormGuardScope',
  props: {
    stateId: { type: String, required: true },
    label: { type: String, default: '' }
  },
  setup(props, { slots }) {
    provide(recordFormGuardKey, {
      label: () => props.label,
      register: (guard) => {
        if (guard) guards.set(props.stateId, guard)
        else guards.delete(props.stateId)
      }
    })
    onBeforeUnmount(() => { guards.delete(props.stateId) })
    return () => slots.default?.()
  }
})

// A close made by the person (✕, Esc, outside tap) on a modal or side panel: a form with
// touched changes asks first; close()/closeAll() from code set isOpen directly and never ask.
// `closing` stops a second ✕ during the ask from running the answer (e.g. save) twice.
const closing = new Set<string>()
async function requestClose(state: CroutonState, open: boolean): Promise<void> {
  if (open || closing.has(state.id)) return
  const guard = guards.get(state.id)
  closing.add(state.id)
  try {
    if (guard && !(await guard.confirmLeave())) return
  } finally {
    closing.delete(state.id)
  }
  state.isOpen = false
}

// Simple close handler for dialogs (delete only)
const handleClose = (stateId: string, isOpen: boolean): void => {
  if (!isOpen) {
    const state = croutonStates.value.find(s => s.id === stateId)
    if (state) state.isOpen = false
  }
}

// Handle after leave animation complete - actually remove the state
const handleAfterLeave = (stateId: string): void => {
  removeState(stateId)
}

// Clean up on unmount. The container unmounts itself once the last state is gone
// (app.vue mounts it only while a form is open, #4429); closeAll's delayed
// `croutonStates = []` would then wipe a form opened within the next 300 ms.
onBeforeUnmount(() => {
  if (croutonStates.value.length > 0) closeAll()
})
</script>
