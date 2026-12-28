<template>
  <!-- Fills the page's fixed-height panel body so only the rows scroll and the pager stays put (#4641) -->
  <div class="h-full flex flex-col min-h-0">
    <!-- Error state -->
    <UAlert
      v-if="error"
      color="error"
      icon="i-lucide-alert-circle"
      :title="t('admin.translations.loadFailed')"
      :description="error?.message"
    />

    <!-- Translations list: the standard collection list (search, Display menu, pager) -->
    <!--
      Phone cards (TranslationsUiCard) below lg, the table from lg up (#4641). Not the
      'mobile-friendly' list layout Redirects uses: that one has no search box or pager,
      and this list has hundreds of rows. So the table stays, and below lg its key cell
      shows the card while the other columns hide.
    -->
    <CroutonCollection
      v-else
      collection="translationsUi"
      layout="table"
      class="flex-1 min-h-0 flex flex-col"
      :columns="columns"
      :rows="filteredRows"
      :hide-default-columns="{ select: true, createdAt: true, updatedAt: true, createdBy: true, updatedBy: true, presence: true, actions: true }"
    >
      <template #header>
        <CroutonTableHeader
          :title="t('admin.translations.title')"
          collection="translationsUi"
          :import-button="false"
          :export-button="false"
        >
          <template #extraButtons>
            <!-- Icon-only "+" in the phone title row, labelled from sm up -->
            <UButton
              icon="i-lucide-plus"
              color="primary"
              :aria-label="t('admin.translations.addTranslation')"
              @click="openNewModal"
            >
              <span class="hidden sm:inline">{{ t('admin.translations.addTranslation') }}</span>
            </UButton>
          </template>
        </CroutonTableHeader>
        <!--
          Category filter: a funnel button in the table's own search row (next to the
          search box and Display), moved there from here so the shared table needs no
          new slot (#4641). The target is CroutonTable's filter row (root id = collection).
        -->
        <ClientOnly>
          <Teleport
            defer
            to="#translationsUi > div.py-3"
          >
            <UDropdownMenu
              :items="categoryMenuItems"
              :content="{ align: 'end' }"
              :ui="{ content: 'max-h-80' }"
            >
              <UButton
                icon="i-lucide-funnel"
                color="neutral"
                variant="outline"
                class="shrink-0"
                :aria-label="t('common.filter')"
              >
                <UBadge
                  v-if="activeFilterCount"
                  color="primary"
                  size="sm"
                >
                  {{ activeFilterCount }}
                </UBadge>
              </UButton>
            </UDropdownMenu>
          </Teleport>
        </ClientOnly>
      </template>

      <template #empty>
        <div class="flex flex-col items-center gap-2 py-6 text-gray-500 dark:text-gray-400">
          <UIcon name="i-lucide-languages" class="w-8 h-8" />
          <span class="text-sm">{{ t('admin.translations.noTranslationsFound') }}</span>
        </div>
      </template>
      <!-- Key Path (below lg: the whole row as a card) -->
      <template #keyPath-cell="{ row }">
        <TranslationsUiCard
          class="lg:hidden"
          :item="row.original"
          :locale="locale"
          @update="openOverrideModal(row.original)"
          @delete="deleteOverride(row.original)"
        />
        <code class="hidden lg:inline text-xs bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">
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
    <!-- Closing (« Annuler », Esc, outside tap) with a change asks first (#5923) -->
    <UModal
      :open="showModal"
      @update:open="(v: boolean) => v ? (showModal = true) : requestClose()"
    >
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
              @click="requestClose()"
            >
              {{ t('common.cancel') }}
            </UButton>
            <UButton
              color="primary"
              :loading="isSaving"
              @click="save()"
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
const { locale, locales: i18nLocales, getLocaleMessage, loadLocaleMessages } = useI18n()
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

// Table columns. Below lg only the key cell shows (it holds the phone card); every
// other column, headers included, shows from lg up — the desktop table is unchanged.
const lgOnly = { class: { th: 'hidden lg:table-cell', td: 'hidden lg:table-cell' } }
const columns = computed(() => [
  // Our own `actions` column (first, like the standard one) so it can hide below lg
  { accessorKey: 'actions', id: 'actions', header: t('table.actions'), enableSorting: false, enableHiding: false, meta: lgOnly },
  {
    accessorKey: 'keyPath',
    header: t('admin.translations.columnKey'),
    // On a phone the cell spans the row and lets the card truncate
    meta: { class: { th: 'hidden lg:table-cell', td: 'max-lg:w-full max-lg:max-w-0 max-lg:px-0 max-lg:py-3' } }
  },
  { accessorKey: 'category', header: t('admin.translations.columnCategory'), meta: lgOnly },
  { accessorKey: 'systemValues', header: t('admin.translations.columnValueEn'), meta: lgOnly },
  { accessorKey: 'teamValues', header: t('admin.translations.columnOverride'), meta: lgOnly },
  { accessorKey: 'status', header: t('admin.translations.columnStatus'), meta: lgOnly }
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

// Funnel menu: "All categories" + one entry per category, the chosen one checked
const categoryMenuItems = computed(() =>
  [undefined, ...translationCategories(items.value)].map(value => ({
    label: value ?? t('admin.translations.allCategories'),
    type: 'checkbox' as const,
    checked: categoryFilter.value === value,
    onSelect: () => { categoryFilter.value = value }
  }))
)

const activeFilterCount = computed(() => categoryFilter.value ? 1 : 0)

const filteredRows = computed(() => filterByCategory(items.value, categoryFilter.value))

// Modal state
const showModal = ref(false)
const isNewMode = ref(false)
const editingItem = ref<TranslationRow | null>(null)
const overrideValues = ref<Record<string, string>>({})
const newKeyPath = ref('')

// Unsaved-changes guard (#5923). Each opening gets a number, so a save or a question
// that ends late only ever closes the window it was started for.
const openingId = ref(0)
const baseline = shallowRef(snapshot({ newKeyPath: '', overrideValues: {} as Record<string, string> }))

function startOpening() {
  baseline.value = snapshot({ newKeyPath: newKeyPath.value, overrideValues: overrideValues.value })
  openingId.value++
}

const hasChanges = computed(() =>
  showModal.value && formChanged(baseline.value, { newKeyPath: newKeyPath.value, overrideValues: overrideValues.value })
)

// One save at a time per opening; "running" ends when the window closes, not after the refresh
const savingOpening = ref<number | null>(null)
let savingPromise: Promise<void> | null = null
const isSaving = computed(() => showModal.value && savingOpening.value === openingId.value)

function save(): Promise<void> {
  if (!showModal.value) return Promise.resolve()
  if (isSaving.value && savingPromise) return savingPromise
  const mine = openingId.value
  savingOpening.value = mine
  const run = (isNewMode.value ? createNew() : saveOverride()).finally(() => {
    if (savingOpening.value === mine) {
      savingOpening.value = null
      savingPromise = null
    }
  })
  savingPromise = run
  return run
}

const { confirmLeave } = useLeaveGuard({
  hasChanges,
  save,
  label: () => isNewMode.value ? t('admin.translations.newTranslation') : t('admin.translations.editOverride')
})

let asking = false
async function requestClose() {
  // While a save runs, closing does nothing: "close without saving" can't still save
  if (isSaving.value || asking) return
  const mine = openingId.value
  asking = true
  try {
    if (await confirmLeave() && openingId.value === mine) showModal.value = false
  } finally {
    asking = false
  }
}

function openNewModal() {
  isNewMode.value = true
  editingItem.value = null
  newKeyPath.value = ''
  overrideValues.value = {}
  startOpening()
  showModal.value = true
}

function openOverrideModal(item: TranslationRow) {
  isNewMode.value = false
  editingItem.value = item
  // Pre-fill with existing team values or empty
  overrideValues.value = { ...(item.teamValues ?? {}) }
  startOpening()
  showModal.value = true
}

/** The non-empty values, or null (with the "at least one" warning) when there are none */
function filledValues(): Record<string, string> | null {
  const values = Object.fromEntries(
    Object.entries(overrideValues.value).filter(([, v]) => v && v.trim())
  )
  if (Object.keys(values).length > 0) return values
  notify.warning(t('admin.translations.valueRequired'))
  return null
}

/**
 * Runs a save request; on success closes the window, but only if it is still the opening
 * the save started for (#5923), then reloads the list. Errors become a toast.
 */
async function sendThenClose(mine: number, request: () => Promise<string>, failKey: string) {
  try {
    notify.success(t(await request()))
    if (openingId.value === mine) showModal.value = false
    await refresh()
  } catch (err: unknown) {
    notify.error(err instanceof Error ? err.message : t(failKey))
  }
}

/** PATCH an existing override or POST a new one; resolves to the success message key */
async function sendOverride(item: TranslationRow, values: Record<string, string>): Promise<string> {
  if (item.hasOverride && item.overrideId) {
    await $fetch(`/api/teams/${teamSlug.value}/translations-ui/${item.overrideId}`, {
      method: 'PATCH',
      body: { values }
    })
    return 'admin.translations.overrideUpdated'
  }
  await $fetch(`/api/teams/${teamSlug.value}/translations-ui`, {
    method: 'POST',
    body: { keyPath: item.keyPath, category: item.category, namespace: item.namespace, values }
  })
  return 'admin.translations.overrideCreated'
}

async function saveOverride() {
  const mine = openingId.value
  const item = editingItem.value
  if (!item) return
  const values = filledValues()
  if (!values) return
  await sendThenClose(mine, () => sendOverride(item, values), 'admin.translations.saveOverrideFailed')
}

async function createNew() {
  const mine = openingId.value
  const keyPath = newKeyPath.value.trim()
  if (!keyPath) {
    notify.warning(t('admin.translations.keyPathRequired'))
    return
  }
  const values = filledValues()
  if (!values) return
  const category = keyPath.split('.')[0] || 'custom'
  await sendThenClose(mine, async () => {
    await $fetch(`/api/teams/${teamSlug.value}/translations-ui`, {
      method: 'POST',
      body: { keyPath, category, values }
    })
    return 'admin.translations.translationCreated'
  }, 'admin.translations.createFailed')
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
