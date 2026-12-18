import { describe, it, expect } from 'vitest'
import { generateComposable } from '../../../lib/generators/composable.ts'
import { basicComposableData } from '../../fixtures/sample-data.mjs'

// #4449 — the generated collection config carries `references: { field: collectionKey }`
// for each app refTarget, so CollectionBinderRenderer can fetch referenced items.
function data(fields: any[], extra: Record<string, any> = {}) {
  return {
    ...basicComposableData,
    singular: 'article',
    plural: 'articles',
    pascalCase: 'Article',
    pascalCasePlural: 'Articles',
    layer: 'main',
    layerPascalCase: 'Main',
    layerCamelCase: 'main',
    fields,
    ...extra,
  }
}

describe('generateComposable references (#4449)', () => {
  it('emits references for an app refTarget', () => {
    const out = generateComposable(data([
      { name: 'title', type: 'string', meta: {} },
      { name: 'topic', type: 'string', refTarget: 'topics', meta: {} },
    ]), {})
    expect(out).toContain('references: {')
    expect(out).toContain("topic: 'mainTopics'")
  })

  it('emits no references when no field has a refTarget', () => {
    const out = generateComposable(data([{ name: 'title', type: 'string', meta: {} }]), {})
    expect(out).not.toContain('references:')
  })

  it('skips asset, adapter-scoped and `:`-prefixed targets', () => {
    const out = generateComposable(data([
      { name: 'imageId', type: 'string', refTarget: 'assets', meta: {} },
      { name: 'memberId', type: 'string', refTarget: 'members', refScope: 'adapter', meta: {} },
      { name: 'ownerId', type: 'string', refTarget: ':users', meta: {} },
    ], { detected: { assetFields: [{ name: 'imageId', refTarget: 'assets' }] } }), {})
    expect(out).not.toContain('references:')
  })

  it('resolves a cross-layer target through collectionLayerMap', () => {
    const out = generateComposable(data([
      { name: 'topic', type: 'string', refTarget: 'topics', meta: {} },
      { name: 'imageId', type: 'string', refTarget: 'assets', meta: {} },
    ], {
      collectionLayerMap: new Map([['topics', 'shared']]),
      detected: { assetFields: [{ name: 'imageId' }] },
    }), {})
    expect(out).toContain("topic: 'sharedTopics'")
    expect(out).not.toContain('imageId:')
  })
})
