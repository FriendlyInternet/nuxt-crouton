<script setup lang="ts">
type AspectRatioPreset = 'free' | '1:1' | '16:9' | '4:3' | '3:2'

// `crop` defaults to true via withDefaults: an absent Boolean-typed prop is cast to false,
// so a `crop ?? true` fallback never applied (#5958).
const props = withDefaults(defineProps<{
  collection?: string
  action?: string
  activeItem?: Record<string, any>
  crop?: boolean | { aspectRatio?: number | AspectRatioPreset }
}>(), { crop: true })

const { close } = useCrouton()

const handleUploaded = () => close()

// Create: ✕/Esc/outside tap asks before a chosen, not yet uploaded file is dropped (#5946).
// Update registers nothing here, so FormUpdate's own guard (#5911) is never overwritten.
const uploader = ref<{ hasChanges: boolean, upload: () => Promise<void> } | null>(null)
useRecordFormGuard({
  hasChanges: () => uploader.value?.hasChanges ?? false,
  save: () => uploader.value?.upload() ?? Promise.resolve(),
  auto: props.action === 'create'
})
</script>

<template>
  <!-- Create: full uploader flow (file select → crop → alt → upload) -->
  <div
    v-if="action === 'create'"
    class="p-6"
  >
    <CroutonAssetsUploader
      ref="uploader"
      :collection="collection"
      :crop="crop"
      @uploaded="handleUploaded"
    />
  </div>

  <!-- Update: edit metadata of existing asset -->
  <div
    v-else-if="action === 'update' && activeItem"
  >
    <CroutonAssetsFormUpdate
      :item="activeItem"
      :collection="collection"
      @saved="handleUploaded"
    />
  </div>
</template>
