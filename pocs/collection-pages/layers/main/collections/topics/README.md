# MainTopics

> Generated once by @fyit/crouton-cli. From here on it's yours:
> edit any file in this folder. `crouton config` skips files that already exist;
> only `--force` overwrites them.

| | |
|---|---|
| Collection | `mainTopics` |
| API | `/api/teams/[teamId]/main-topics` |
| Components | `<MainTopicsForm />`, `<MainTopicsList />` |
| Composable | `useMainTopics()` |

- Translated fields: title

## Fields

| Field | Type | Required |
|-------|------|----------|
| id | string (primary key) | Auto |
| title | string | Yes |
| position | number | No |
| createdAt | timestamp | Auto |
| updatedAt | timestamp | Auto |
| createdBy | string | Auto |
| updatedBy | string | Auto |

## Files

```
collections/topics/
├── app/components/Form.vue            # the form
├── app/components/List.vue            # the table
├── app/composables/useMainTopics.ts   # Zod schema, columns, config
├── server/api/teams/[id]/main-topics/
│   ├── index.get.ts / index.post.ts
│   └── [topicId].patch.ts / [topicId].delete.ts
├── server/database/schema.ts          # Drizzle table
├── server/database/queries.ts         # DB access
├── types.ts
└── nuxt.config.ts
```

To add a field: edit the schema, the composable and the form, or regenerate with `--force`
and re-apply your edits. How the pieces fit is documented in @fyit/crouton-core.
