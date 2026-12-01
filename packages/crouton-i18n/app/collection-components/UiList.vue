<template>
  <div>
    <!-- Error state -->
    <UAlert
      v-if="error"
      color="error"
      icon="i-lucide-alert-circle"
      :title="t('admin.translations.loadFailed')"
      :description="error?.message"
    />

    <!-- Translations list: the standard collection list (search, Display menu, pager) -->
    <CroutonCollection
      v-else
      collection="translationsUi"
      layout="table"
      :columns="columns"
      :rows="filteredRows"
      :hide-default-columns="{ select: true, createdAt: true, updatedAt: true, createdBy: true, updatedBy: true, presence: true, actions: false }"
    >
      <template #header>
        <CroutonTableHeader
          :title="t('admin.translations.title')"
          collection="translationsUi"
          :import-button="false"
          :export-button="false"
        >
          <template #extraButtons>
            <UButton
              icon="i-lucide-plus"
              color="primary"
              @click="openNewModal"
            >
              {{ t('admin.translations.addTranslation') }}
            </UButton>
          </template>
        </CroutonTableHeader>
        <div class="px-4 pt-3">
          <USelect
            v-model="categoryFilter"
            :items="categoryItems"
            :placeholder="t('admin.translations.allCategories')"
            class="w-full sm:w-48"
          />
        </div>
      </template>

      <template #empty>
        <div class="flex flex-col items-center gap-2 py-6 text-gray-500 dark:text-gray-400">
          <UIcon name="i-lucide-languages" class="w-8 h-8" />
          <span class="text-sm">{{ t('admin.translations.noTranslationsFound') }}</span>
        </div>
      </template>
      <!-- Key Path -->
      <template #keyPath-cell="{ row }">
        <code class="text-xs bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">
          {{ row.original.keyPath }}
        </code>
      </template>

      <!-- Category -->
      <template #category-cell="{ row }">
        <UBadge
          color="neutral"
          variant="subtle"
          size="sm"
        >
          {{ row.original.category }}
        </UBadge>
      </template>

      <!-- System Values -->
      <template #systemValues-cell="{ row }">
        <span class="text-sm text-gray-700 dark:text-gray-300 line-clamp-2">
          {{ row.original.systemValues?.en || '—' }}
        </span>
      </template>

      <!-- Team Override -->
      <template #teamValues-cell="{ row }">
        <template v-if="row.original.hasOverride">
          <span class="text-sm text-primary line-clamp-2">
            {{ row.original.teamValues?.en || '—' }}
          </span>
        </template>
        <span
          v-else
          class="text-gray-400 text-sm italic"
        >—</span>
      </template>

      <!-- Status -->
      <template #status-cell="{ row }">
        <UBadge
          :color="row.original.hasOverride ? 'success' : 'info'"
          variant="subtle"
          size="sm"
        >
          {{ row.original.hasOverride ? t('admin.translations.overridden') : t('admin.translations.system') }}
        </UBadge>
      </template>

      <!-- Actions -->
      <template #actions-cell="{ row }">
        <CroutonItemButtonsMini
          update
          :delete="row.original.hasOverride"
          @update="openOverrideModal(row.original)"
          @delete="deleteOverride(row.original)"
        />
      </template>
    </CroutonCollection>

    <!-- Override Modal -->
    <UModal v-model:open="showModal">
      <template #content>
        <div class="p-6 space-y-4">
          <h3 class="text-lg font-semibold text-gray-900 dark:text-white">
            {{ isNewMode ? t('admin.translations.newTranslation') : t('admin.translations.editOverride') }}
          </h3>

          <!-- Key Path: searchable select for new, read-only for override -->
          <UFormField :label="t('admin.translations.keyPath')">
            <UInputMenu
              v-if="isNewMode"
              v-model="newKeyPath"
              :items="availableKeyItems"
              value-key="value"
              :placeholder="t('admin.translations.searchKeysPlaceholder')"
              icon="i-lucide-search"
              class="w-full"
            />
            <code
              v-else
              class="block text-sm bg-gray-100 dark:bg-gray-800 px-2 py-1 rounded"
            >
              {{ editingItem?.keyPath }}
            </code>
          </UFormField>

          <!-- Show current system value when a key is selected in new mode -->
          <div
            v-if="isNewMode && newKeyPath && selectedKeySystemValues"
            class="space-y-2 bg-gray-50 dark:bg-gray-800/50 rounded-lg p-3"
          >
            <label class="text-xs font-medium text-gray-500">{{ t('admin.translations.currentValue') }}</label>
            <div
              v-for="locale in locales"
              :key="locale"
              class="flex gap-2"
            >
              <span class="w-8 text-xs font-medium text-gray-500 uppercase shrink-0 pt-0.5">{{ locale }}</span>
              <span class="text-sm text-gray-700 dark:text-gray-300">
                {{ selectedKeySystemValues[locale] || '—' }}
              </span>
            </div>
          </div>

          <!-- System values: only show for override mode -->
          <template v-if="!isNewMode">
            <div class="space-y-2">
              <label class="text-sm font-medium text-gray-700 dark:text-gray-300">{{ t('admin.translations.systemValues') }}</label>
              <div
                v-if="editingItem"
                class="space-y-2 bg-gray-50 dark:bg-gray-800/50 rounded-lg p-3"
              >
                <div
                  v-for="locale in locales"
                  :key="locale"
                  class="flex gap-2"
                >
                  <span class="w-8 text-xs font-medium text-gray-500 uppercase shrink-0 pt-0.5">{{ locale }}</span>
                  <span class="text-sm text-gray-700 dark:text-gray-300">
                    {{ editingItem.systemValues?.[locale] || '—' }}
                  </span>
                </div>
              </div>
            </div>

            <USeparator />
          </template>

          <UFormField :label="isNewMode ? t('admin.translations.values') : t('admin.translations.teamOverrideValues')">
            <div class="w-full space-y-2">
              <div
                v-for="locale in locales"
                :key="locale"
                class="flex items-center gap-2"
              >
                <span class="w-8 text-xs font-medium text-gray-500 uppercase shrink-0">{{ locale }}</span>
                <UInput
                  v-model="overrideValues[locale]"
                  :placeholder="editingItem?.systemValues?.[locale] || ''"
                  class="flex-1"
                />
              </div>
            </div>
          </UFormField>

          <div class="flex justify-end gap-2 pt-4">
            <UButton
              color="neutral"
              variant="ghost"
              @click="showModal = false"
            >
              {{ t('common.cancel') }}
            </UButton>
            <UButton
              color="primary"
              @click="isNewMode ? createNew() : saveOverride()"
            >
              {{ isNewMode ? t('common.create') : (editingItem?.hasOverride ? t('admin.translations.updateOverride') : t('admin.translations.createOverride')) }}
            </UButton>
          </div>
        </div>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
