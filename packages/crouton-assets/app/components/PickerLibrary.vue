<script setup lang="ts">
/**
 * The library step of CroutonAssetsPicker: search, a swipeable type filter row, the asset
 * grid (3 columns on a phone, 4 from 640px) and the footer (count, Cancel, Upload on a phone,
 * Select). Holds no data of its own: the picker passes the assets and the pending selection.
 */
const props = defineProps<{
  assets: Record<string, any>[] | null
  pending?: boolean
}>()

const selected = defineModel<string | null>('selected', { default: null })

const emit = defineEmits<{
  upload: []
  cancel: []
  confirm: []
  edit: [asset: Record<string, any>]
  delete: [asset: Record<string, any>]
}>()

const { t } = useI18n()
const searchQuery = ref('')
const typeFilter = ref('all')

const tabs = computed(() => [
  { label: t('assets.picker.all'), value: 'all' },
  { label: t('assets.picker.images'), value: 'image' },
  { label: t('assets.picker.video'), value: 'video' },
  { label: t('assets.picker.audio'), value: 'audio' },
  { label: t('assets.picker.documents'), value: 'document' },
])

const matchesSearch = (asset: Record<string, any>, query: string) =>
  asset.filename?.toLowerCase().includes(query)
  || asset.alt?.toLowerCase().includes(query)

const filteredAssets = computed(() => {
  let result = props.assets ?? []
  if (typeFilter.value !== 'all') {
    result = result.filter(asset => getFileCategory(asset.contentType) === typeFilter.value)
  }
  const query = searchQuery.value.toLowerCase()
  if (query) result = result.filter(asset => matchesSearch(asset, query))
  return result
})

const isFiltered = computed(() => !!searchQuery.value || typeFilter.value !== 'all')
const totalCount = computed(() => props.assets?.length ?? 0)
</script>

<template>
  <!-- Search + filter -->
  <div class="flex flex-col gap-3 px-4 sm:px-6 pt-4 pb-3 border-b border-default">
    <UInput
      v-model="searchQuery"
      icon="i-lucide-search"
      size="lg"
      :placeholder="t('assets.picker.search')"
    />
    <div class="flex gap-1 overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0">
      <UButton
        v-for="tab in tabs"
        :key="tab.value"
        :label="tab.label"
        size="sm"
        :color="typeFilter === tab.value ? 'primary' : 'neutral'"
        :variant="typeFilter === tab.value ? 'soft' : 'ghost'"
        class="shrink-0"
        @click="typeFilter = tab.value"
      />
    </div>
  </div>

  <!-- Asset grid -->
  <div class="flex-1 min-h-0 overflow-auto px-4 sm:px-6 py-4">
    <div
      v-if="pending"
      class="grid grid-cols-3 sm:grid-cols-4 gap-3 sm:gap-4"
    >
      <USkeleton
        v-for="i in 8"
        :key="i"
        class="aspect-square w-full"
      />
    </div>

    <div
      v-else-if="filteredAssets.length"
      class="grid grid-cols-3 sm:grid-cols-4 gap-3 sm:gap-4"
      data-picker-grid
    >
      <CroutonAssetsAssetTile
        v-for="asset in filteredAssets"
        :key="asset.id"
        :asset="asset"
        :selected="selected === asset.id"
        :selectable="true"
        @click="selected = asset.id"
        @edit="emit('edit', $event)"
        @delete="emit('delete', $event)"
      />
    </div>

    <div
      v-else
      class="flex flex-col items-center justify-center h-full text-muted"
    >
      <UIcon
        name="i-lucide-image-off"
        class="w-12 h-12 mb-3"
      />
      <p class="text-sm">
        {{ isFiltered ? t('assets.picker.noResults') : t('assets.picker.empty') }}
      </p>
    </div>
  </div>

  <!-- Footer -->
  <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-4 sm:px-6 py-3 sm:py-4 border-t border-default">
    <span class="text-sm text-muted">{{ t('assets.picker.assetCount', { count: totalCount }, totalCount) }}</span>
    <div class="flex w-full sm:w-auto gap-2">
      <UButton
        color="neutral"
        variant="ghost"
        size="lg"
        class="flex-1 sm:flex-none justify-center"
        :label="t('assets.picker.cancel')"
        @click="emit('cancel')"
      />
      <!-- On a phone « Upload » sits down here next to « Select », within thumb reach -->
      <UButton
        icon="i-lucide-upload"
        variant="soft"
        size="lg"
        class="flex-1 justify-center sm:hidden"
        :label="t('assets.picker.upload')"
        data-picker-upload
        @click="emit('upload')"
      />
      <UButton
        color="primary"
        size="lg"
        class="flex-1 sm:flex-none justify-center"
        :label="t('assets.picker.select')"
        :disabled="!selected"
        data-picker-select
        @click="emit('confirm')"
      />
    </div>
  </div>
</template>
