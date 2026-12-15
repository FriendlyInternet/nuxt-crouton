export default {
  // Which crouton packages this app uses is decided by `extends` in nuxt.config.ts
  // (#2286). A package's prompted configuration lands under `features.<alias>`.
  features: {
    pages: true
  },

  // Four languages (#4445). The packages ship interface texts only for en/fr/nl,
  // so es/it are the "language with no package texts" case for epic #4428.
  locales: ['en', 'fr', 'es', 'it'],
  defaultLocale: 'en',

  // Test site for the binder page fixes (#4428): topics, and articles grouped by topic.
  collections: [
    { name: 'topics', fieldsFile: './schemas/topics.json' },
    { name: 'articles', fieldsFile: './schemas/articles.json' }
  ],

  targets: [
    { layer: 'main', collections: ['topics', 'articles'] }
  ],

  dialect: 'sqlite'
}
