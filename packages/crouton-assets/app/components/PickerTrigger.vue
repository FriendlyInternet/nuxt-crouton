<script setup lang="ts">
/**
 * The compact button CroutonAssetsPicker shows in a form: the selected asset (thumbnail or
 * file icon, name, extension, clear button) or an empty « Select asset » state.
 */
defineProps<{
  asset?: Record<string, any>
  hasValue?: boolean
}>()

const emit = defineEmits<{
  open: []
  clear: []
}>()

const { t } = useI18n()
</script>

<template>
  <!-- The clear button sits beside the open button, not inside it (no nested buttons) -->
  <div class="relative w-full group">
    <UButton
      variant="ghost"
      color="neutral"
      block
      class="p-0 rounded-lg border-2 border-dashed border-gray-300 dark:border-gray-700 hover:border-primary-400 hover:bg-transparent transition-colors overflow-hidden"
      :class="hasValue ? 'border-solid' : ''"
      @click="emit('open')"
    >
      <!-- Selected state: thumbnail or file icon -->
      <div
        v-if="asset"
        class="flex w-full items-center gap-3 p-3 pr-12 text-left text-default"
      >
        <div class="h-12 w-12 rounded overflow-hidden flex-shrink-0 bg-gray-100 dark:bg-gray-800 flex items-center justify-center">
          <img
            v-if="isImage(asset.contentType) && asset.pathname"
            :src="`/images/${asset.pathname}`"
            :alt="asset.alt || asset.filename"
            class="w-full h-full object-cover"
          >
          <UIcon
            v-else
            :name="getFileIcon(asset.contentType)"
            class="w-6 h-6 text-gray-400"
          />
        </div>
        <div class="flex-1 min-w-0">
          <p class="text-sm font-medium truncate">
            {{ asset.filename }}
          </p>
          <p class="text-xs text-muted uppercase">
            {{ getFileExtension(asset.filename) }}
          </p>
        </div>
      </div>

      <!-- Empty state -->
      <div
        v-else
        class="flex w-full flex-col items-center justify-center gap-2 py-6 text-gray-400"
      >
        <UIcon
          name="i-lucide-image-plus"
          class="w-8 h-8"
        />
        <span class="text-sm">{{ t('assets.picker.selectAsset') }}</span>
      </div>
    </UButton>

    <!-- Clear button: on hover/focus, always shown on touch screens -->
    <UButton
      v-if="asset"
      variant="ghost"
      color="neutral"
      icon="i-lucide-x"
      size="xs"
      :aria-label="t('assets.picker.clearSelection')"
      class="absolute right-3 top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 transition-opacity"
      @click="emit('clear')"
    />
  </div>
</template>
