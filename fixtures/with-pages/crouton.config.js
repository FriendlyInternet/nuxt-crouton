export default {
  features: {
    pages: true
  },

  // e2e fixture: one simple collection to exercise list + CRUD alongside the pages package
  collections: [
    { name: 'items', fieldsFile: './schemas/items.json' },
    // #4421: translatable title/description for the binder item SEO e2e
    { name: 'articles', fieldsFile: './schemas/articles.json' }
  ],

  targets: [
    { layer: 'main', collections: ['items', 'articles'] }
  ],

  dialect: 'sqlite'
}
