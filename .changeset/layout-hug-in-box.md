---
'@fyit/crouton-layout': minor
---

In a layout box with a fixed height, a short block no longer stretches over empty space where blocks go below each other: a block that fits its content (`sizing.height: 'hug'`) is as tall as its content, and the next block or button sits right under it. A long block still stops at the box and scrolls inside, with the buttons in view; a block meant to fill (`'fill'`) takes the rest and always keeps part of the box. The published page, « Aperçu » and the full-screen editor draw the same heights. New pure helper `stackedRowTracks`; `stackedButtonCss` takes an `isHug` argument and writes its rule for every stacked horizontal split.
