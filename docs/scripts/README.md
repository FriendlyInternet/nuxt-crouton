# docs/scripts

## docs-eval/

Asks Claude 20 fixed crouton questions through the docs connector
(`https://docs.friendlyinter.net/mcp`) and scores each answer against the answer key in
`questions.json` (#3169). A schema answer goes through the connector's `validate_schema`; the rest
is judged by a grader model against the expected points and fail items. The grader is asked twice
per answer, at the same time; a mistake either call flags fails the answer, and a point either call
finds counts. PASS needs every must-have point (`must` in `questions.json`) and no fail item;
nice-to-have misses are listed as notes (`nice-to-have missed: N` on the run line). An answer that read no
docs fails. After the `Score:` line, a normal run prints each failed question's docs tool calls and
its answer (every line prefixed `| `, cut at 4,000 characters; the full text stays in `--out`). Models come from `.claude/pipeline-models.json` (`default` answers, `review` grades).
The key comes from `ANTHROPIC_API_KEY`; without it the runner exits 2.

```bash
node docs/scripts/docs-eval/run.mjs                  # all 20 questions, with the docs
node docs/scripts/docs-eval/run.mjs --without-docs   # the same questions, no connector (baseline)
node docs/scripts/docs-eval/run.mjs --calibrate      # the answer key itself: expected PASS, fail texts FAIL
```

Other options: `--only <id,id>`, `--url <mcp url>`, `--out <file.json>`, `--questions <file>`.
In GitHub: Actions → *Docs eval* (`.github/workflows/docs-eval.yml`, manual only). The scoring
rule is tested by `docs/tests/docs-eval.test.ts` (no network), run in CI's *Build packages* job.
