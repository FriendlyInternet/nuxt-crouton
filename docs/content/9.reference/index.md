---
title: Reference
description: Conventions, FAQ and the terms crouton uses
icon: i-lucide-book-open
---

# Reference

Quick lookup pages for building a crouton app.

## Contents

::card-group
  ::card{title="Conventions" to="/reference/conventions" icon="i-lucide-file-text"}
  How collections, fields, layers, files, routes and components are named.
  ::

  ::card{title="FAQ" to="/reference/faq" icon="i-lucide-circle-help"}
  Short answers to common questions, each with a link.
  ::
::

## Terms

Each term below is one line with a link to the page that explains it.

- **collection**: one kind of record, such as products: a table plus its form, list, API and types. [A collection](/fundamentals/collections#a-collection)
- **collection key**: the layer plus the collection name, such as `shopProducts`; every helper takes this name. [The names one collection gets](/fundamentals/collections#the-names-one-collection-gets)
- **layer**: a folder under `layers/` that is a Nuxt layer and holds the collections of one business area. [A layer](/fundamentals/collections#a-layer)
- **target**: an entry in `targets` in `crouton.config.js` that puts collections into a layer. [A layer](/fundamentals/collections#a-layer)
- **field file**: the JSON file that lists a collection's fields, set by `fieldsFile`. [Schema format](/generation/schema-format)
- **field type**: the `type` of a field, such as `string`, `number` or `date`. [Field types](/api-reference/field-types)
- **reference field**: a field with a `refTarget` that points at a row of another collection. [Relations](/patterns/relations)
- **system fields**: the columns every table gets, such as `id`, `teamId` and `createdAt`; never put them in a field file. [Auto-generated fields](/generation/schema-format#auto-generated-fields)
- **team**: the group every row belongs to; every generated route checks membership. [Team-based auth](/advanced/team-based-auth)
- **registry** (`croutonCollections`): the list in `app/app.config.ts` where core looks up every collection key. [The registry](/fundamentals/collections#the-registry)
- **core layer**: `@fyit/crouton-core`, which your app extends for the shared components, composables and server helpers. [What the core layer brings](/fundamentals/architecture#what-the-core-layer-brings)
- **eject**: replacing a generated or package form or list with your own file in the app. [Replace a form or list](/customization/eject)
- **`--force`**: the flag that makes `crouton config` overwrite existing generated files, your edits included. [Regenerating](/fundamentals/generated-code#regenerating)
