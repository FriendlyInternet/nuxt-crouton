<script setup lang="ts">
/**
 * CroutonFilterButton — presentational Filters button + active-count badge + panel (#4640).
 *
 * Wide screens (≥768px) open a UPopover under the button; narrow screens open a
 * bottom UDrawer (as CroutonActivityFilters) with the footer directly under the filters.
 * Narrow: icon + count only (aria-label keeps the text); the drawer keeps clear of the user pill (--crouton-pill-space, #5077).
 * The shell owns NO filter logic: the parent passes
 * `activeCount` and fills the default slot (the controls) and the optional
 * `#footer` slot (e.g. Clear all).
 *
 * @example
 * <CroutonFilterButton :active-count="count">
 *   <UCheckbox v-model="filters.draft" label="Draft" />
 *   <template #footer><UButton label="Clear all" @click="reset" /></template>
 * </CroutonFilterButton>
 */
import { useMediaQuery, useMounted } from '@vueuse/core'

// The overlay roots render no element of their own; class/attrs go on the trigger button
defineOptions({ inheritAttrs: false })

const props = defineProps<{
  /** How many filter groups differ from their default; 0 hides the badge */
  activeCount: number
  /** Button label; defaults to the translated "Filters" */
  label?: string
}>()

const { t } = useT()

const labelText = computed(() => props.label || t('filters.label'))
const ariaLabel = computed(() => props.activeCount > 0
  ? t('filters.activeLabel', { count: props.activeCount })
  : labelText.value)

// The server can't know the width and renders the popover branch. Hold `isNarrow`
// false until mounted so hydration matches, then switch (same as CroutonActivityFilters).
const wide = useMediaQuery('(min-width: 768px)')
const mounted = useMounted()
const isNarrow = computed(() => mounted.value && !wide.value)

const open = ref(false)
</script>

<template>
  <UDrawer
    v-if="isNarrow"
    v-model:open="open"
    direction="bottom"
    :title="labelText"
    :ui="{ content: 'pb-(--crouton-pill-space)' }"
  >
    <UButton
      color="neutral"
      variant="ghost"
      size="sm"
      icon="i-lucide-filter"
      :aria-label="ariaLabel"
      v-bind="$attrs"
    >
      <template #trailing>
        <UBadge
          v-if="activeCount > 0"
          :label="String(activeCount)"
          size="sm"
          variant="subtle"
        />
      </template>
    </UButton>

    <template #body>
      <div class="flex flex-col gap-3">
        <slot />
        <div
          v-if="$slots.footer"
          class="border-t border-default pt-2"
        >
          <slot name="footer" />
        </div>
      </div>
    </template>
  </UDrawer>

  <UPopover
    v-else
    v-model:open="open"
  >
    <UButton
      color="neutral"
      variant="ghost"
      size="sm"
      icon="i-lucide-filter"
      :label="labelText"
      :aria-label="ariaLabel"
      v-bind="$attrs"
    >
      <template #trailing>
        <UBadge
          v-if="activeCount > 0"
          :label="String(activeCount)"
          size="sm"
          variant="subtle"
        />
      </template>
    </UButton>

    <template #content>
      <div class="p-3 flex flex-col gap-3 min-w-56">
        <slot />
        <div
          v-if="$slots.footer"
          class="border-t border-default pt-2"
        >
          <slot name="footer" />
        </div>
      </div>
    </template>
  </UPopover>
</template>
