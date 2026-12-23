<!--
  Collection-binder settings for a `pages:collection-binder` page (#2324): which collection
  the page lists, which of its items (`filter`, #5574), how it sorts, and what it groups by.
  Stored in the page's `config`.
-->
<script setup lang="ts">
import { toRaw, watch } from 'vue'
import { ALL_ITEMS, binderFilterFields, withBinderCollection, withBinderFilter } from '../../utils/binder-filter'

defineProps<{ collectionOptions: Array<{ value: string, label: string }> }>()
const config = defineModel<Record<string, any> | null>('config', { default: () => ({}) })
const { t } = useT()
const { getConfig } = useCollections()

// A field picked in "Show" before its value is chosen — nothing is stored until then (#5574)
const pendingField = ref<string | null>(null)

// Every write goes through here, so a config replaced from outside (Reset to last save) can
// be told apart from our own writes and clears the half-made Show choice (#5607)
let lastWritten: Record<string, any> | null = null
function write(next: Record<string, any>) {
  lastWritten = next
  config.value = next
}
watch(config, (v) => {
  if (toRaw(v) !== toRaw(lastWritten)) pendingField.value = null
})

function configField<T>(key: string, fallback: T, store: (val: T) => unknown = v => v) {
  return computed<T>({
    get: () => ((config.value as any)?.[key] ?? fallback) as T,
    set: (val: T) => { write({ ...config.value, [key]: store(val) }) },
  })
}

const collection = computed<string | undefined>({
  get: () => config.value?.collection ?? undefined,
  set: (val) => {
    pendingField.value = null
    write(withBinderCollection(config.value ?? {}, val))
  },
})
const sortField = configField<string>('sortField', '', v => v || null)
const sortOrder = configField<string>('sortOrder', 'asc')
const groupBy = configField<string>('groupBy', '', v => v || null)

const filterFields = computed(() => binderFilterFields(getConfig(collection.value as string) as any, getConfig))

const shownField = computed<string>({
  get: () => pendingField.value ?? config.value?.filter?.field ?? ALL_ITEMS,
  set: (val) => {
    write(withBinderFilter(config.value ?? {}, null))
    pendingField.value = val === ALL_ITEMS ? null : val
  },
})

const showItems = computed(() => [
  { value: ALL_ITEMS, label: t('pages.editor.binder.filterAll') },
  ...filterFields.value.map(f => ({ value: f.field, label: t('pages.editor.binder.filterOnly', { label: f.label }) })),
])

const shownTarget = computed(() =>
  shownField.value === ALL_ITEMS ? null : (filterFields.value.find(f => f.field === shownField.value)?.target ?? null))

function setFilterValue(value: string) {
  write(withBinderFilter(config.value ?? {}, { field: shownField.value, value }))
  pendingField.value = null
}
</script>

<template>
  <div class="px-4 pt-4 pb-3 shrink-0 border-b border-default space-y-3">
    <UFormField :label="t('pages.editor.binder.bindCollection')" name="config.collection" :help="t('pages.editor.binder.bindCollectionHelp')">
      <USelect
        v-model="collection"
        :items="collectionOptions"
        value-key="value"
        :placeholder="t('pages.editor.binder.selectCollection')"
        size="sm"
        class="w-full"
      />
    </UFormField>
    <UFormField v-if="filterFields.length" :label="t('pages.editor.binder.filterShow')" name="config.filter.field">
      <USelect
        v-model="shownField"
        :items="showItems"
        value-key="value"
        size="sm"
        class="w-full"
      />
    </UFormField>
    <!-- runtime-cost-ok: the key changes only when the editor picks another filter field; the value picker loads its options for one collection at setup, so it must rebuild (#5574) -->
    <CroutonPagesEditorContentBinderFilterValue
      v-if="shownTarget"
      :key="shownTarget"
      :collection="shownTarget"
      :model-value="pendingField ? null : (config?.filter?.value ?? null)"
      :pending="!!pendingField"
      @update:model-value="setFilterValue"
    />
    <div class="grid grid-cols-2 gap-2">
      <UFormField :label="t('pages.editor.binder.sortField')" name="config.sortField" :help="t('pages.editor.binder.sortFieldHelp')">
        <UInput v-model="sortField" placeholder="order" size="sm" class="w-full" />
      </UFormField>
      <UFormField :label="t('pages.editor.binder.sortOrder')" name="config.sortOrder">
        <USelect
          v-model="sortOrder"
          :items="[{ value: 'asc', label: t('common.ascending') }, { value: 'desc', label: t('common.descending') }]"
          value-key="value"
          size="sm"
          class="w-full"
        />
      </UFormField>
    </div>
    <UFormField :label="t('pages.editor.binder.groupBy')" name="config.groupBy" :help="t('pages.editor.binder.groupByHelp')">
      <UInput v-model="groupBy" :placeholder="t('pages.editor.binder.groupByPlaceholder')" size="sm" class="w-full" />
    </UFormField>
  </div>
</template>
