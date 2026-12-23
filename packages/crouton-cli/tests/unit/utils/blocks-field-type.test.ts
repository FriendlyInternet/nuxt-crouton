// #4440 — `"type": "blocks"` is a real field type declared by crouton-pages: a TEXT
// column edited with the pages block editor, and a preview cell (never raw JSON) in
// the generated list. Manifests are passed by hand, as rich-text-field-type.test.ts does.
import { describe, it, expect } from 'vitest'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import coreManifest from '../../../../crouton-core/crouton.manifest.ts'
import editorManifest from '../../../../crouton-editor/crouton.manifest.ts'
import pagesManifest, { generatorContribution } from '../../../../crouton-pages/crouton.manifest.ts'
import { getTypeMapping } from '../../../lib/utils/manifest-loader.ts'
import { loadFields } from '../../../lib/utils/load-fields.ts'
import { generateFormComponent, buildTranslationField } from '../../../lib/generators/form-component.ts'

async function load(typeMapping: Record<string, any>, schema: Record<string, any> = { body: { type: 'blocks' } }) {
  const dir = await mkdtemp(join(tmpdir(), 'crouton-blocks-'))
  const p = join(dir, 'schema.json')
  await writeFile(p, JSON.stringify(schema))
  try {
    return await loadFields(p, typeMapping)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const formData = (fields: any[]) => ({ singular: 'article', plural: 'articles', pascalCase: 'Article', pascalCasePlural: 'Articles', camelCase: 'article', camelCasePlural: 'articles', layer: 'test', layerPascalCase: 'Test', layerCamelCase: 'test', fields }) as any

describe('blocks field type (pages manifest, #4440)', () => {
  // covers: T1
  it('loads as a text column edited with CroutonPagesEditorBlockEditor when crouton-pages is extended', async () => {
    const mapping = getTypeMapping([coreManifest as any, editorManifest as any, pagesManifest as any])
    const [body] = await load(mapping)
    expect(body.type).toBe('blocks')
    expect(body.zod).toBe('z.string()')
    expect(body.component).toBe('CroutonPagesEditorBlockEditor')
    expect(body.translatableType).toBe(true)
    expect(mapping.blocks.db).toBe('TEXT')
    expect(mapping.blocks.sqlite).toEqual(mapping.text.sqlite)
  })

  // covers: T1
  it('is rejected as an unknown type without crouton-pages', async () => {
    await expect(load(getTypeMapping([coreManifest as any]))).rejects.toThrow(/Field "body" has unknown type "blocks"/)
    await expect(load(getTypeMapping([coreManifest as any, editorManifest as any]))).rejects.toThrow(/Field "body" has unknown type "blocks"/)
  })

  // covers: T2
  it('puts the block editor in the generated form for a plain blocks field', async () => {
    const mapping = getTypeMapping([coreManifest as any, editorManifest as any, pagesManifest as any])
    const fields = await load(mapping)
    const out = generateFormComponent(formData(fields), {} as any)
    expect(out).toContain('<CroutonPagesEditorBlockEditor')
  })

  // covers: T2
  it('maps a translatable blocks field to the block editor in CroutonI18nInput', async () => {
    const mapping = getTypeMapping([coreManifest as any, editorManifest as any, pagesManifest as any])
    const fields = await load(mapping, { body: { type: 'blocks', meta: { translatable: true } } })
    const out = buildTranslationField(true, ['body'], fields, 'articles')
    expect(out).toContain('body: \'CroutonPagesEditorBlockEditor\'')
  })
})

describe('pages generatorContribution.enhanceList — the admin list cell (#4440)', () => {
  const ctx = (fields: any[], translatableFieldNames?: unknown) => ({
    fields,
    collectionConfig: translatableFieldNames === undefined ? null : { translatableFieldNames },
    detected: { editorFields: [] } as any,
  })

  // covers: T6
  it('gives a blocks field a thumbnail preview cell, read with t() when translatable', () => {
    const out = generatorContribution.enhanceList!(ctx([{ name: 'title', type: 'string' }, { name: 'body', type: 'blocks' }], ['title', 'body']))
    const cell = out!.cellTemplates!.body!
    expect(cell).toContain('<template #body-cell="{ row }">')
    expect(cell).toContain('<CroutonEditorPreview v-if="t(row.original, \'body\')" :content="t(row.original, \'body\')" mode="thumbnail" />')
    expect(Object.keys(out!.cellTemplates!)).toEqual(['body'])
    // Never interpolates the raw value as text
    expect(cell).not.toMatch(/\{\{/)
  })

  // covers: T6
  it('reads the column directly when the field is not translated', () => {
    const out = generatorContribution.enhanceList!(ctx([{ name: 'body', type: 'blocks' }]))
    expect(out!.cellTemplates!.body).toContain('<CroutonEditorPreview v-if="row.original.body" :content="row.original.body" mode="thumbnail" />')
  })

  // covers: T6
  it('adds nothing for a collection without blocks fields', () => {
    expect(generatorContribution.enhanceList!(ctx([{ name: 'title', type: 'string' }], ['title']))).toBeNull()
  })
})
