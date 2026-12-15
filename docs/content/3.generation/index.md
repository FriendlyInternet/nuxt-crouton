---
title: Generation
description: How the crouton CLI turns a JSON schema into a working collection — the schema file, crouton.config.js, and the everyday CLI jobs.
---

Crouton generates a whole collection — database table, API endpoints, form, list and types — from a JSON file that lists its fields. You write the schema, list it in `crouton.config.js`, and run `crouton config`.

```
schemas/products.json  ─┐
                        ├─ crouton config ─→ layers/shop/collections/products/
crouton.config.js      ─┘                    + schema export + migration file
```

## Pages in this section

- **[Schema format](/generation/schema-format)** — the field keys and `meta` keys the generator accepts, the rules it enforces, and how references (`refTarget`, `labelField`), dropdowns, repeaters and dependent fields work.
- **[crouton.config.js](/generation/multi-collection)** — `collections` (where each schema is) and `targets` (which layer it goes into), plus `dialect`, `translations` and `flags`.
- **[Working with the CLI](/generation/working-with-the-cli)** — add a collection to an app you already generated (`--only`), change one (`--force`), remove one (`crouton rollback`), and what one run writes, including *Migration deferred*.

Every command and flag is on the generated [CLI reference](/api-reference/cli); every field type on [Field types](/api-reference/field-types).

## Before you start

- An app made with `crouton init`, or an existing Nuxt app with crouton added — see [Installation](/getting-started/installation).
- Only sqlite is supported.

## After generating

- Read and save data from your own code: [Data operations](/fundamentals/data-operations).
- Replace a generated form or list without losing it on the next regenerate: [Eject](/customization/eject).
- How the generated files fit together: [Generated code](/fundamentals/generated-code).