import { buildTranslationRows, filterByCategory, translationCategories } from '../composables/uiTranslationRows'
import type { TranslationDbItem, TranslationRow } from '../composables/uiTranslationRows'

const { t } = useT()

const { teamSlug } = useTeamContext()
const notify = useNotify()

// Locales for override form (derived from i18n config)
const { locales: i18nLocales, getLocaleMessage, loadLocaleMessages } = useI18n()
const locales = computed(() =>
  i18nLocales.value.map((l: any) => typeof l === 'string' ? l : l.code)
)

// @nuxtjs/i18n 10 only loads the current language's file — load them all
// so the list is the same whatever language the app is in.
await loadAllLocales(loadLocaleMessages, locales.value)

function messagesFor(locale: string) {
  return toRaw(getLocaleMessage(locale)) as Record<string, any>
}

// Fetch team overrides from DB
const { data: dbItems, error, refresh } = await useFetch<TranslationDbItem[]>(
  () => `/api/teams/${teamSlug.value}/translations-ui/with-system`,
  { watch: [teamSlug] }
)

// Merge locale file keys with DB overrides for a complete view
function systemValuesFor(key: string) {
  const systemValues: Record<string, string> = {}
  for (const locale of locales.value) {
    const value = valueAt(messagesFor(locale), key)
    if (value !== undefined) systemValues[locale] = value
  }
  return systemValues
}

const items = computed(() =>
  buildTranslationRows(flatKeys.value.map(k => k.key), dbItems.value, key => systemValuesFor(key))
)

// Table columns (the standard table adds its own `actions` column first)
const columns = computed(() => [
  { accessorKey: 'keyPath', header: t('admin.translations.columnKey') },
  { accessorKey: 'category', header: t('admin.translations.columnCategory') },
  { accessorKey: 'systemValues', header: t('admin.translations.columnValueEn') },
  { accessorKey: 'teamValues', header: t('admin.translations.columnOverride') },
  { accessorKey: 'status', header: t('admin.translations.columnStatus') }
])

