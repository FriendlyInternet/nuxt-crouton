<script setup lang="ts">
/**
 * CroutonPillNotice — a notice in the user pill's slide-out (#4612).
 *
 * A page mounts it (`v-if` decides how long); while mounted the host shows it
 * (the status bar on admin pages, the pill elsewhere), with no timer. Timed status
 * messages show over it for their normal life. Its `menuItems` are the first group
 * of the host's menu. With no host (no crouton-auth; off admin pages also signed
 * out or hideAuthControls) it renders a UAlert in place, so its actions never disappear.
 *
 * @example
 * ```vue
 * <CroutonPillNotice
 *   v-if="hasChanges"
 *   color="warning"
 *   :title="t('themeSettings.unsavedChanges')"
 *   :actions="[{ label: t('common.save'), onClick: save }]"
 *   :menu-items="[{ label: t('themeSettings.undo'), onSelect: revert }]"
 * />
 * ```
 */
import { computed, nextTick, onMounted, onUnmounted, ref, useSlots } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import type { PillNoticeAction, PillNoticeColor } from '../utils/pill-notice'
import { useCroutonPillNotice } from '../composables/useCroutonPillNotice'

interface Props {
  title?: string
  icon?: string
  color?: PillNoticeColor
  /** Buttons, same shape as UAlert actions */
  actions?: PillNoticeAction[]
  /** Pill menu items, same shape as UDropdownMenu items; shown first while mounted */
  menuItems?: DropdownMenuItem[]
  /** Set by the host, not by pages: render the notice's content only */
  hosted?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  title: undefined,
  icon: undefined,
  color: 'neutral',
  actions: () => [],
  menuItems: () => [],
  hosted: false
})

const slots = useSlots()
const id = `pill-notice-${Math.random().toString(36).slice(2, 10)}`
const { register, hostActive, shown } = useCroutonPillNotice()

const teleportReady = ref(false)
let unregister: (() => void) | undefined

onMounted(() => {
  if (props.hosted) return
  unregister = register(id, () => ({
    id,
    title: props.title,
    icon: props.icon,
    color: props.color,
    actions: props.actions,
    menuItems: props.menuItems,
    hasSlot: !!slots.default
  }))
  nextTick(() => { teleportReady.value = true })
})

onUnmounted(() => {
  unregister?.()
})

const showInPlace = computed(() => !props.hosted && !hostActive.value)
const teleportSlot = computed(() => !props.hosted && hostActive.value && teleportReady.value && !!slots.default && shown.value?.id === id)
const buttons = computed(() => props.actions.map(a => ({ size: 'sm' as const, ...a })))
</script>

<template>
  <span
    v-if="hosted"
    data-testid="pill-notice"
    class="flex w-full min-w-0 items-center gap-2 whitespace-nowrap text-sm"
  >
    <UIcon v-if="icon" :name="icon" class="size-4 shrink-0" />
    <!-- Takes the free space, so actions sit at the far end when the pill is wide -->
    <span v-if="title" class="min-w-0 flex-1 truncate font-medium">{{ title }}</span>
    <UButton
      v-for="(action, i) in buttons"
      :key="i"
      v-bind="action"
      class="shrink-0"
    />
    <slot />
  </span>
  <UAlert
    v-else-if="showInPlace"
    data-testid="pill-notice-inline"
    :title="title"
    :icon="icon"
    :color="color"
    variant="outline"
    orientation="horizontal"
    :actions="actions"
  >
    <template v-if="$slots.default" #description>
      <slot />
    </template>
  </UAlert>
  <Teleport v-else-if="teleportSlot" to="#crouton-pill-notice-slot">
    <slot />
  </Teleport>
</template>
