<script setup lang="ts">
/**
 * Asset picker: a compact trigger button that opens the media library.
 * Below 640px the library is a full-height bottom sheet (UDrawer); from 640px up it is a
 * centred UModal. Uploading is a step inside that same overlay (never a second window):
 * after a successful upload the new asset is selected and `select` fires with `{ uploaded: true }`.
 * `v-model:open` + `initialStep` let a caller open it straight on the upload step.
 * The trigger and the library step live in PickerTrigger.vue and PickerLibrary.vue.
 */
import { useMediaQuery, useMounted } from '@vueuse/core'

type AspectRatioPreset = 'free' | '1:1' | '16:9' | '4:3' | '3:2'
type Step = 'library' | 'upload'

const props = defineProps<{
  collection?: string
  crop?: boolean | { aspectRatio?: number | AspectRatioPreset }
  initialStep?: 'library' | 'upload'
}>()

const modelValue = defineModel<string>()
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{
  select: [asset: Record<string, any>, meta: { uploaded: boolean }]
}>()

const step = ref<Step>(props.initialStep ?? 'library')
const pendingSelection = ref<string | null>(null)

// Each time the overlay opens it starts on `initialStep`; closing resets the step so a later
// « Browse » never reopens on the upload step.
watch(open, (isOpen) => {
  if (isOpen) pendingSelection.value = modelValue.value ?? null
  step.value = props.initialStep ?? 'library'
}, { immediate: true })

// Sheet on a phone, centred window from `sm` up. Held false until mounted so the server's
// desktop render hydrates cleanly (same as CroutonActivityFilters).
const phoneQuery = useMediaQuery('(max-width: 639px)')
const mounted = useMounted()
const isPhone = computed(() => mounted.value && phoneQuery.value)
const UDrawerComponent = resolveComponent('UDrawer')
const UModalComponent = resolveComponent('UModal')
const overlay = computed(() => isPhone.value ? UDrawerComponent : UModalComponent)
const overlayProps = computed(() => isPhone.value
  ? { direction: 'bottom', ui: { content: 'h-[96dvh]' } }
  : { size: 'xl' })

const { t } = useI18n()
const crouton = useCrouton()
const { getConfig } = useCollections()
// The `collection` prop is a registry key (e.g. 'croutonAssets'), never a web path.
// Registry key: what useCollectionMutation / crouton.open / crouton:mutation use — same rule as
// Library.vue (only a key with an apiPath counts, so a partial config is skipped).
const collectionKey = props.collection
  || (['croutonAssets', 'assetsAssets', 'assets'] as const).find(k => getConfig(k)?.apiPath)
  || 'croutonAssets'
// Web path for the list fetch
const apiPath = getConfig(collectionKey)?.apiPath || 'crouton-assets'

const { data: assets, pending, refresh } = await useFetch(
  () => `/api/teams/${useRoute().params.team}/${apiPath}`
)

const assetList = computed(() => (assets.value as Record<string, any>[] | null) ?? null)
const findAsset = (id: string | null | undefined) => assetList.value?.find(a => a.id === id)
const selectedAsset = computed(() => findAsset(modelValue.value))
const isUploadStep = computed(() => step.value === 'upload')

const close = () => {
  open.value = false
}

const confirmSelection = () => {
  if (pendingSelection.value) {
    const asset = findAsset(pendingSelection.value)
    modelValue.value = pendingSelection.value
    if (asset) emit('select', asset, { uploaded: false })
  }
  open.value = false
}

const clearSelection = () => {
  modelValue.value = undefined
  pendingSelection.value = null
}

// The uploader emits the new asset's id; select it straight away (no second « Select » tap)
const handleUploaded = async (assetId: string) => {
  await refresh()
  const asset = findAsset(assetId)
  if (asset) {
    pendingSelection.value = assetId
    modelValue.value = assetId
    emit('select', asset, { uploaded: true })
  }
  open.value = false
}

const handleEdit = (asset: Record<string, any>) => {
  crouton?.open('update', collectionKey, [asset.id], 'modal')
}

const handleDelete = (asset: Record<string, any>) => {
  crouton?.open('delete', collectionKey, [asset.id])
}

// Auto-refresh asset list after any mutation on this collection
useNuxtApp().hooks.hook('crouton:mutation', async (event: any) => {
  if (event.collection !== collectionKey) return
  await refresh()
  // Clear selection if deleted asset was selected
  if (event.operation === 'delete' && event.itemIds?.includes(pendingSelection.value)) {
    pendingSelection.value = null
  }
})
</script>

<template>
  <div>
    <CroutonAssetsPickerTrigger
      :asset="selectedAsset"
      :has-value="!!modelValue"
      @open="open = true"
      @clear="clearSelection"
    />

    <!-- Library overlay: bottom sheet on a phone, centred window on desktop. One overlay only.
         Rendered once mounted, so a picker opened straight away on a phone never flashes the
         desktop window before the width is known. -->
    <component
      :is="overlay"
      v-if="mounted"
      v-model:open="open"
      v-bind="overlayProps"
    >
      <template #content>
        <div class="flex flex-col h-full min-h-0 sm:h-[80vh]">
          <!-- Header -->
          <div class="flex items-center justify-between gap-2 px-4 sm:px-6 py-3 sm:py-4 border-b border-default">
            <div class="flex items-center gap-2 min-w-0">
              <UButton
                v-if="isUploadStep"
                icon="i-lucide-arrow-left"
                color="neutral"
                variant="ghost"
                :aria-label="t('assets.picker.back')"
                data-picker-back
                @click="step = 'library'"
              />
              <h3 class="text-lg font-semibold truncate">
                {{ isUploadStep ? t('assets.picker.uploadTitle') : t('assets.picker.title') }}
              </h3>
            </div>
            <UButton
              v-if="!isUploadStep"
              icon="i-lucide-upload"
              :label="t('assets.picker.upload')"
              size="sm"
              variant="soft"
              class="hidden sm:inline-flex"
              data-picker-upload
              @click="step = 'upload'"
            />
          </div>

          <!-- Upload step: crop → alt text → upload, inside the same overlay -->
          <div
            v-if="isUploadStep"
            class="flex-1 min-h-0 overflow-auto px-4 sm:px-6 py-4"
          >
            <CroutonAssetsUploader
              :collection="collectionKey"
              :crop="crop"
              @uploaded="handleUploaded"
            />
          </div>

          <CroutonAssetsPickerLibrary
            v-else
            v-model:selected="pendingSelection"
            :assets="assetList"
            :pending="pending"
            @upload="step = 'upload'"
            @cancel="close"
            @confirm="confirmSelection"
            @edit="handleEdit"
            @delete="handleDelete"
          />
        </div>
      </template>
    </component>
  </div>
</template>
