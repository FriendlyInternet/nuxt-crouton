<!-- CroutonFormActionButton — the form's submit button. Inside a record-form side panel or
     modal (a dialog with a `[data-crouton-form-actions]` target) an update/create button
     moves itself into the header as a small 💾 button that submits its form through `form=`.
     Everywhere else — and always for delete — it renders in place, as before.
     On an update form inside a UForm it looks grey (still clickable) while the values equal
     the baseline, green once something changed (#5132). -->
<template>
  <template v-if="!teleportTo">
    <UButton
      v-bind="$attrs"
      :loading="busy"
      :disabled="busy"
      size="lg"
      block
      :color="inPlaceColor"
      :variant="variant"
      :class="{ 'opacity-50 cursor-not-allowed': showWarning }"
      type="submit"
    >
      <div class="flex items-center gap-2">
        <UIcon
          v-if="showWarning"
          name="i-lucide-triangle-alert"
          class="size-5"
        />
        <span>{{ formTitle(action, collection) }}</span>
      </div>
    </UButton>
    <!-- Hook used once on mount to find the surrounding form and header target -->
    <span
      ref="anchor"
      hidden
    />
  </template>
  <Teleport
    v-else
    :to="teleportTo"
  >
    <UButton
      type="submit"
      :form="formId"
      size="xs"
      :icon="headerIcon"
      :color="headerColor"
      :variant="variant"
      :aria-label="headerLabel"
      :loading="busy"
      :disabled="busy"
    >
      <span class="hidden sm:inline">{{ headerLabel }}</span>
    </UButton>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { formStateInjectionKey } from '#ui/composables/useFormField'
import { formChanged, snapshot } from '../utils/form-changed'
import type { CroutonMutationEvent } from '../../crouton-hooks'

defineOptions({ inheritAttrs: false })

const props = defineProps<{
  action: string
  collection: string
  items?: any[]
  loading?: string
  hasValidationErrors?: boolean
}>()

const { formTitle } = useCollectionFormLabel()
const { t } = useT()

const anchor = ref<HTMLElement | null>(null)
const teleportTo = ref<HTMLElement | null>(null)
const formId = ref<string | undefined>(undefined)

const headerLabel = computed(() => props.action === 'create' ? t('common.create') : t('common.save'))

// Save is grey while an update form's values equal the baseline (#5132). The baseline is
// taken on mount, on the first pointerdown/keydown in the form (after it filled its values
// on opening, before the person edits) and after a matching successful update.
const formState = inject(formStateInjectionKey, undefined)
const baseline = shallowRef<unknown>()
const tracking = computed(() => props.action === 'update' && !!formState)
const changed = computed(() => !tracking.value || formChanged(baseline.value, formState!.value))
const grey = computed(() => tracking.value && !changed.value && !props.hasValidationErrors)

// Look — errors (outline + ⚠) win over grey; delete stays red; grey never disables.
const busy = computed(() => props.loading !== 'notLoading')
const showWarning = computed(() => !!props.hasValidationErrors && !busy.value)
const headerColor = computed(() => grey.value ? 'neutral' : 'primary')
const inPlaceColor = computed(() => props.action === 'delete' ? 'error' : headerColor.value)
const variant = computed(() => {
  if (props.hasValidationErrors) return 'outline'
  return grey.value ? 'soft' : 'solid'
})
const headerIcon = computed(() => showWarning.value ? 'i-lucide-triangle-alert' : 'i-lucide-save')

function retake() {
  if (formState) baseline.value = snapshot(formState.value)
}

// Registered only when this button can track (an update form inside a UForm) — no form
// state, nothing to reset; tracking can't start later because the injection is fixed.
if (tracking.value) {
  useMutationListener((e: CroutonMutationEvent) => {
    if (tracking.value && e.operation === 'update' && e.collection === props.collection
      && String(formState!.value?.id) === String(e.itemId)) retake()
  })
}

let firstTouchForm: HTMLFormElement | null = null
function onFirstTouch() {
  retake()
  removeFirstTouch()
}
function removeFirstTouch() {
  firstTouchForm?.removeEventListener('pointerdown', onFirstTouch, true)
  firstTouchForm?.removeEventListener('keydown', onFirstTouch, true)
  firstTouchForm = null
}

onBeforeUnmount(removeFirstTouch)

onMounted(() => {
  retake()
  if (tracking.value) {
    const form = anchor.value?.closest('form')
    if (form) {
      firstTouchForm = form
      form.addEventListener('pointerdown', onFirstTouch, true)
      form.addEventListener('keydown', onFirstTouch, true)
    }
  }
  if (props.action === 'delete') return
  const target = anchor.value
    ?.closest('[role="dialog"][data-slot="content"]')
    ?.querySelector<HTMLElement>('[data-crouton-form-actions]')
  const form = anchor.value?.closest('form')
  if (target && form?.id) {
    formId.value = form.id
    teleportTo.value = target
  }
})
</script>