// Key list = union over every language (English value preferred for the label)
const flatKeys = computed(() =>
  collectKeys(
    Object.fromEntries(locales.value.map(l => [l, messagesFor(l)])),
    ['en', ...locales.value]
  )
)

const availableKeyItems = computed(() =>
  flatKeys.value.map(({ key, value }) => ({
    label: `${key} — ${value.length > 40 ? value.slice(0, 40) + '…' : value}`,
    value: key
  }))
)

// Get system values for selected key across all locales
const selectedKeySystemValues = computed(() => {
  if (!newKeyPath.value) return null
  const values: Record<string, string> = {}
  for (const locale of locales.value) {
    const value = valueAt(messagesFor(locale), newKeyPath.value)
    if (value !== undefined) values[locale] = value
  }
  return Object.keys(values).length > 0 ? values : null
})

// Category filter (search and paging come from the standard table)
const categoryFilter = ref<string | undefined>(undefined)

const categoryItems = computed(() => [
  { label: t('admin.translations.allCategories'), value: undefined },
  ...translationCategories(items.value).map(c => ({ label: c, value: c }))
])

const filteredRows = computed(() => filterByCategory(items.value, categoryFilter.value))

// Modal state
const showModal = ref(false)
const isNewMode = ref(false)
const editingItem = ref<TranslationRow | null>(null)
const overrideValues = ref<Record<string, string>>({})
const newKeyPath = ref('')

function openNewModal() {
  isNewMode.value = true
  editingItem.value = null
  newKeyPath.value = ''
  overrideValues.value = {}
  showModal.value = true
}

function openOverrideModal(item: TranslationRow) {
  isNewMode.value = false
  editingItem.value = item
  // Pre-fill with existing team values or empty
  overrideValues.value = { ...(item.teamValues ?? {}) }
  showModal.value = true
}

async function saveOverride() {
  if (!editingItem.value) return

  // Filter out empty values
  const values = Object.fromEntries(
    Object.entries(overrideValues.value).filter(([, v]) => v && v.trim())
  )

  if (Object.keys(values).length === 0) {
    notify.warning(t('admin.translations.valueRequired'))
    return
  }

  try {
    if (editingItem.value.hasOverride && editingItem.value.overrideId) {
      // Update existing override
      await $fetch(`/api/teams/${teamSlug.value}/translations-ui/${editingItem.value.overrideId}`, {
        method: 'PATCH',
        body: { values }
      })
      notify.success(t('admin.translations.overrideUpdated'))
    } else {
      // Create new override
      await $fetch(`/api/teams/${teamSlug.value}/translations-ui`, {
        method: 'POST',
        body: {
          keyPath: editingItem.value.keyPath,
          category: editingItem.value.category,
          namespace: editingItem.value.namespace,
          values
        }
      })
      notify.success(t('admin.translations.overrideCreated'))
    }

    showModal.value = false
    await refresh()
  } catch (err: unknown) {
    const errorMessage = err instanceof Error ? err.message : t('admin.translations.saveOverrideFailed')
    notify.error(errorMessage)
  }
}

async function createNew() {
  const keyPath = newKeyPath.value.trim()
  const category = keyPath.split('.')[0] || 'custom'

  if (!keyPath) {
    notify.warning(t('admin.translations.keyPathRequired'))
    return
  }

  const values = Object.fromEntries(
    Object.entries(overrideValues.value).filter(([, v]) => v && v.trim())
  )

  if (Object.keys(values).length === 0) {
    notify.warning(t('admin.translations.valueRequired'))
    return
  }

  try {
    await $fetch(`/api/teams/${teamSlug.value}/translations-ui`, {
      method: 'POST',
      body: { keyPath, category, values }
    })
    notify.success(t('admin.translations.translationCreated'))
    showModal.value = false
    await refresh()
  } catch (err: unknown) {
    const errorMessage = err instanceof Error ? err.message : t('admin.translations.createFailed')
    notify.error(errorMessage)
  }
}

async function deleteOverride(item: TranslationRow) {
  if (!item.overrideId) return

  try {
    await $fetch(`/api/teams/${teamSlug.value}/translations-ui/${item.overrideId}`, {
      method: 'DELETE'
    })
    notify.success(t('admin.translations.overrideRemoved'))
    await refresh()
  } catch (err: unknown) {
    const errorMessage = err instanceof Error ? err.message : t('admin.translations.deleteOverrideFailed')
    notify.error(errorMessage)
  }
}
</script>
