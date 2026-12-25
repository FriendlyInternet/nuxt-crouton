<script setup lang="ts">
import { ref, watch } from 'vue'
import type { Schema } from '@tiptap/pm/model'
import { usePageBlockExtensions } from '../../composables/usePageBlockExtensions'
/**
 * Hidden, read-only block editor that hands out its schema (#5660).
 *
 * On sites with live co-editing, stored HTML is converted before it fills the live
 * copy — with the schema the content editor will use. The content editor mounts
 * only after that fill, so a separate real editor (same extensions, same UEditor
 * defaults: StarterKit + Image + Mention) builds the schema instead. The page editor
 * mounts this only while a language holds HTML; JSON pages never render it.
 */
const emit = defineEmits<{ schema: [schema: Schema] }>()

const extensions = usePageBlockExtensions()
const probeRef = ref<{ editor?: { schema?: unknown } | null } | null>(null)

let sent = false
watch(() => probeRef.value?.editor?.schema, (schema) => {
  if (!schema || sent) return
  sent = true
  emit('schema', schema as Schema)
}, { immediate: true })
</script>

<template>
  <div class="hidden" aria-hidden="true">
    <CroutonEditorBlocks
      ref="probeRef"
      model-value=""
      content-type="json"
      :editable="false"
      :extensions="extensions"
    />
  </div>
</template>
