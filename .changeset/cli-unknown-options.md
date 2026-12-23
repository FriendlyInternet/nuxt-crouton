---
'@fyit/crouton-cli': patch
---

An unknown or misspelled option now stops the command with exit 1 and suggests the closest option; before, it was silently ignored. Scripts that pass a misspelled option will now fail.
