import { describe, it, expect, beforeAll } from 'vitest'
import { handleInitSchema, initSchemaInputSchema } from '../src/tools/init-schema.js'
import { validateField } from '../../crouton-cli/lib/utils/load-fields.ts'
import { validateRefTargets } from '../../crouton-cli/lib/utils/validate-ref-targets.ts'
import { discoverManifests, getTypeMapping } from '../../crouton-cli/lib/utils/manifest-loader.ts'

// Every init_schema starter must be a schema the generator itself accepts (#5509).
// The template list comes from the tool's own zod enum, so a new template is checked automatically.
const templates = initSchemaInputSchema.template.options as readonly string[]

let types: Set<string>

beforeAll(async () => {
  types = new Set(Object.keys(getTypeMapping(await discoverManifests())))
})

describe('init_schema starters pass the generator (#5509)', () => {
  // covers: T1
  it.each(templates)('"%s" passes the CLI validateField with the real field types', (template) => {
    expect(types.size).toBeGreaterThan(0)
    const { schema } = handleInitSchema({ template })
    expect(Object.keys(schema).length).toBeGreaterThan(0)
    for (const [name, def] of Object.entries(schema)) {
      expect(() => validateField(name, def as Record<string, any>, types)).not.toThrow()
    }
  })

  // covers: T2
  it.each(templates)('"%s" passes validateRefTargets with only categories known', (template) => {
    const { schema } = handleInitSchema({ template })
    const fields = Object.entries(schema).map(([name, d]) => ({ name, ...(d as Record<string, any>) }))
    expect(() => validateRefTargets(fields, new Set(['categories', 'category']), template)).not.toThrow()
  })

  // covers: T2
  it('tasks checklist items are declared the way the repeater generator reads them', () => {
    const { schema } = handleInitSchema({ template: 'tasks' })
    const properties = schema.checklist?.meta?.properties
    expect(properties).toBeTruthy()
    expect(properties.item.required).toBe(true)
    for (const prop of Object.values(properties) as Record<string, unknown>[]) {
      expect(prop).not.toHaveProperty('default')
    }
  })
})
