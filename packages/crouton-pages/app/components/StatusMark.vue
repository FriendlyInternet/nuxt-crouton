<script setup lang="ts">
/**
 * Pages Status Mark
 *
 * A page's status dot + visibility icon, as shown in the pages list row
 * (`CroutonPagesCard`, tree layout). Shared with the editor's ⋯ button below
 * @md (#5416), so both show the same mark.
 *
 * This component is auto-imported as CroutonPagesStatusMark.
 */
interface Props {
  status?: string | null
  visibility?: string | null
  /** Wrap the dot and icon in tooltips naming them (off when a parent's aria-label already says it) */
  tooltips?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  status: 'draft',
  visibility: 'public',
  tooltips: true
})

const { t } = useT()

// Status config - colored dots (matches Form.vue)
const statusConfig = computed<Record<string, { dotColor: string; label: string }>>(() => ({
  draft: { dotColor: 'bg-warning', label: t('pages.status.draft') },
  published: { dotColor: 'bg-success', label: t('pages.status.published') },
  archived: { dotColor: 'bg-error', label: t('pages.status.archived') }
}))

// Visibility config - icons only, no color variation
const visibilityConfig = computed<Record<string, { icon: string; label: string }>>(() => ({
  public: { icon: 'i-lucide-globe', label: t('pages.visibility.public') },
  members: { icon: 'i-lucide-users', label: t('pages.visibility.members') },
  admin: { icon: 'i-lucide-shield', label: t('pages.visibility.admin') },
  scoped: { icon: 'i-lucide-key-round', label: t('pages.visibility.scoped') },
  hidden: { icon: 'i-lucide-eye-off', label: t('pages.visibility.hidden') }
}))

const statusKey = computed(() => (props.status && statusConfig.value[props.status]) ? props.status : 'draft')
const visibilityKey = computed(() => (props.visibility && visibilityConfig.value[props.visibility]) ? props.visibility : 'public')
const statusStyle = computed(() => statusConfig.value[statusKey.value]!)
const visibilityStyle = computed(() => visibilityConfig.value[visibilityKey.value]!)
</script>

<template>
  <span class="flex items-center gap-1.5">
    <!-- Status dot -->
    <UTooltip v-if="tooltips" :text="statusStyle.label">
      <span :class="['block size-2 rounded-full', statusStyle.dotColor]" :data-status="statusKey" data-status-dot />
    </UTooltip>
    <span v-else :class="['block size-2 rounded-full', statusStyle.dotColor]" :data-status="statusKey" data-status-dot />

    <!-- Visibility icon -->
    <UTooltip v-if="tooltips" :text="visibilityStyle.label">
      <UIcon :name="visibilityStyle.icon" class="size-3.5 text-muted" data-visibility-mark />
    </UTooltip>
    <UIcon v-else :name="visibilityStyle.icon" class="size-3.5 text-muted" data-visibility-mark />
  </span>
</template>
