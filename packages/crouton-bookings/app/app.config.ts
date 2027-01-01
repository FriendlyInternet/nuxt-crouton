import { bookingsBookingsConfig } from '../collections/bookings/app/composables/useBookingsBookings'
import { bookingsLocationsConfig } from '../collections/locations/app/composables/useBookingsLocations'
import { bookingsSettingsConfig } from '../collections/settings/app/composables/useBookingsSettings'
import { bookingsEmailtemplatesConfig } from '../collections/emailtemplates/app/composables/useBookingsEmailtemplates'
import { bookingsEmaillogsConfig } from '../collections/emaillogs/app/composables/useBookingsEmaillogs'
// The five collections above ship with this package (#2278); registering them here
// means a consuming app lists nothing for bookings in its own app.config.
import type { CroutonBlockDefinition } from '@fyit/crouton-core/app/types/block-definition'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'

// Placeable layout block (#709): the bookings calendar as a compound surface the
// deterministic layout pass reaches for → a "calendar-primary" arrangement. Wide
// `minWidth` so the viability gate keeps it in a roomy pane.
//
// Plus the ATOMIC blocks (#924 gap test): the Panel's sub-surfaces broken out so a
// user can reassemble the native layout from blocks. All five atomic blocks (List,
// Filters, Locations, Calendar only, New booking) take props and emit events, fed by the `bookings`
// layout store (#3651, #3652): a leaf names `source: 'bookings'` and the scope is that
// source's option (`bookings#mine` with `{ scope: 'personal' }`), not a block setting.
// The Map (#4948) and Chart (#2604) blocks need an optional layer (crouton-maps /
// crouton-charts) and show a hint without it; the chart counts what the list shows
// (the store's filters go to the chart endpoint as its query).

