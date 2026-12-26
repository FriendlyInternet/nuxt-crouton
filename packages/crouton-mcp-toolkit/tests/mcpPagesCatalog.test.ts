/**
 * #4606 — `list_page_options`: the site's page types and editor blocks, each with
 * name, description and fields, read from the real registries:
 *
 * - page types from crouton-pages' real app.config (`croutonApps.pages.pageTypes`)
 *   with its real English strings (`i18n/locales/en.json`, read the way module.ts
 *   reads every layer);
 * - core blocks from crouton-pages' real `blockRegistry`, reached through the real
 *   virtual-module source module.ts registers (written to a temp file and imported);
 * - a package block from `croutonBlocks`.
 *
 * Then the acceptance case: a block the tool lists (the image block's `example`,
 * attrs filled in) goes into `create_page` and `edit_page` as-is, and comes back
 * out of the real TipTap ⇄ Yjs converter the live editor uses with its attrs.
 */
import { describe, it, expect, vi } from 'vitest'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import * as Y from 'yjs'
import { listPageOptionsTool, createPageTool, editPageTool, readPageTool, type PagesToolDeps } from '../server/mcp-pages/lib/tools'
import { buildPageCatalog, catalogEditorBlocks, catalogPageTypes, type CatalogEditorBlock, type PageCatalog } from '../server/mcp-pages/lib/page-catalog'
import { registeredPageTypes } from '../server/mcp-pages/lib/page-types'
import { layerRootOf, pageCatalogVirtualSource, pageTypeMessages, readLayerLocaleFiles } from '../lib/pages-handler'

const pagesRoot = resolve(__dirname, '../../crouton-pages')
const toolkitRoot = resolve(__dirname, '..')

vi.hoisted(() => {
  (globalThis as Record<string, unknown>).defineAppConfig = (c: unknown) => c
})

/** crouton-pages' real app config. */
async function pagesAppConfig() {
  return (await import('../../crouton-pages/app/app.config')).default as any
}

/** The real virtual module source for the real crouton-pages layer, imported from a temp file. */
async function virtualModule() {
  const roots = [toolkitRoot, pagesRoot]
  const source = pageCatalogVirtualSource(layerRootOf(roots, '@fyit/crouton-pages'), pageTypeMessages(readLayerLocaleFiles(roots, 'en')))
  const file = join(mkdtempSync(join(tmpdir(), 'page-catalog-')), 'virtual.ts')
  writeFileSync(file, source)
  return await import(/* @vite-ignore */ file) as { coreBlocks: Record<string, any>, pageTypeMessages: Record<string, string> }
}

const chartBlock = {
  type: 'chartBlock',
  name: 'Chart',
  description: 'A chart from a collection',
  icon: 'i-lucide-chart-bar',
  category: 'data',
  defaultAttrs: { preset: '', height: 300 },
  schema: [{ name: 'preset', type: 'chart-preset', label: 'Preset', required: true }, { name: 'height', type: 'text', label: 'Height' }]
}

async function realCatalog(): Promise<{ catalog: PageCatalog, config: any }> {
  const mod = await virtualModule()
  const config = { ...(await pagesAppConfig()), croutonBlocks: { chartBlock } }
  return { catalog: buildPageCatalog(config, mod.coreBlocks, mod.pageTypeMessages), config }
}

const ctxA = { userId: 'user_1', tokenId: 'tok1' }

