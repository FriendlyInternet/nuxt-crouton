#!/usr/bin/env node
// block-compile.mjs — does the model's block component compile? (#6134, epic #5732)
//
//   node scripts/eval-golden/block-compile.mjs <file.vue> --out <json>
//
// Run from the checkout in eval-golden.yml's score job, BEFORE the test site starts: it needs the
// installed @vue/compiler-sfc, and it only parses and compiles the file, never runs it. Parse +
// template come from scripts/verify-touched-compiles.mjs (unchanged, its other callers keep their
// rule); this adds `compileScript`, which is the only step that catches a broken `<script setup>`.
//
// A props type that needs a file lookup (an imported type, an `interface … extends` one, a global
// type) throws without file access and the site's generated .nuxt/ types; Nuxt compiles such a file,
// so those messages (TYPE_LOOKUP_MESSAGES) are not errors: `propsNotChecked: true` instead.
//
// Writes `{ errors: string[], propsNotChecked: boolean }` to --out and EXITS 0 once it has started on
// the model's file, whatever that file holds: the score job runs `bash -e`, so a non-zero exit would
// skip every later step and the row would read "scoring did not finish". Exit 1 only for our own
// faults: a missing argument, a missing --out folder, or @vue/compiler-sfc failing to import.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { errText, sfcErrors } from '../verify-touched-compiles.mjs'

export const BLOCK_ID = 'locations-directory'
export const TYPE_LOOKUP_MESSAGES = ['No fs option provided to `compileScript`', 'Unresolvable type reference', 'Failed to resolve']

/** Errors of one SFC source: parse + template, then the script. Never throws. */
export function compileErrors(source, filename, compiler) {
  try {
    const errors = sfcErrors(source, filename, compiler)
    if (errors.length) return { errors, propsNotChecked: false }
    const { descriptor } = compiler.parse(String(source), { filename })
    if (!descriptor.script && !descriptor.scriptSetup) return { errors: [], propsNotChecked: false }
    try {
      compiler.compileScript(descriptor, { id: BLOCK_ID })
      return { errors: [], propsNotChecked: false }
    } catch (e) {
      const msg = errText(e)
      if (TYPE_LOOKUP_MESSAGES.some((m) => msg.includes(m))) return { errors: [], propsNotChecked: true }
      return { errors: [msg], propsNotChecked: false }
    }
  } catch (e) {
    return { errors: [errText(e)], propsNotChecked: false }
  }
}

export async function main(argv, { importCompiler = () => import('@vue/compiler-sfc') } = {}) {
  const { values, positionals } = parseArgs({ args: argv, options: { out: { type: 'string' } }, allowPositionals: true, strict: false })
  const file = positionals[0]
  const out = typeof values.out === 'string' ? values.out : undefined
  if (!file || !out) { console.error('usage: block-compile.mjs <file.vue> --out <json>'); return 1 }
  if (!existsSync(dirname(resolve(out)))) { console.error(`block-compile.mjs: the folder of ${out} does not exist`); return 1 }
  let compiler
  try {
    compiler = await importCompiler()
  } catch (e) {
    console.error(`block-compile.mjs: @vue/compiler-sfc did not load: ${errText(e)}`)
    return 1
  }
  let result
  try {
    result = compileErrors(readFileSync(file, 'utf8'), file, compiler)
  } catch (e) {
    result = { errors: [errText(e)], propsNotChecked: false }
  }
  writeFileSync(out, JSON.stringify(result) + '\n')
  console.log(result.errors.length ? `✗ ${file}: ${result.errors.join('; ')}` : `✓ ${file} compiles${result.propsNotChecked ? ' (props type not checked)' : ''}`)
  return 0
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) process.exit(await main(process.argv.slice(2)))
