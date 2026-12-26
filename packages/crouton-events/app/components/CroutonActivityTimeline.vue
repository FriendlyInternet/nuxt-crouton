<script setup lang="ts">
import { useNow } from '@vueuse/core'
import type { ActivityLineChange, CroutonEvent, EventOperation } from '../types/events'

const props = withDefaults(defineProps<{
  events: CroutonEvent[]
  loading?: boolean
  emptyMessage?: string
  /** Show a badge per `metadata.locales` entry on each line (e.g. "FR") */
  showLocales?: boolean
  /**
   * A line's changes (#5798): when it gives any, they replace the line's title (each with
   * its own language badge, `detail` under it), and the field count and `metadata.locales`
   * badges are left out. Nothing or `[]` → the line is unchanged.
   */
  lineChanges?: (event: CroutonEvent) => ActivityLineChange[] | null | undefined
}>(), {
  events: () => [],
  loading: false,
  emptyMessage: undefined,
  showLocales: false,
  lineChanges: undefined
})

const emit = defineEmits<{
  eventClick: [event: CroutonEvent]
}>()

defineSlots<{
  /** Rendered under each line's who-text (#5070); clicks inside it don't open the detail */
  'item-actions'?: (props: { event: CroutonEvent }) => any
}>()

const { t, locale } = useI18n()
const appConfig = useAppConfig()

// Re-render relative times every minute
const now = useNow({ interval: 60_000 })

const OPERATION_STYLE: Record<EventOperation, { icon: string, indicator: string }> = {
  create: { icon: 'i-lucide-plus', indicator: 'bg-success text-inverted' },
  update: { icon: 'i-lucide-pencil', indicator: 'bg-info text-inverted' },
  delete: { icon: 'i-lucide-trash-2', indicator: 'bg-error text-inverted' }
}

const items = computed(() => [...(props.events || [])]
  .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
  .map((event) => {
    const style = OPERATION_STYLE[event.operation] ?? { icon: 'i-lucide-circle', indicator: '' }
    const label = eventCollectionLabel(event.collectionName, appConfig.croutonCollections as Record<string, any> | undefined, t)
    const itemTitle = eventItemTitle(event)
    const action = t(`events.operation.${event.operation}`)
    const who = t('events.log.byUser', { action, name: event.userName || t('events.log.unknownUser') })
    // #5100: a row an AI connection saved names the app
    const agent = agentLabel(event, t)
    const whoText = agent ? `${who} · ✧ ${t('events.log.viaAgent', { name: agent })}` : who
    const changes = props.lineChanges?.(event) ?? []
    const named = changes.length > 0
    const fieldCount = event.operation === 'update' && !named ? (event.changes?.length || 0) : 0
    const locales = named ? [] : badgeLocales(event)
    return {
      value: event.id,
      event,
      locales,
      changes,
      icon: style.icon,
      title: itemTitle ? `${label} · ${itemTitle}` : label,
      description: fieldCount ? `${whoText} · ${t('events.log.fieldsChanged', fieldCount)}` : whoText,
      relative: formatRelativeTime(event.timestamp, now.value, locale.value),
      full: new Date(event.timestamp).toLocaleString(locale.value),
      class: 'cursor-pointer',
      ui: { indicator: style.indicator }
    }
  }))

/** The uppercased `metadata.locales` badges, or none when `show-locales` is off. */
function badgeLocales(event: CroutonEvent): string[] {
  const raw = event.metadata?.locales
  return props.showLocales && Array.isArray(raw) ? raw.map(l => String(l).toUpperCase()) : []
}

function onSelect(_e: Event, item: { event?: CroutonEvent }) {
  if (item.event) emit('eventClick', item.event)
}
</script>

<template>
  <div class="crouton-activity-timeline">
    <div
      v-if="loading && !events?.length"
      class="flex flex-col gap-4"
    >
      <div
        v-for="n in 4"
        :key="n"
        class="flex items-center gap-3"
      >
        <USkeleton class="size-8 rounded-full" />
        <div class="flex-1 flex flex-col gap-2">
          <USkeleton class="h-4 w-1/3" />
          <USkeleton class="h-3 w-1/2" />
        </div>
      </div>
    </div>

    <UEmpty
      v-else-if="!events?.length"
      icon="i-lucide-activity"
      :title="emptyMessage || t('events.log.empty')"
      variant="naked"
    />

    <UTimeline
      v-else
      :items="items"
      size="sm"
      @select="onSelect"
    >
      <template #title="{ item }">
        <CroutonActivityLineChanges v-if="item.changes.length" :changes="item.changes" />
        <span v-else class="inline-flex flex-wrap items-center gap-1">
          <span>{{ item.title }}</span>
          <UBadge
            v-for="code in item.locales"
            :key="code"
            :label="code"
            size="xs"
            variant="subtle"
            color="neutral"
            data-locale-badge
          />
        </span>
      </template>
      <template v-if="$slots['item-actions']" #description="{ item }">
        <span>{{ item.description }}</span>
        <!-- UTimeline selects on a plain click per line: stop it so an action doesn't also open the detail -->
        <div data-item-actions class="mt-1" @click.stop>
          <slot name="item-actions" :event="item.event" />
        </div>
      </template>
      <template #date="{ item }">
        <UTooltip :text="item.full">
          <span>{{ item.relative }}</span>
        </UTooltip>
      </template>
    </UTimeline>
  </div>
</template>
