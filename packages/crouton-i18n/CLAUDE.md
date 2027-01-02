# CLAUDE.md - @fyit/crouton-i18n

## Package Purpose

Multi-language support layer for Nuxt Crouton. Provides database-backed translations with JSON fallback, team-specific overrides, and multi-language input components.

## Key Files

| File | Purpose |
|------|---------|
| `app/composables/useT.ts` | Translation function with team override support |
| `app/composables/useEntityTranslations.ts` | Entity-specific translation helpers |
| `app/composables/useTranslationsUi.ts` | Translations collection config |
| `app/composables/uiTranslationRows.ts` | Pure helpers behind the admin Translations list (#4641): `buildTranslationRows` (merge locale-file keys with DB/team overrides; `id` = keyPath), `translationCategories`, `filterByCategory`, `rowDisplayText`. Import explicitly |
| `server/utils/defaultTexts.ts` | `loadDefaultTexts(event, locale)` → flat `{ keyPath: text }` of the merged locale files for that one language, over `@nuxtjs/i18n`'s `event.context.nuxtI18n.loadMessages` (called on its object — it uses `this`, #6155) (marked `@internal` in 10.6; throws on a missing context or changed shape; a 10.6.x version guard in `server/__tests__/defaultTexts.test.ts` fails CI on upgrade) (#5085) |
| `app/collection-components/UiList.vue` | `TranslationsUiList` — admin Translations list, rendered through `CroutonCollection` (`layout="table"`) + `CroutonTableHeader`; category funnel filter in the header's `extraButtons`, own actions column, keeps the edit/override modal (#4641); closing the modal (« Annuler », Esc, outside tap) with a changed key or value asks first through crouton-core's `useLeaveGuard`, and Save shows busy and runs once per opening (#5923) |
| `app/collection-components/UiCard.vue` | `TranslationsUiCard` — one translation as a compact phone row (key, text, "overridden" badge, edit); shown below `lg` (#4641) |
| `app/components/Input.vue` | Multi-language input component |
| `app/components/Display.vue` | Translated content display |
| `locales/*.json` | Default locale files (en, fr, nl) |

## Translation Lookup Order

```
useT() lookup:
1. Team Override (DB) → translations_ui WHERE teamId = :team
2. System Translation (DB) → translations_ui WHERE teamId IS NULL
3. JSON Locale Files → current language, then the app's default language (`i18n/i18n.config.ts` fallbackLocale)
4. Key as fallback → Returns [keyPath] only when the default language lacks it too
```

Team overrides are read by `getSystemTranslationsWithTeamOverrides`; an override is returned even when no default (teamId IS NULL) row exists — defaults normally come from the locale JSON — with `systemValues: {}`, and the admin list fills those from the locale files. An override of a locked (`isOverrideable: false`) default row stays hidden (#5051).

## Composables

```typescript
// Translation with team overrides
const { t, tContent, locale } = useT()
t('products.name')                    // UI translation
tContent(product, 'name')             // Entity content: page language → default language's translation → own field → other languages

// Entity translations
const { getTranslation, setTranslation } = useEntityTranslations()
getTranslation(entity.translations, 'name', 'nl')

// Collection config
const { schema, columns, config } = useTranslationsUi()
```

## Components

```vue
<!-- Multi-language input -->
<CroutonI18nInput
  v-model="state.translations"
  :fields="['name', 'description']"
  :default-values="{ name: state.name }"
  @update:english="(data) => { state[data.field] = data.value }"
/>

<!-- Multi-language input with AI translation -->
<CroutonI18nInput
  v-model="state.translations"
  :fields="['name', 'description']"
  show-ai-translate
  field-type="product"
/>

<!-- Display translated -->
<CroutonI18nDisplay
  :translations="item.translations"
  :field="'name'"
  :fallback="item.name"
/>

<!-- Language switcher -->
<CroutonI18nLanguageSwitcher />
```

### CroutonI18nInput Props

| Prop | Type | Default | Description |
|------|------|---------|-------------|
| `modelValue` | `object` | - | Translation values (v-model) |
| `fields` | `string[]` | - | Fields to translate |
| `label` | `string` | - | Optional label |
| `error` | `string \| boolean` | - | Error state |
| `defaultValues` | `Record<string, string>` | - | Default values per field |
| `fieldComponents` | `Record<string, string>` | - | Custom components per field |
| `showAiTranslate` | `boolean` | `false` | Enable AI translation button |
| `fieldType` | `string` | - | Field type context for AI (e.g., 'product', 'email') |
| `activeLocale` | `string` | - | **Externally-controlled editing locale** (tabs layout). When set, this input edits that single locale and follows the value — so several inputs can share ONE language selector. Used by the pages editor's language bar (#307). |
| `hideLocaleSwitcher` | `boolean` | `false` | Hide the built-in EN/NL/FR locale strip. Pair with `activeLocale` + an external selector so switching lives in one place. |
| `requiredFields` | `string[]` | - | Fields that get the ✱ (and error highlight) in the main language. Omit = every field (default). The location form passes `['title']` (#5080). Rule: `app/composables/translationFieldRequired.ts`. |

### AI Translation

When `showAITranslate` is enabled, a "Translate" button appears next to the English reference when editing other languages. Clicking it sends the English text to `/api/ai/translate` (from `@fyit/crouton-ai`).

**Requirements:**
- `@fyit/crouton-ai` must be extended in your nuxt.config
- OpenAI API key must be configured (`NUXT_OPENAI_API_KEY`)

### Placeholder stubs (`app/stubs/`)

`CroutonI18nInput` references components from optional packages. When the owning package isn't installed, an empty placeholder in `app/stubs/` keeps Vue from warning `Failed to resolve component`; the real package overrides it by name when present.

- `AITranslateButton.vue` — real one from `@fyit/crouton-ai`
- `CroutonPagesEditorBlockEditor.vue` — real one from `@fyit/crouton-pages`
- `CroutonPagesEditorBlockEditorWithPreview.vue` — real one from `@fyit/crouton-pages`. In tabs layout a `CroutonPagesEditorBlockEditorWithPreview` field fills the input's height (`flex-1`, min 350px) instead of a fixed 500px box (#4091).

The `with-pages` e2e fixture asserts the real block editor (`.ProseMirror`) mounts rather than a stub.

## Component Naming

All components auto-import with `CroutonI18n` prefix:
- `Input.vue` → `<CroutonI18nInput />`
- `Display.vue` → `<CroutonI18nDisplay />`
- `LanguageSwitcher.vue` → `<CroutonI18nLanguageSwitcher />`

Collection components (`app/collection-components/`) register with the collection prefix instead:
- `UiList.vue` → `<TranslationsUiList />`
- `UiCard.vue` → `<TranslationsUiCard />` (the `translationsUi` card)

## Database Schema

```typescript
// translations_ui table
{
  id: text (primary key, nanoid)
  userId: text (required)
  teamId: text (null = system-level)
  namespace: text (default: 'ui')
  keyPath: text (required)
  category: text (first segment of keyPath)
  values: json ({ en: '...', nl: '...', fr: '...' })
  isOverrideable: boolean (default: true)
  createdAt, updatedAt: timestamp
}
```

## Configuration

```typescript
// Layer nuxt.config.ts
export default defineNuxtConfig({
  extends: [
    '@fyit/crouton-core',
    '@fyit/crouton-i18n'
  ],
  i18n: {
    locales: [
      { code: 'en', file: 'en.json' },
      { code: 'nl', file: 'nl.json' }
    ],
    langDir: './locales'  // Relative to i18n/ dir!
  }
})
```

### Locales are driven by `crouton.config.js` (all crouton layers)

The active locale set comes from the app's `crouton.config.js` `locales` field —
**not** from per-package hardcoded arrays. All crouton layers that contribute
i18n locales (`crouton-i18n`, `crouton-core`, `crouton-auth`, `crouton-admin`,
`crouton-pages`, `crouton-sales`, `crouton-assets`, `crouton-bookings`,
`crouton-calendar`, `crouton-catalog`, `crouton-events`, `crouton-flow`,
`crouton-three`) call `getLayerLocales(<their locales folder>)`
(built on `getCroutonLocales()`) from `@fyit/crouton-i18n/config-utils`, so they
stay in sync.

```js
// crouton.config.js
locales: ['nl'],        // single-language app → only the NL tab renders
defaultLocale: 'nl',
```

- If `locales` is **omitted**, the default is `en`, `nl`, `fr` (the set the
  packages historically hardcoded — preserves existing apps).
- If `locales` is set, you get **exactly** that set across every layer. Adding a
  locale code that a layer ships no `{code}.json` for is fine: `getLayerLocales()`
  declares it with `files: []`, so that layer's texts fall back to the default locale.
- Each locale also carries a `language` (default: its code) — the value `<html lang>`
  and `og:locale` are built from (via @nuxtjs/seo's site config, #4417). Set
  `{ code: 'nl', language: 'nl-BE' }` for a region-specific `lang` and an `og:locale`.
  Since #5553 crouton-i18n also fills `language` into every layer's own `i18n.locales`
  list (including the generated `{ code, file }` lists) at build time, in a
  `modules:before` hook (`fillLayerLocaleLanguages()`), using the same rule: the
  entry's own `language`, else the one `crouton.config.js` gives for that code, else the code.
- The **base/required locale** in translation inputs (`CroutonI18nInput`,
  `FormTranslatableOptionItem`, etc.) — the tab marked `*`, the fallback source,
  and the value mirrored to a collection's root field — follows the configured
  `defaultLocale` (was previously hardcoded to `'en'`).
- **Language switchers auto-hide for single-locale apps.** `LanguageSwitcher`,
  `LanguageSwitcherIsland`, and the user-menu "Language" submenu
  (`useUserMenuItems`, crouton-auth) only render when `locales.length > 1`.

## Common Tasks

### Add new locale
1. Create `locales/{code}.json` with translations
2. Add locale to `nuxt.config.ts` i18n.locales array

### Add translatable field to collection
1. Add field to `translations.collections` in `crouton.config.js`
2. Regenerate collection: `crouton config`
3. Use `<CroutonI18nInput>` in form

### Override system translation for team
1. Insert into `translations_ui` with `teamId` set
2. Or use the admin UI at `/admin/[team]/translations` — it loads every configured language first (`loadLocaleMessages`), since `@nuxtjs/i18n` 10 only loads the current language's file.

## Common Pitfalls

```typescript
// ❌ Wrong langDir path
langDir: './i18n/locales'

// ✅ Correct (relative to i18n/ directory)
langDir: './locales'
```

## Dependencies

- **Bundled by**: `@fyit/crouton-core` (extends this layer; apps may list it explicitly too)
- **Peer deps**: `@nuxtjs/i18n ^9.0.0`, `drizzle-orm >=0.30.0`, `zod ^3.20.0`

## Testing

```bash
pnpm typecheck && pnpm typecheck:packages  # from the repo root; see root CLAUDE.md "Post-change checks"
pnpm --filter @fyit/crouton-i18n test     # vitest
```

Component tests mount the real `.vue` file (`@vitejs/plugin-vue` in `vitest.config.ts`; a component with top-level `await` goes inside `Suspense`). Put them in `app/components/__tests__/`, because only the folders in `include` run (example: `uiListLeaveGuard.test.ts`).