function makeDeps(catalog: PageCatalog, pageTypes: string[]) {
  const rooms = new Map<string, Y.Doc>()
  const created: any[] = []
  const deps: PagesToolDeps = {
    teams: {
      findTeam: vi.fn(async (x: string) => (x === 'team-a' || x === 'team_A') ? { id: 'team_A', slug: 'team-a', name: 'Team A' } : null),
      canEditPages: vi.fn(async (teamId: string) => teamId === 'team_A'),
      listUserTeams: vi.fn(async () => [])
    },
    pages: {
      listTeamPagesForMcp: vi.fn(async () => []),
      getStoredPageContentForMcp: vi.fn(async (teamId: string, pageId: string, locale: string) => {
        const p = created.find(c => c.id === pageId && c.teamId === teamId)
        return p ? { id: p.id, locale, content: { type: 'doc', content: p.input.blocks ?? [] } } : null
      }),
      createPageForMcp: vi.fn(async (teamId: string, _userId: string, input: any) => {
        const id = `new${created.length + 1}`
        created.push({ id, teamId, input })
        return { data: { pageId: id }, error: null }
      })
    },
    room: {
      readCollabRoomDoc: vi.fn(async (r: any) => ({ doc: rooms.get(r.roomId) ?? null, error: null })),
      updateCollabRoomDoc: vi.fn(async (r: any, mutate: (d: Y.Doc) => void) => {
        if (!rooms.has(r.roomId)) rooms.set(r.roomId, new Y.Doc())
        const doc = rooms.get(r.roomId)!
        mutate(doc)
        return { doc, error: null }
      })
    },
    registry: {},
    checkLayout: () => ({ ok: false, errors: ['unused'], warnings: [], notes: [] }),
    defaultLocale: 'en',
    pageTypes,
    catalog
  }
  return { deps, created, rooms }
}

const block = (catalog: PageCatalog, type: string) => catalog.blocks.find(b => b.type === type) as CatalogEditorBlock

describe('page catalog (#4606)', () => {
  it('lists crouton-pages\' page types with their English name and description, and ids create_page accepts', async () => {
    const { catalog, config } = await realCatalog()
    const regular = catalog.pageTypes.find(pt => pt.id === 'pages:regular')
    expect(regular).toMatchObject({ name: 'Regular Page', icon: 'i-lucide-file-text', fields: [] })
    expect(regular!.description).toMatch(/block editor/)
    expect(catalog.pageTypes.map(pt => pt.id)).toEqual(registeredPageTypes(config))
    for (const pt of catalog.pageTypes) {
      expect(pt.name, pt.id).not.toMatch(/\.pageTypes\./)
      expect(pt.description, pt.id).not.toBe('')
    }
  })

  it('a publishable collection adds its detail page type; config fields come from configSchema', () => {
    const types = catalogPageTypes({
      croutonApps: { bookings: { id: 'bookings', pageTypes: [{ id: 'booking', name: 'Booking', description: 'Book a slot', configSchema: [{ name: 'locationId', type: 'reference', label: 'Location', required: true }] }] } },
      croutonCollections: { shopBikes: { publishable: true, layer: 'shop' }, notes: {} }
    })
    expect(types).toEqual([
      { id: 'bookings:booking', name: 'Booking', description: 'Book a slot', fields: [{ name: 'locationId', type: 'reference', label: 'Location', required: true }] },
      { id: 'shop:shopBikes-detail', name: 'shopBikes detail', description: 'Shows one published item of the shopBikes collection', fields: [] }
    ])
  })

  it('lists text nodes, every crouton-pages core block and the package blocks, each with name, description, fields and an example', async () => {
    const { catalog } = await realCatalog()
    const { blockRegistry } = await import('../../crouton-pages/app/utils/block-registry')
    const types = catalog.blocks.map(b => b.type)
    expect(types).toEqual(expect.arrayContaining(['paragraph', 'heading', ...Object.keys(blockRegistry), 'chartBlock']))
    for (const b of catalog.blocks) {
      expect(b.name, b.type).toBeTruthy()
      expect(b.description, b.type).toBeTruthy()
      expect(Array.isArray(b.fields), b.type).toBe(true)
      expect(b.example.type, b.type).toBe(b.type)
    }
    expect(block(catalog, 'imageBlock')).toMatchObject({
      source: 'pages',
      fields: expect.arrayContaining([{ name: 'src', type: 'image', label: 'Image', required: true }, expect.objectContaining({ name: 'width', options: ['full', 'large', 'medium', 'small'] })]),
      example: { type: 'imageBlock', attrs: { src: '', alt: '', caption: '', width: 'full' } }
    })
    expect(block(catalog, 'embedBlock').source).toBe('pages')
    expect(block(catalog, 'chartBlock')).toMatchObject({ source: 'package', example: { type: 'chartBlock', attrs: { preset: '', height: 300 } } })
    expect(block(catalog, 'paneBlock').useTool).toBe('add_layout')
  })

  it('lists only what the site has: no crouton-pages layer → no core blocks; no package block → none listed', () => {
    expect(pageCatalogVirtualSource(null, {})).toContain('export const coreBlocks = {}')
    const types = catalogEditorBlocks({}, {}).map(b => b.source)
    expect(new Set(types)).toEqual(new Set(['text']))
  })

  it('a package block cannot shadow a core block of the same type', () => {
    const blocks = catalogEditorBlocks({ imageBlock: { type: 'imageBlock', name: 'Image', description: 'core' } }, { x: { type: 'imageBlock', name: 'Other', description: 'addon' } })
    expect(blocks.filter(b => b.type === 'imageBlock')).toEqual([expect.objectContaining({ description: 'core', source: 'pages' })])
  })

  it('page-type strings: the first layer (the app) wins a key; only pageTypes keys are kept', () => {
    expect(pageTypeMessages([
      { pages: { pageTypes: { regular: { name: 'Mine' } } }, other: { title: 'x' } },
      { pages: { pageTypes: { regular: { name: 'Regular Page', description: 'd' } } } }
    ])).toEqual({ 'pages.pageTypes.regular.name': 'Mine', 'pages.pageTypes.regular.description': 'd' })
  })
})

