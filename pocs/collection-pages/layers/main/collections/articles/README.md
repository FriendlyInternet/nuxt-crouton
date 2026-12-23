# MainArticles

> Generated once by @fyit/crouton-cli. From here on it's yours:
> edit any file in this folder. `crouton config` skips files that already exist;
> only `--force` overwrites them.

| | |
|---|---|
| Collection | `mainArticles` |
| API | `/api/teams/[teamId]/main-articles` |
| Components | `<MainArticlesForm />`, `<MainArticlesList />` |
| Composable | `useMainArticles()` |

- Translated fields: title, summary, slug, body
- References: topic → topics

## Fields

| Field | Type | Required |
|-------|------|----------|
| id | string (primary key) | Auto |
| title | string | Yes |
| summary | text | No |
| topic | string (→ topics) | Yes |
| position | number | No |
| slug | string | No |
| body | blocks | No |
| createdAt | timestamp | Auto |
| updatedAt | timestamp | Auto |
| createdBy | string | Auto |
| updatedBy | string | Auto |

## Files

```
collections/articles/
├── app/components/Form.vue            # the form
├── app/components/List.vue            # the table
├── app/composables/useMainArticles.ts   # Zod schema, columns, config
├── server/api/teams/[id]/main-articles/
│   ├── index.get.ts / index.post.ts
│   └── [articleId].patch.ts / [articleId].delete.ts
├── server/database/schema.ts          # Drizzle table
├── server/database/queries.ts         # DB access
├── types.ts
└── nuxt.config.ts
```

To add a field: edit the schema, the composable and the form, or regenerate with `--force`
and re-apply your edits. How the pieces fit is documented in @fyit/crouton-core.