// Sizing (#3815, #5154): every block writes `sizing.height` out. Fit (`hug`) blocks — Calendar
// (only), Filters, Locations, New booking, Map, Chart — are as tall as what they show and declare
// no `minHeight`. Only the Fill blocks (the full Calendar panel and the List) carry a `minHeight` floor.
const croutonLayoutBlocks: CroutonLayoutBlockRegistry = {
  'bookings-calendar': {
    id: 'bookings-calendar',
    name: 'Calendar',
    description: 'Location tabs, options, calendar, map and list',
    icon: 'i-lucide-calendar',
    component: 'CroutonBookingsLayoutCalendar',
    kind: 'compound',
    category: 'bookings',
    // #5532: offered by the page button row's « Bloc » picker (useful alone, default settings).
    openable: true,
    // #5256: composes the small blocks, fed by one `bookings` copy (the `bookings-calendar` feed)
    source: 'bookings',
    minWidth: 520,
    // Calendar + list panel; a month grid needs roughly this.
    minHeight: 480,
    sizing: { width: 'fill', height: 'fill' },
    defaultSize: 65,
  },
  // Atomic: JUST the calendar grid (no list/filters), fed by the bookings store (#3652).
  'bookings-calendar-only': {
    id: 'bookings-calendar-only',
    name: 'Calendar (only)',
    description: 'Just the availability calendar grid',
    icon: 'i-lucide-calendar-days',
    component: 'CroutonBookingsLayoutCalendarOnly',
    kind: 'atomic',
    category: 'bookings',
    source: 'bookings',
    minWidth: 460,
    // Fit (#5099, #5154): as tall as the week or month it shows; no layout minimum.
    sizing: { width: 'fill', height: 'hug' },
    defaultSize: 60,
    defaultConfig: { dateTap: 'auto', view: 'month', allowViewSwitch: true },
    configSchema: [
      {
        name: 'dateTap',
        type: 'select',
        label: 'When a date is tapped',
        default: 'auto',
        options: [
          { label: 'Automatic', value: 'auto' },
          { label: 'Scroll the list to it', value: 'list' },
          { label: 'Nothing (view only)', value: 'none' },
          { label: 'Open the new-booking form', value: 'create' },
        ],
      },
      {
        name: 'view',
        type: 'select',
        label: 'Start in',
        default: 'month',
        options: [
          { label: 'Month', value: 'month' },
          { label: 'Week', value: 'week' },
        ],
      },
      { name: 'allowViewSwitch', type: 'boolean', label: 'Let viewers switch', default: true },
    ],
  },
  // Atomic: the bookings list.
  'bookings-list': {
    id: 'bookings-list',
    name: 'Bookings list',
    description: 'Live list of bookings; widget: the next three and a count',
    icon: 'i-lucide-list',
    component: 'CroutonBookingsLayoutList',
    kind: 'atomic',
    category: 'bookings',
    minWidth: 300,
    // Heading + ~3 rows, like any list.
    minHeight: 240,
    sizing: { width: 'fill', height: 'fill' },
    defaultSize: 40,
    // No `source` on purpose (#5264); the page tools join it to the tree's bookings group (#6011).
    joinsStore: 'bookings',
    // #6112: two forms. `full` = today's list; `widget` = the next three and a count.
    // No `defaultConfig`: the field's `default` covers it.
    variants: ['full', 'widget'],
    configSchema: [
      {
        name: 'variant',
        type: 'select',
        label: 'Form',
        default: 'full',
        options: [
          { label: 'Full view', value: 'full' },
          { label: 'Widget', value: 'widget' },
        ],
      },
    ],
  },
  // Atomic: the location picker (drives the shared location filter).
  'bookings-locations': {
    id: 'bookings-locations',
    name: 'Locations',
    description: 'Pick locations to filter by',
    icon: 'i-lucide-map-pin',
    component: 'CroutonBookingsLayoutLocations',
    kind: 'atomic',
    category: 'bookings',
    source: 'bookings',
    minWidth: 220,
    // Fit (#5154): as tall as its location rows.
    sizing: { width: 'fill', height: 'hug' },
    defaultSize: 25,
    // #5256: `look` — not `style` (Vue parses it as CSS) nor `variant` (the renderer sets it).
    // Declared here so the renderer's config sanitizer keeps a saved value.
    defaultConfig: { look: 'list' },
    configSchema: [
      {
        name: 'look',
        type: 'select',
        label: 'Style',
        default: 'list',
        options: [
          { label: 'List', value: 'list' },
          { label: 'Tabs', value: 'tabs' },
        ],
      },
    ],
  },
  // Atomic: the Options block (#5256; was Filters, id kept) — Show cancelled + « Carte ».
  'bookings-filters': {
    id: 'bookings-filters',
    name: 'Options',
    description: 'Show cancelled / Map options',
    icon: 'i-lucide-settings-2',
    component: 'CroutonBookingsLayoutFilters',
    kind: 'atomic',
    category: 'bookings',
    source: 'bookings',
    // The folded ⚙︎ button + padding (block-authoring: minWidth = the narrowest useful form).
    minWidth: 40,
    // Fit height: one row — the buttons, or the ⚙︎.
    sizing: { width: 'fill', height: 'hug' },
    defaultSize: 25,
  },
  // Atomic: the New booking card (#2562) — a day picker, then the form.
  'bookings-create': {
    id: 'bookings-create',
    name: 'New booking',
    description: 'The new-booking form (fed by the bookings store)',
    icon: 'i-lucide-calendar-plus',
    component: 'CroutonBookingsLayoutCreate',
    kind: 'atomic',
    category: 'bookings',
    openable: true,
    source: 'bookings',
    minWidth: 300,
    // Fit height: the day-picker button + heading, or the one-line read-only note.
    sizing: { width: 'fill', height: 'hug' },
    defaultSize: 30,
  },
  // Atomic: the locations on a map (#4948) — a pin tap filters; needs @fyit/crouton-maps.
  'bookings-map': {
    id: 'bookings-map',
    name: 'Map',
    description: 'Locations on a map; tap a pin to filter',
    icon: 'i-lucide-map',
    component: 'CroutonBookingsLayoutMap',
    kind: 'atomic',
    category: 'bookings',
    openable: true,
    source: 'bookings',
    minWidth: 260,
    // Fit (#5154): the map draws at the Panel's own map height.
    sizing: { width: 'fill', height: 'hug' },
    defaultSize: 30,
  },
  // Atomic: a bookings chart (#2604) that follows the store's filters; needs @fyit/crouton-charts.
  'bookings-chart': {
    id: 'bookings-chart',
    name: 'Bookings chart',
    description: 'A bookings chart that follows the filters',
    icon: 'i-lucide-chart-bar',
    component: 'CroutonBookingsLayoutChart',
    kind: 'atomic',
    category: 'bookings',
    openable: true,
    minWidth: 280,
    // Fit (#5154): title + a 300px chart.
    sizing: { width: 'fill', height: 'hug' },
    defaultSize: 30,
    // No `source` (#5264); the page tools join it to the tree's bookings group (#6011).
    joinsStore: 'bookings',
    defaultConfig: { preset: 'bookings:by-date' },
    configSchema: [
      {
        name: 'preset',
        type: 'select',
        label: 'Chart',
        default: 'bookings:by-date',
        options: [
          { label: 'Bookings by Date', value: 'bookings:by-date' },
          { label: 'Bookings by Location', value: 'bookings:by-location' },
          { label: 'Bookings by Status', value: 'bookings:by-status' },
          { label: 'Bookings by Slot', value: 'bookings:by-slot' },
          { label: 'Bookings by Group', value: 'bookings:by-group' },
        ],
      },
    ],
  },
}

