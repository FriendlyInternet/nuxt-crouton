#!/usr/bin/env node
// The `answer` step of automerge-epic-subpr.yml (#5129): on an owner `ok` (issue_comment), turn the `merge`
// step's facts into one outcome line for the `ok-receipt` job in on-comment.yml. Thin CLI over
// scripts/lib/ok-sweep-answer.mjs. A missing module or bad JSON fails the step loudly (no fallback).
//
// Env: FACTS (the merge step's `facts` output, JSON) · GITHUB_OUTPUT
import { appendFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { okSweepAnswer } from './lib/ok-sweep-answer.mjs'

const outcome = okSweepAnswer(JSON.parse(process.env.FACTS || '{}'))
console.log(`ok-sweep-answer: ${outcome}`)
// Heredoc form, in case a value (an error message) holds a newline.
const eof = `EOF_${randomUUID()}`
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `outcome<<${eof}\n${outcome}\n${eof}\n`)
