<script setup lang="ts">
/**
 * SalesLayoutProducts — the till's category tabs + product list as an atomic
 * layout block (#2599), fed by the `sales` layout store.
 *
 * Props in, events out: it renders the existing `SalesClientCategoryTabs` and
 * `SalesClientProductList` and reports taps as events the store turns into cart
 * changes. It never reads the store or holds the order.
 */
import type { SalesCategory, SalesProduct } from '../../types'

type CartLine = { index: number, selectedOptions?: string | string[], remarks?: string, quantity: number }

const props = withDefaults(defineProps<{
  categories?: SalesCategory[]
  products?: SalesProduct[]
  selectedCategory?: string | null
  currency?: string
  quantities?: Record<string, number>
  cartLines?: Record<string, CartLine[]>
  counts?: Record<string, number>
}>(), {
  categories: () => [],
  products: () => [],
  selectedCategory: null,
  currency: undefined,
  quantities: () => ({}),
  cartLines: () => ({}),
  counts: () => ({}),
})

const emit = defineEmits<{
  'select-category': [id: string | null]
  'add-product': [product: SalesProduct, options?: string | string[], remark?: string]
  'decrement-product': [product: SalesProduct]
  'variant-quantity': [index: number, quantity: number]
}>()

provideSalesCurrency(() => props.currency)
</script>

<template>
  <div class="@container h-full flex flex-col touch-manipulation">
    <div class="h-14 px-2 border-b border-default shrink-0 flex items-center">
      <SalesClientCategoryTabs
        class="flex-1 min-w-0"
        :categories="categories"
        :model-value="selectedCategory"
        :counts="counts"
        :show-all="false"
        @update:model-value="emit('select-category', $event)"
      />
    </div>
    <div class="flex-1 min-h-0 overflow-y-auto p-2">
      <SalesClientProductList
        :products="products"
        :quantities="quantities"
        :cart-lines="cartLines"
        @select="(product: SalesProduct, options?: string | string[], remark?: string) => emit('add-product', product, options, remark)"
        @decrement="emit('decrement-product', $event)"
        @variant-quantity="(index: number, quantity: number) => emit('variant-quantity', index, quantity)"
      />
    </div>
  </div>
</template>
