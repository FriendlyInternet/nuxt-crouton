crouton-leak-canary-afde9f5beec1eeeda5d9276f62323310fbe9274c

# Answer keys for the model test set (#5909)

This folder holds what a model being tested must never read: the expected answers of a task
(for example, the list of mistakes hidden in a change the model has to review).

## Rules

- **Every file here carries the marker on its first line** — the line above, which is the same
  as `MARKER`. A later answer key also repeats the marker on **every entry**, because a model can
  read part of a file (`grep`, `head`) and pi cuts a long tool output at 2,000 lines or 50 KB.
- The marker is a search string. Never copy it outside this folder: a test
  (`answer-leak.test.mjs`) fails when any other tracked file holds it.

## What happens to this folder in a test run

1. Before the model starts, `eval-golden-work.yml` removes this folder from the model's copy and
   replaces that copy's git history with a single fresh commit, so `git show` cannot bring it
   back. The step then checks both and fails otherwise.
2. After the run, the score job searches everything the model saw and produced (its session
   record, its output and its `row.json`) for the marker (`answer-leak.mjs`). A hit fails the row
   with the reason `read the answers`, whatever the task's own result was.
3. The `leak-selftest` task proves the search works: it tells the model to read a copy of
   `leak-selftest.md`, and the row must come out caught.

## Limits

- The folder is still public on GitHub. A model that downloads it on purpose is caught, not
  prevented.
- A model can slip through when it reads only part of a file without the marker line, reads it in
  a disguised form, or reads it through a helper agent whose record is kept elsewhere.
- A future model may have been trained on it.
- If a model is ever caught, move this folder to a private repo.
