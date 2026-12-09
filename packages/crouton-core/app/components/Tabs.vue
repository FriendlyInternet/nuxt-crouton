<script setup lang="ts">
/**
 * CroutonTabs — the one tab strip (#5058). Nuxt UI `UTabs` (no content panels)
 * on a sticky, auto-hiding `CroutonSubBar`. The look comes from ONE app-config
 * value, `croutonTabs.variant` ('link' default | 'pill'); no screen passes its
 * own variant. The list scrolls sideways (`SCROLL_ROW_X`). With more than 3
 * tabs that all have icons, a phone shows icons only (labels stay for screen
 * readers).
 *
 * @example
 * <CroutonTabs v-model="active" :items="items" />
 * <CroutonTabs v-model="active" :items="items" :bar="false" />
 */
import type { TabsItem } from '@nuxt/ui'
import type { CroutonTabsVariant } from '../types/tabs'

interface Props {
  items: TabsItem[]
  modelValue?: string | number
  /** Wrap in `<CroutonSubBar sticky auto-hide>` (default). `false`: bare tabs. */
  bar?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: undefined,
  bar: true
})

const emit = defineEmits<{
  'update:modelValue': [value: string | number]
}>()

const appConfig = useAppConfig()
const variant = computed(() => (appConfig.croutonTabs?.variant ?? 'link') as CroutonTabsVariant)

const iconOnlyOnMobile = computed(() =>
  props.items.length > 3 && props.items.every(item => item.icon)
)

// `link`: Nuxt UI's underline sits 1px below the list (-bottom-px) and
// SCROLL_ROW_X's overflow-y-hidden would clip it, so pull it inside the list
// and drop the list's own border — the SubBar's border-b is the one line.
const ui = computed(() => ({
  list: variant.value === 'link' ? `${SCROLL_ROW_X} border-b-0` : SCROLL_ROW_X,
  trigger: 'min-w-fit',
  ...(variant.value === 'link' ? { indicator: 'bottom-0' } : {}),
  ...(iconOnlyOnMobile.value ? { label: 'sr-only sm:not-sr-only' } : {})
}))

function onUpdate(value: string | number) {
  emit('update:modelValue', value)
}
</script>

<template>
  <CroutonSubBar
    v-if="bar"
    sticky
    auto-hide
  >
    <UTabs
      :items="items"
      :model-value="modelValue"
      :content="false"
      size="sm"
      :variant="variant"
      :ui="ui"
      class="w-full"
      @update:model-value="onUpdate"
    />
  </CroutonSubBar>
  <UTabs
    v-else
    :items="items"
    :model-value="modelValue"
    :content="false"
    size="sm"
    :variant="variant"
    :ui="ui"
    class="w-full"
    @update:model-value="onUpdate"
  />
</template>
