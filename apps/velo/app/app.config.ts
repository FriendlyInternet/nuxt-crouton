import { translationsUiConfig } from '@fyit/crouton-i18n/app/composables/useTranslationsUi'

export default defineAppConfig({
  croutonCollections: {
    translationsUi: translationsUiConfig,
  },
  // "Assistants IA" in the admin side menu → /admin/<team>/assistants (#4098)
  croutonApps: {
    assistants: {
      id: 'assistants',
      name: 'assistants.title',
      icon: 'i-lucide-bot',
      adminRoutes: [
        { path: '/assistants', label: 'assistants.title', icon: 'i-lucide-bot' }
      ]
    }
  },
  // Test block: today's date in large type (#5724). Merged with the layers' blocks.
  croutonLayoutBlocks: {
    'today-date': {
      id: 'today-date',
      name: "Today's date",
      description: "Today's date in large type",
      icon: 'i-lucide-calendar-days',
      component: 'VeloTodayDate',
      kind: 'atomic',
      minWidth: 200,
      sizing: { width: 'fill', height: 'fill' }
    }
  }
})
