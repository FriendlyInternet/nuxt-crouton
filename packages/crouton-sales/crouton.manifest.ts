import { defineCroutonManifest } from '@fyit/crouton-core/shared/manifest'
import eventsSchema from './schemas/events.json'
import productsSchema from './schemas/products.json'
import categoriesSchema from './schemas/categories.json'
import ordersSchema from './schemas/orders.json'
import orderItemsSchema from './schemas/orderItems.json'
import locationsSchema from './schemas/locations.json'
import clientsSchema from './schemas/clients.json'
import eventSettingsSchema from './schemas/eventSettings.json'
import printersSchema from './schemas/printers.json'
import printQueuesSchema from './schemas/printQueues.json'
import kdsBumpsSchema from './schemas/kdsBumps.json'

export default defineCroutonManifest({
  id: 'crouton-sales',
  name: 'Point of Sale',
  description: 'Event-based POS system for pop-up events, markets, and temporary retail. Includes products, categories, orders, and optional thermal receipt printing.',
  icon: 'i-lucide-shopping-cart',
  version: '1.0.0',
  category: 'miniapp',
  aiHint: 'use when app needs point of sale, product catalog, or order management',

  layer: {
    name: 'sales',
    editable: false,
    reason: 'Table names are prefixed with "sales" (e.g., salesProducts, salesOrders). This cannot be changed.'
  },

  // Every collection below ships from this package (collections/*), extended
  // by its nuxt.config.ts. Apps never generate them; the CLI refuses to (#2278).
  ownsCollections: true,

  dependencies: [
    '@fyit/crouton',
    '@fyit/crouton-auth'
  ],

  collections: [
    {
      name: 'event',
      tableName: 'salesEvents',
      description: 'Event records with dates, status, and helper PIN for volunteer login.',
      schema: eventsSchema,
      schemaPath: './schemas/events.json'
    },
    {
      name: 'product',
      tableName: 'salesProducts',
      description: 'Products with prices, options, and category assignments.',
      schema: productsSchema,
      schemaPath: './schemas/products.json'
    },
    {
      name: 'category',
      tableName: 'salesCategories',
      description: 'Product categories for organizing menu items.',
      schema: categoriesSchema,
      schemaPath: './schemas/categories.json'
    },
    {
      name: 'order',
      tableName: 'salesOrders',
      description: 'Customer orders with status tracking and optional client linkage.',
      schema: ordersSchema,
      schemaPath: './schemas/orders.json'
    },
    {
      name: 'orderItem',
      tableName: 'salesOrderitems',
      description: 'Line items within orders including quantity, price, and selected options.',
      schema: orderItemsSchema,
      schemaPath: './schemas/orderItems.json'
    },
    {
      name: 'location',
      tableName: 'salesLocations',
      description: 'Preparation locations/stations within an event.',
      schema: locationsSchema,
      schemaPath: './schemas/locations.json'
    },
    {
      name: 'client',
      tableName: 'salesClients',
      description: 'Customer records that can be reused across events.',
      schema: clientsSchema,
      schemaPath: './schemas/clients.json'
    },
    {
      name: 'eventSetting',
      tableName: 'salesEventsettings',
      description: 'Key-value settings per event for custom configuration.',
      schema: eventSettingsSchema,
      schemaPath: './schemas/eventSettings.json'
    },
    {
      name: 'printer',
      tableName: 'salesPrinters',
      description: 'Thermal receipt printers with IP address and port configuration.',
      schema: printersSchema,
      schemaPath: './schemas/printers.json',
      optional: true,
      condition: 'config.print.enabled'
    },
    {
      name: 'printQueue',
      tableName: 'salesPrintqueues',
      description: 'Print job queue with status tracking and retry handling.',
      schema: printQueuesSchema,
      schemaPath: './schemas/printQueues.json',
      optional: true,
      condition: 'config.print.enabled'
    },
    {
      name: 'kdsBump',
      tableName: 'salesKdsbumps',
      description: 'Kitchen-display bump records — one per (order × location) cleared off a screen, so kitchen and bar screens bump the same order independently.',
      schema: kdsBumpsSchema,
      schemaPath: './schemas/kdsBumps.json'
    }
  ],

  runtimeConfigKey: 'croutonSales',

  configuration: {
    'print.enabled': {
      runtimeConfig: 'server',
      type: 'boolean',
      label: 'Enable Thermal Printing',
      description: 'Enable receipt printing to thermal printers. Requires network-connected printers.',
      default: false
    }
  },

  extensionPoints: [
    {
      collection: 'product',
      allowedFields: ['customData', 'metadata'],
      description: 'Add custom fields to products for additional attributes.'
    },
    {
      collection: 'order',
      allowedFields: ['customData', 'metadata'],
      description: 'Add custom fields to orders for additional tracking data.'
    },
    {
      collection: 'event',
      allowedFields: ['customData', 'metadata'],
      description: 'Add custom fields to events for venue-specific information.'
    }
  ],

  provides: {
    composables: [
      'usePosOrder',
      'useHelperAuth'
    ],
    components: [
      { name: 'SalesClientOrderInterface', description: 'Main customer-facing order page' },
      { name: 'SalesClientCart', description: 'Shopping cart with quantity controls' },
      { name: 'SalesClientProductList', description: 'Product grid with inline options' },
      { name: 'SalesClientCategoryTabs', description: 'Category navigation tabs' },
      { name: 'SalesClientProductOptionsSelect', description: 'Product variant/option selection' },
      { name: 'SalesClientCartTotal', description: 'Order total with item count' },
      { name: 'SalesClientSelector', description: 'Client selector with create-on-type' },
      { name: 'SalesClientOfflineBanner', description: 'Offline mode indicator' },
      { name: 'SalesPosPanel', description: 'Event-keyed POS panel: helper PIN form, then the till' },
      { name: 'SalesPosOrdersList', description: 'Orders table with status filtering' },
      { name: 'SalesAdminPosSidebar', description: 'Admin navigation sidebar' },
      { name: 'SalesSettingsReceiptSettingsModal', description: 'Receipt text customization modal' },
      { name: 'SalesSettingsPrintPreviewModal', description: 'Receipt preview with test print' },
      { name: 'SalesLayoutProducts', description: 'Till layout block: category tabs + products, fed by the `sales` layout store' },
      { name: 'SalesLayoutOrder', description: 'Till layout block: name/client row + cart with the order button, fed by the `sales` layout store' },
      { name: 'SalesLayoutOffline', description: 'Till layout block: offline banner' }
    ],
    apiRoutes: [
      '/api/crouton-sales/events/[eventId]/orders',
      '/api/crouton-sales/events/[eventId]/products',
      '/api/crouton-sales/events/[eventId]/availability',
      '/api/crouton-sales/events/[eventId]/helper-auth'
    ]
  }
})

