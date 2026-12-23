# collection-pages

A small four-language (EN, FR, ES, IT) test site for the collection binder page
fixes (epic #4428) and, later, items-as-pages (epic #4414). Not a product.

Staging: https://collection-pages.pmcp.dev — sign in with the review login, team `test1`.

## Pages (from `crouton.pages.json`)

| Page | Address | What it is |
|---|---|---|
| Home | `/test1/<locale>` | The home page (lowest order) |
| Topics | `/test1/<locale>/topics` | Binder over `topics` (2 topics), sorted by position |
| Library | `/test1/<locale>/library` | Parent page: a line of text, then a collection block showing the articles as cards (#5473) |
| Articles | `/test1/<locale>/library/articles` | Nested binder over `articles` (6 articles), grouped by topic |
| Nature | `/test1/<locale>/library/nature` (fr nature, es naturaleza, it natura) | Binder over `articles` filtered on topic Nature (3), #4426 |
| Cities | `/test1/<locale>/library/cities` (fr villes, es ciudades, it citta) | Binder over `articles` filtered on topic Cities (3), #4426 |

An article opens at `/test1/<locale>/library/articles/<slug>` (its slug in that language, #5377).

Seed data lives in `layers/main/collections/*/seed.json` (hand-written: texts in
`en` + `fr` only, so `es`/`it` show the fallback). There is no "Welkom" page.

## Known faults on `main`

- Group headings in Articles show ids, not topic names — fixed by #4449.
- Tapping an article in the nested Articles list gives a 404 (the link leaves out
  `library`) — fixed by #4425.
