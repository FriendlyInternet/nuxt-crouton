<!--
  "Which one" picker for a binder page's filter (#5574): picks the referenced item from the
  filter field's target collection. A stored id that no longer exists shows an error and is never
  written back — the stored filter stays until the editor picks another item.
-->
<script setup lang="ts">
const props = defineProps<{
  collection: string
  modelValue?: string | null
  pending?: boolean
}>()
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
const { t } = useT()

const display = useDisplayConfig(props.collection)
const labelKey = display.title ?? 'title'

// Same query key as the picker below, so the items are fetched once
const { items, pending: loading, error } = await useCollectionQuery(props.collection)

const missing = computed(() =>
  !!props.modelValue && !loading.value && !error.value
  && !(items.value ?? []).some((i: any) => i.id === props.modelValue))

function onPick(value: unknown) {
  if (typeof value === 'string' && value) emit('update:modelValue', value)
}
</script>

<template>
  <UFormField
    :label="t('pages.editor.binder.filterValue')"
    name="config.filter.value"
    :help="pending ? t('pages.editor.binder.filterPending') : undefined"
    :error="missing ? t('pages.editor.binder.filterMissing') : undefined"
  >
    <CroutonFormReferenceSelect
      :collection="collection"
      :model-value="missing ? null : (modelValue ?? null)"
      hide-create
      :label-key="labelKey"
      :filter-fields="[labelKey]"
      @update:model-value="onPick"
    />
  </UFormField>
</template>
