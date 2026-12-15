<script setup lang="ts">
/**
 * SalesLayoutOrder — the till's name/client row + cart (with the order button) as
 * an atomic layout block (#2599), fed by the `sales` layout store.
 *
 * Props in, events out. The client row is copied from `Client/OrderInterface.vue`:
 * a client picker when the event requires one, else a free-text name. The order
 * button (inside `SalesClientCart`) stays off until a name or client is set, and
 * while `disabled` (offline). It never reads the store or holds the order.
 */
import type { CartItem, SalesCategory, SalesClient, SalesLocation } from '../../types'

const props = withDefaults(defineProps<{
  items?: readonly CartItem[]
  total?: number
  currency?: string
  requiresClient?: boolean
  clients?: SalesClient[]
  eventId?: string | null
  clientId?: string | null
  clientName?: string | null
  hasClient?: boolean
  disabled?: boolean
  locations?: SalesLocation[]
  categories?: SalesCategory[]
  locationRemarks?: Record<string, string>
  isPersonnel?: boolean
  submitting?: boolean
}>(), {
  items: () => [],
  total: 0,
  currency: undefined,
  requiresClient: false,
  clients: () => [],
  eventId: null,
  clientId: null,
  clientName: null,
  hasClient: false,
  disabled: false,
  locations: () => [],
  categories: () => [],
  locationRemarks: () => ({}),
  isPersonnel: false,
  submitting: false,
})

const emit = defineEmits<{
  'update-quantity': [index: number, quantity: number]
  'checkout': []
  'update-location-remark': [locationId: string, value: string]
  'update-personnel': [value: boolean]
  'update-client-id': [id: string | null]
  'update-client-name': [name: string]
}>()

const { t } = useT()

provideSalesCurrency(() => props.currency)

const needsName = computed(() => !props.hasClient && props.items.length > 0)

const clientWarning = computed(() =>
  props.requiresClient
    ? t('sales.cart.selectClient')
    : t('sales.cart.enterName', 'Enter a name to continue')
)
</script>

<template>
  <div class="@container h-full flex flex-col bg-elevated/40 touch-manipulation">
    <div class="h-14 px-2 border-b border-default shrink-0 flex items-center">
      <SalesClientSelector
        v-if="requiresClient"
        class="flex-1 min-w-0"
        :clients="clients"
        :highlight="needsName"
        :client-id="clientId"
        :event-id="eventId ?? undefined"
        @update:client-id="emit('update-client-id', $event)"
        @update:client-name="emit('update-client-name', $event)"
      />
      <UInput
        v-else
        :model-value="clientName ?? ''"
        class="flex-1 min-w-0"
        icon="i-lucide-user"
        :placeholder="t('sales.cart.namePlaceholder')"
        :aria-label="t('sales.cart.namePlaceholder')"
        :highlight="needsName"
        :color="needsName ? 'warning' : undefined"
        @update:model-value="emit('update-client-name', String($event))"
      />
    </div>
    <div class="flex-1 min-h-0 overflow-y-auto">
      <SalesClientCart
        :items="items"
        :categories="categories"
        :locations="locations"
        :location-remarks="locationRemarks"
        :is-personnel="isPersonnel"
        :total="total"
        :disabled="disabled"
        client-required
        :client-warning="clientWarning"
        :has-client="hasClient"
        :submitting="submitting"
        @update-quantity="(index: number, quantity: number) => emit('update-quantity', index, quantity)"
        @checkout="emit('checkout')"
        @update-location-remark="(locationId: string, value: string) => emit('update-location-remark', locationId, value)"
        @update:is-personnel="emit('update-personnel', $event)"
      />
    </div>
  </div>
</template>
