<script setup lang="ts">
/**
 * CroutonTabs — the one tab strip (#5058). Nuxt UI `UTabs` (no content panels)
 * on a sticky, auto-hiding `CroutonSubBar`. The look comes from ONE app-config
 * value, `croutonTabs.variant` ('link' default | 'pill'); no screen passes its
 * own variant. The list scrolls sideways (`SCROLL_ROW_X`); labels always show
 * next to their icons, also on a phone. `#default`: the label slot (#5139).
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
  /** Passed to its `CroutonSubBar`: bleed to the panel edges (`--crouton-panel-pad`). */
  flush?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: undefined,
  bar: true,
  flush: false
})

const emit = defineEmits<{
  'update:modelValue': [value: string | number]
}>()

const appConfig = useAppConfig()
const variant = computed(() => (appConfig.croutonTabs?.variant ?? 'link') as CroutonTabsVariant)

// `link`: Nuxt UI's underline sits 1px below the list (-bottom-px) and
// SCROLL_ROW_X's overflow-y-hidden would clip it, so pull it inside the list
// and drop the list's own border — the SubBar's border-b is the one line.
// The scrollbar is hidden (swiping still works). Flushed on a bar, the inset to
// line up with the fields sits on the scrolling list itself (padding + matching
// scroll-padding), so swiped labels run under both screen edges (#5065).
const HIDE_SCROLLBAR = '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden'
const FLUSH_LIST_INSET = 'px-[var(--crouton-panel-pad,0px)] scroll-px-[var(--crouton-panel-pad,0px)]'
const ui = computed(() => ({
  list: [
    SCROLL_ROW_X,
    HIDE_SCROLLBAR,
    variant.value === 'link' ? 'border-b-0' : '',
    props.flush && props.bar ? FLUSH_LIST_INSET : ''
  ].filter(Boolean).join(' '),
  trigger: 'min-w-fit',
  ...(variant.value === 'link' ? { indicator: 'bottom-0' } : {})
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
    :flush="flush"
    :content-inset="false"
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
    >
      <template v-if="$slots.default" #default="p">
        <slot v-bind="p" />
      </template>
    </UTabs>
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
  >
    <template v-if="$slots.default" #default="p">
      <slot v-bind="p" />
    </template>
  </UTabs>
</template>
