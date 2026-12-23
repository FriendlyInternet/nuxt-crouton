// #5578 — the rule: no generated server file uses a Nuxt server helper without importing it
// from `nuxt/server`, and none imports from `nitropack` or `h3`. Runs over the real generator
// output (all six endpoint templates, plus the queries of a collection with a person field).
import { describe, it, expect } from 'vitest'
import {
  generateGetEndpoint,
  generatePostEndpoint,
  generatePatchEndpoint,
  generateDeleteEndpoint,
  generateMoveEndpoint,
  generateReorderEndpoint
} from '../../../lib/generators/api-endpoints.ts'
import { generateQueries } from '../../../lib/generators/database-queries.ts'
import { SERVER_HELPERS } from '../../../lib/utils/server-imports.ts'
import { apiWithHierarchyData, apiEndpointData, formComponentData, minimalConfig, withComponent } from '../../fixtures/sample-data.mjs'

const person = { name: 'assigneeId', type: 'string', refTarget: 'users', refScope: 'external', meta: {} }
const nameField = { name: 'name', type: 'string', meta: { required: true } }
const personData = {
  ...formComponentData,
  ...apiEndpointData,
  singular: 'task',
  plural: 'tasks',
  camelCase: 'task',
  camelCasePlural: 'tasks',
  pascalCase: 'Task',
  pascalCasePlural: 'Tasks',
  layer: 'main',
  layerPascalCase: 'Main',
  layerCamelCase: 'main',
  collectionLayerMap: new Map(),
  fields: withComponent([nameField, person])
}

const cfg: Record<string, unknown> = minimalConfig
const files: Record<string, string> = {
  GET: generateGetEndpoint(apiWithHierarchyData, cfg),
  POST: generatePostEndpoint(apiWithHierarchyData, cfg),
  PATCH: generatePatchEndpoint(apiWithHierarchyData, cfg),
  DELETE: generateDeleteEndpoint(apiWithHierarchyData, cfg),
  move: generateMoveEndpoint(apiWithHierarchyData, cfg),
  reorder: generateReorderEndpoint(apiWithHierarchyData, cfg),
  queries: generateQueries(personData, null, 'main', new Map(), new Map())
}

function importedFromNuxtServer(code: string): string[] {
  const m = code.match(/^import \{ ([^}]+) \} from 'nuxt\/server'$/m)
  return m ? m[1].split(',').map(s => s.trim()) : []
}

describe('generated server code imports its helpers from nuxt/server (#5578)', () => {
  for (const [name, code] of Object.entries(files)) {
    it(`${name}: every called helper is imported, nothing from nitropack or h3`, () => {
      const called = SERVER_HELPERS.filter(h => new RegExp(`\\b${h}\\s*[(<]`).test(code))
      expect(called.length, `${name} calls no server helper`).toBeGreaterThan(0)
      expect(importedFromNuxtServer(code)).toEqual(called)
      expect(code).not.toContain('nitropack')
      expect(code).not.toContain(`'h3'`)
    })
  }

  it('the queries of a person-field collection import createError', () => {
    expect(importedFromNuxtServer(files.queries)).toContain('createError')
  })

  it('PATCH, DELETE and move decode the route params', () => {
    for (const name of ['PATCH', 'DELETE', 'move']) {
      expect(files[name], name).toContain('getRouterParams(event, { decode: true })')
    }
  })

  it('the activity hook goes through useServerHooks', () => {
    for (const name of ['POST', 'PATCH', 'DELETE']) {
      expect(files[name], name).toContain(`useServerHooks().callHook('crouton:activity'`)
    }
  })
})
