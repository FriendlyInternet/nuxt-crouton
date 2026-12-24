<script setup lang="ts">
/**
 * One registered layout block by itself at a fixed address (#5686), so a block can be
 * looked at before it is placed on any page.
 *
 * Rule: this route draws one registered block through the page renderer, only for someone
 * who may edit pages, and itself never reads or writes a stored page or layout. The page
 * is built in memory (`buildBlockPreviewPage`); an unknown block id is a 404.
 */
import { buildBlockPreviewPage } from '../../../../utils/block-preview'

definePageMeta({
  layout: 'public',
  middleware: ['auth', 'can'],
  can: 'pages:edit'
})

useSeoMeta({ robots: 'noindex, nofollow' })

const route = useRoute()
const blockId = String(route.params.blockId ?? '')
const appConfig = useAppConfig() as { croutonLayoutBlocks?: Record<string, unknown> }
const page = buildBlockPreviewPage(blockId, appConfig.croutonLayoutBlocks ?? {})

if (!page) throw createError({ status: 404, statusText: 'Not found', fatal: true })
</script>

<template>
  <div>
    <CroutonPagesRenderer :page="(page as any)" />
  </div>
</template>
