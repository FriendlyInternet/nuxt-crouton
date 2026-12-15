/**
 * Registers the `sales` layout store (#2599), so a composed layout's
 * `sales-products` / `sales-order` / `sales-offline` leaves with
 * `source: 'sales'` are fed from one shared copy (one cart per source).
 */
import { salesLayoutStore } from '../utils/sales-layout-store'

export default defineNuxtPlugin(() => {
  defineCroutonLayoutStore(salesLayoutStore)
})