const bookingBlockDefinition: CroutonBlockDefinition = {
  type: 'bookingBlock',
  name: 'bookings.blocks.booking.name',
  description: 'bookings.blocks.booking.description',
  icon: 'i-lucide-calendar-check',
  category: 'customer',
  clientOnly: true,
  defaultAttrs: {
    title: '',
    emptyMessage: '',
    loggedOut: 'prompt',
    scope: 'personal'
  },
  components: {
    editorView: 'CroutonBookingsBlocksBookingBlockView',
    renderer: 'CroutonBookingsBlocksBookingBlockRender'
  },
  schema: [
    {
      name: 'title',
      type: 'text',
      label: 'bookings.blocks.booking.fields.title.label',
      description: 'bookings.blocks.booking.fields.title.description'
    },
    {
      name: 'emptyMessage',
      type: 'text',
      label: 'bookings.blocks.booking.fields.emptyMessage.label',
      description: 'bookings.blocks.booking.fields.emptyMessage.description'
    },
    {
      // Who sees the block at all is the generic Visibility panel; this only
      // decides what a logged-out visitor gets — booking needs an account (#2263)
      name: 'loggedOut',
      type: 'select',
      label: 'bookings.blocks.booking.fields.loggedOut.label',
      description: 'bookings.blocks.booking.fields.loggedOut.description',
      options: [
        { label: 'bookings.blocks.booking.fields.loggedOut.options.prompt', value: 'prompt' },
        { label: 'bookings.blocks.booking.fields.loggedOut.options.hide', value: 'hide' }
      ]
    },
    {
      name: 'scope',
      type: 'select',
      label: 'bookings.blocks.booking.fields.scope.label',
      description: 'bookings.blocks.booking.fields.scope.description',
      options: [
        { label: 'bookings.blocks.booking.fields.scope.options.personal', value: 'personal' },
        { label: 'bookings.blocks.booking.fields.scope.options.team', value: 'team' }
      ]
    }
  ],
  tiptap: {
    parseHTMLTag: 'div[data-type="booking-block"]',
    attributes: {
      title: { default: '' },
      emptyMessage: { default: '' },
      loggedOut: { default: 'prompt' },
      scope: { default: 'personal' }
    }
  }
}

// Sidebar label = the title key this package already ships for the collection
const withNavLabel = <T extends object>(config: T, labelKey: string, singularKey?: string) => ({
  ...config,
  adminNav: { label: labelKey },
  // #4768: translated singular name for form titles + the save button
  ...(singularKey ? { labelSingular: singularKey } : {})
})

export default defineAppConfig({
  // Actions this package guards (#4104) — see crouton-auth CLAUDE.md "Permissions (actions)".
  croutonActions: {
    'bookings:create': { label: 'permissions.bookingsCreate' },
    'bookings:manage': { label: 'permissions.bookingsManage' }
  },

  croutonCollections: {
    bookingsBookings: withNavLabel(bookingsBookingsConfig, 'bookings.collections.bookings.title', 'bookings.collections.bookings.singular'),
    bookingsLocations: withNavLabel(bookingsLocationsConfig, 'bookings.collections.locations.title', 'bookings.collections.locations.singular'),
    bookingsSettings: withNavLabel(bookingsSettingsConfig, 'bookings.collections.settings.title', 'bookings.collections.settings.singular'),
    bookingsEmailtemplates: withNavLabel(bookingsEmailtemplatesConfig, 'bookings.collections.emailtemplates.title', 'bookings.collections.emailtemplates.singular'),
    bookingsEmaillogs: withNavLabel(bookingsEmaillogsConfig, 'bookings.collections.emaillogs.title')
  },
  // App auto-discovery registration for crouton-bookings
  croutonApps: {
    bookings: {
      id: 'bookings',
      name: 'bookings.title',
      icon: 'i-lucide-calendar',
      // User-facing routes (appear in /dashboard/[team]/ sidebar)
      dashboardRoutes: [
        {
          path: '/bookings',
          label: 'bookings.myBookings.title',
          icon: 'i-lucide-calendar'
        }
      ],
      // Admin routes (appear in /admin/[team]/ sidebar)
      // These appear as sub-items under the "Bookings" section
      adminRoutes: [
        {
          path: '/bookings',
          label: 'bookings.admin.overview',
          icon: 'i-lucide-calendar'
        },
        {
          path: '/bookings/locations',
          label: 'bookings.admin.locations',
          icon: 'i-lucide-map-pin'
        },
        {
          path: '/bookings/settings',
          label: 'bookings.admin.settings',
          icon: 'i-lucide-settings'
        },
        {
          path: '/bookings/email-templates',
          label: 'bookings.settings.emailTemplates',
          icon: 'i-lucide-mail'
        },
        {
          path: '/bookings/email-logs',
          label: 'bookings.settings.emailLogs',
          icon: 'i-lucide-file-text'
        }
      ],
      // Settings routes - empty (booking settings are under /bookings/ not /settings/)
      settingsRoutes: [],

      // API route prefixes for devtools operation tracking
      apiRoutes: ['/api/crouton-bookings/'],

      // Page types for CMS integration
      // These appear when creating pages in /admin/[team]/pages
      pageTypes: [
        {
          id: 'booking',
          name: 'bookings.pageTypes.booking.name',
          description: 'bookings.pageTypes.booking.description',
          icon: 'i-lucide-calendar',
          component: 'CroutonBookingsPanel',
          category: 'customer',
          preferredLayout: 'full-height'
        }
      ]
    }
  },
  croutonBlocks: {
    bookingBlock: bookingBlockDefinition
  },
  croutonLayoutBlocks
})
