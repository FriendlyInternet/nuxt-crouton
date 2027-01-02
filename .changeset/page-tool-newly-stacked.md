---
'@fyit/crouton-layout': minor
'@fyit/crouton-mcp-toolkit': minor
---

When the AI replaces a layout on a page and its change makes blocks go below each other that sat side by side before, the page tool now tells it so as something to fix, instead of "nothing to fix" (#6149). New `newlyStacked(before, after, registry)` in crouton-layout's placement check.