describe('list_page_options tool (#4606)', () => {
  it('without access it is refused', async () => {
    const { catalog } = await realCatalog()
    const res = listPageOptionsTool(undefined, makeDeps(catalog, []).deps)
    expect(res.isError).toBe(true)
    expect(res.content[0]!.text).toMatch(/Pas accès/)
  })

  it('with access it returns the page types and blocks', async () => {
    const { catalog } = await realCatalog()
    const res = listPageOptionsTool(ctxA, makeDeps(catalog, []).deps)
    expect(res.isError).toBeUndefined()
    const out = JSON.parse(res.content[0]!.text)
    expect(out.pageTypes).toEqual(catalog.pageTypes)
    expect(out.blocks).toEqual(catalog.blocks)
  })

  it('a listed block (image) and a listed page type go into create_page as-is, and the image comes back from the live editor', async () => {
    const { catalog, config } = await realCatalog()
    const { deps, created } = makeDeps(catalog, registeredPageTypes(config))
    const listed = JSON.parse(listPageOptionsTool(ctxA, deps).content[0]!.text) as PageCatalog
    const image = listed.blocks.find(b => b.type === 'imageBlock')!
    const node = { ...image.example, attrs: { ...(image.example.attrs as object), src: 'https://example.com/a.jpg', alt: 'A bike' } }
    const pageType = listed.pageTypes.find(pt => pt.id === 'pages:regular')!.id

    const res = await createPageTool(ctxA, { team: 'team-a', locale: 'en', title: 'Bikes', slug: 'bikes', pageType, blocks: [node] }, deps)
    expect(res.isError).toBeUndefined()
    expect(created[0].input.blocks).toEqual([node])
    expect(created[0].input.pageType).toBe('pages:regular')

    // The open editor: the stored page seeds the live doc, then a second listed block is inserted
    const embed = listed.blocks.find(b => b.type === 'embedBlock')!
    const edit = await editPageTool(ctxA, { team: 'team-a', pageId: 'new1', locale: 'en', action: 'insert', index: 1, blocks: [embed.example] }, deps)
    expect(edit.isError).toBeUndefined()
    const read = JSON.parse((await readPageTool(ctxA, { team: 'team-a', pageId: 'new1', locale: 'en' }, deps)).content[0]!.text)
    expect(read.source).toBe('live')
    expect(read.doc.content[0]).toMatchObject({ type: 'imageBlock', attrs: { src: 'https://example.com/a.jpg', alt: 'A bike', width: 'full' } })
    expect(read.doc.content[1].type).toBe('embedBlock')
  })
})
