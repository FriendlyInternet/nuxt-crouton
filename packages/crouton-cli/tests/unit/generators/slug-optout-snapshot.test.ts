// #5346 — the rule: a collection WITHOUT an opted-in translatable `slug` generates byte-for-byte
// what it generated before the find-by-slug lookup existed. These snapshots were recorded on the
// unchanged generator (65a75f2) before any slug code was added; they must never need an update.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { generateQueries } from '../../../lib/generators/database-queries.ts'
import { generatePostEndpoint, generatePatchEndpoint } from '../../../lib/generators/api-endpoints.ts'
import { generateQueryRegistry } from '../../../lib/generators/query-registry.ts'
import { apiEndpointData, withComponent } from '../../fixtures/sample-data.mjs'

beforeAll(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2025-01-01'))
})

afterAll(() => {
  vi.useRealTimers()
})

// A translatable collection with no slug field
const translatableConfig: any = {
  locales: ['en', 'fr'],
  translations: { collections: { products: ['name', 'description'] } },
}

// The crouton-sales events shape: a plain (not translatable) slug that is required + unique
const salesEventsData = {
  ...apiEndpointData,
  singular: 'event',
  plural: 'events',
  camelCase: 'event',
  camelCasePlural: 'events',
  pascalCase: 'Event',
  pascalCasePlural: 'Events',
  layer: 'sales',
  layerPascalCase: 'Sales',
  layerCamelCase: 'sales',
  fields: withComponent([
    { name: 'title', type: 'string', meta: { required: true } },
    { name: 'slug', type: 'string', meta: { required: true, unique: true } },
  ]),
  fieldsSchema: `title: z.string().min(1, 'title is required'),\n  slug: z.string().min(1, 'slug is required')`,
}

const registryInfo = {
  layer: 'shop',
  collection: 'products',
  collectionKey: 'shopProducts',
  prefixedPascalCasePlural: 'ShopProducts',
  importPath: '~~/layers/shop/collections/products/server/database/queries',
}

describe('no opted-in slug → output unchanged (#5346 rule)', () => {
  it('translatable collection without a slug: queries', () => {
    expect(generateQueries({ ...apiEndpointData, camelCasePlural: 'products' }, translatableConfig)).toMatchSnapshot()
  })

  it('translatable collection without a slug: POST', () => {
    expect(generatePostEndpoint(apiEndpointData, translatableConfig)).toMatchSnapshot()
  })

  it('translatable collection without a slug: PATCH', () => {
    expect(generatePatchEndpoint(apiEndpointData, translatableConfig)).toMatchSnapshot()
  })

  it('registry (with a collection, incl. its type)', () => {
    expect(generateQueryRegistry([registryInfo] as any)).toMatchSnapshot()
  })

  it('registry (empty branch)', () => {
    expect(generateQueryRegistry([])).toMatchSnapshot()
  })

  it('non-translatable required+unique slug (sales events shape): queries', () => {
    expect(generateQueries(salesEventsData, null)).toMatchSnapshot()
  })

  it('non-translatable required+unique slug (sales events shape): POST', () => {
    expect(generatePostEndpoint(salesEventsData, null)).toMatchSnapshot()
  })
})
