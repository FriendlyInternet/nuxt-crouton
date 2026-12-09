<script setup lang="ts">
/**
 * BoardStoreScope (#2599, owner option B on PR #5046) — the builder's store scope
 * that updates IN PLACE as the page is edited.
 *
 * The package's `CroutonLayoutStoreScope` reads its list once and is re-mounted
 * (`:key`) when the list changes, which throws away every copy — so adding a block
 * to the page emptied the cart. This one watches `stores` instead:
 * - a new source gets a new copy,
 * - a source that is gone has its copy stopped (its watchers and fetches end),
 * - every source that stays keeps its copy, so the items already in the cart stay.
 *
 * It provides the same scope the package's renderer and leaf binding read
 * (`LAYOUT_STORE_SCOPE_KEY`), as a reactive Map so blocks pick up copies added later.
 * Use it with NO `:key`. Moving it into crouton-layout is a later ticket.
 */
import { effectScope, onScopeDispose, provide, shallowReactive, useId, watch, type EffectScope } from 'vue'
import type { CroutonLayoutStoreDefinition, LayoutStoreEntry } from '@fyit/crouton-core/app/types/layout'
// `LAYOUT_STORE_SCOPE_KEY` and `layoutStoreId` are auto-imported from crouton-layout's
// `composables/useLayoutStoreScope` (that path is not in the package's exports).

type LayoutStoreScope = Map<string, { def: CroutonLayoutStoreDefinition, store: unknown }>

const props = defineProps<{ stores: LayoutStoreEntry[] }>()

const scopeId = useId()
const scope: LayoutStoreScope = shallowReactive(new Map())
const effects = new Map<string, EffectScope>()
provide(LAYOUT_STORE_SCOPE_KEY, scope)

// Copies added after setup still need the Nuxt app (keyed useFetch etc.).
// `typeof` keeps this safe where there is no Nuxt app (unit tests).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const nuxtApp: any = typeof tryUseNuxtApp === 'function' ? tryUseNuxtApp() : null
const registry = useCroutonLayoutStoreRegistry()

function add(entry: LayoutStoreEntry) {
  const { source, options } = entry
  const def = registry.get(layoutStoreId(source))
  if (!def) {
    if (import.meta.dev !== false) console.warn(`[crouton-builder] no layout store is registered for source "${source}".`)
    return
  }
  const fx = effectScope(true)
  const create = () => fx.run(() => def.setup({ key: `layout-store:${scopeId}:${source}`, source, options: options ?? {} }))
  const store = nuxtApp?.runWithContext ? nuxtApp.runWithContext(create) : create()
  effects.set(source, fx)
  scope.set(source, { def, store })
}

function remove(source: string) {
  effects.get(source)?.stop()
  effects.delete(source)
  scope.delete(source)
}

watch(() => props.stores, (stores) => {
  const wanted = new Set(stores.map(s => s.source))
  for (const source of [...scope.keys()]) {
    if (!wanted.has(source)) remove(source)
  }
  for (const entry of stores) {
    if (!scope.has(entry.source)) add(entry)
  }
}, { immediate: true })

onScopeDispose(() => {
  for (const source of [...effects.keys()]) remove(source)
})
</script>

<template>
  <slot />
</template>
