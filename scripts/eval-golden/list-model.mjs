#!/usr/bin/env node
// list-model.mjs — the Model test set's model preflight (#5866, epic #5732).
//
// Proves, in seconds and before the long pi run, that pi lists the candidate's exact provider +
// model. A keyed candidate (a Mistral model) skips setup-pi's two Claude checks, so this is the
// check that its provider loaded at all. Written like .github/actions/setup-pi/check-bridge.sh:
//   - pi exits 0 even when an extension install fails, so the verdict comes from its output text,
//     never its exit code;
//   - "failed to install" (a short npm outage, #5529) is retried; when the tries run out it fails,
//     even if the model's line is present (a half-installed pi is not trusted);
//   - the match is exact per column, so `mistral-5` never matches `mistral-5-flash`.
// Waits (seconds, space-separated) come from EVAL_GOLDEN_LIST_WAITS (default `30 60 120`);
// attempts = waits + 1. Node built-ins only.
//
//   node scripts/eval-golden/list-model.mjs --provider mistral --model mistral-5-flash
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

/** PURE. True when one line of `output` has columns [0] === provider and [1] === model. */
export function findModel(output, provider, model) {
  return String(output)
    .split('\n')
    .some((line) => {
      const cols = line.trim().split(/\s+/)
      return cols[0] === provider && cols[1] === model
    })
}

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--provider') args.provider = argv[++i]
    else if (argv[i] === '--model') args.model = argv[++i]
  }
  return args
}

function waits() {
  const raw = process.env.EVAL_GOLDEN_LIST_WAITS ?? '30 60 120'
  return raw.trim() === '' ? [] : raw.trim().split(/\s+/).map(Number)
}

const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000))

/** Runs the preflight; returns the exit code. */
export async function main(argv) {
  const { provider, model } = parseArgs(argv)
  if (!provider || !model) {
    console.error('::error::list-model.mjs needs --provider <name> --model <id>')
    return 1
  }
  const w = waits()
  const attempts = w.length + 1
  let output = ''
  for (let attempt = 1; attempt <= attempts; attempt++) {
    // why: the verdict comes from the output text, never pi's exit code (pi exits 0 even on a failed install)
    const r = spawnSync('pi', ['--approve', '--list-models'], { encoding: 'utf8' })
    output = `${r.stdout ?? ''}${r.stderr ?? ''}`
    if (output.includes('failed to install')) {
      if (attempt < attempts) {
        console.log(`pi extension install failed on attempt ${attempt} — retrying in ${w[attempt - 1]}s`)
        await sleep(w[attempt - 1])
        continue
      }
      console.log(output.split('\n').slice(-30).join('\n'))
      console.log('::error::pi extensions failed to install')
      return 1
    }
    if (findModel(output, provider, model)) {
      if (attempt > 1) console.log(`::notice::pi extensions installed on attempt ${attempt}`)
      console.log(`preflight: pi lists ${provider} ${model}`)
      return 0
    }
    break
  }
  console.log(output.split('\n').slice(-30).join('\n'))
  console.log(`::error::pi does not list model ${model} for provider ${provider}`)
  return 1
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  process.exitCode = await main(process.argv.slice(2))
}
