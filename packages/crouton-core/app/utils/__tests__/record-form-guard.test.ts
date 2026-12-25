/**
 * submitAndWait — the record-form leave guard's save (#5712 T2).
 *
 * A real `<form>` in happy-dom plus a `loading` ref driven by a submit listener that copies
 * Nuxt UI's `UForm.onSubmitWrapper` (loading true → await the handler → false in `finally`).
 * A contract pin reads the installed Nuxt UI files so a Nuxt UI upgrade that changes the
 * finish signal fails here first.
 *
 * Run: pnpm --filter @fyit/crouton-core exec vitest run app/utils/__tests__/record-form-guard.test.ts
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { ref, type Ref } from 'vue'
import { submitAndWait } from '../record-form-guard'

function deferred<T = void>() {
  let res!: (v: T) => void
  let rej!: (e: unknown) => void
  const promise = new Promise<T>((r, j) => { res = r; rej = j })
  return { promise, resolve: res, reject: rej }
}

const forms: HTMLFormElement[] = []
afterEach(() => {
  while (forms.length) forms.pop()!.remove()
})

/** A form with one input; `onSubmit` behaves like UForm's onSubmitWrapper around `handler` */
function makeForm(opts: { required?: boolean, value?: string, handler?: () => Promise<unknown>, loadingAuto?: boolean } = {}) {
  const form = document.createElement('form')
  const input = document.createElement('input')
  input.name = 'name'
  if (opts.required) input.required = true
  input.value = opts.value ?? ''
  form.appendChild(input)
  document.body.appendChild(form)
  forms.push(form)

  const loading = ref(false)
  const submits = { count: 0 }
  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    submits.count++
    loading.value = opts.loadingAuto !== false
    try {
      await opts.handler?.()
    } catch {
      // the generated handleSubmit swallows its errors
    } finally {
      loading.value = false
    }
  })
  return { form, input, loading, submits }
}

const never = new Promise<void>(() => {})

async function settled(p: Promise<unknown>): Promise<boolean> {
  let done = false
  p.then(() => { done = true })
  await new Promise(r => setTimeout(r, 0))
  return done
}

describe('submitAndWait (#5712 T2)', () => {
  it('resolves only after a successful submit has finished', async () => {
    const d = deferred()
    const { form, loading, submits } = makeForm({ handler: () => d.promise })
    const p = submitAndWait(form, loading, never)
    expect(submits.count).toBe(1)
    expect(loading.value).toBe(true)
    expect(await settled(p)).toBe(false)
    d.resolve()
    await p
    expect(loading.value).toBe(false)
  })

  it('resolves only after a failed submit has finished', async () => {
    const d = deferred()
    const { form, loading } = makeForm({ handler: () => d.promise })
    const p = submitAndWait(form, loading, never)
    expect(await settled(p)).toBe(false)
    d.reject(new Error('500'))
    await p
    expect(loading.value).toBe(false)
  })

  it('an empty required field: reports validity, resolves at once, no submit event', async () => {
    const { form, loading, submits } = makeForm({ required: true })
    const report = vi.spyOn(form, 'reportValidity')
    await submitAndWait(form, loading, never)
    expect(report).toHaveBeenCalledOnce()
    expect(submits.count).toBe(0)
  })

  it('resolves when the form goes away mid-submit (a create closed the form)', async () => {
    const d = deferred()
    const gone = deferred()
    const { form, loading } = makeForm({ handler: () => d.promise })
    const p = submitAndWait(form, loading, gone.promise)
    expect(await settled(p)).toBe(false)
    gone.resolve()
    await p
    expect(loading.value).toBe(true)
  })

  it('no loading injected: submits and resolves at once', async () => {
    const { form, submits } = makeForm({ handler: () => never })
    await submitAndWait(form, undefined, never)
    expect(submits.count).toBe(1)
  })

  it('loading never turns true (loadingAuto off): resolves at once', async () => {
    const { form, loading, submits } = makeForm({ handler: () => never, loadingAuto: false })
    await submitAndWait(form, loading as Readonly<Ref<boolean>>, never)
    expect(submits.count).toBe(1)
  })
})

describe('Nuxt UI form contract the guard relies on (#5712 T2)', () => {
  const runtime = resolve(import.meta.dirname, '../../../node_modules/@nuxt/ui/dist/runtime')

  it('UForm resets loading in the finally of onSubmitWrapper and provides it', () => {
    const src = readFileSync(resolve(runtime, 'components/Form.vue'), 'utf8')
    const start = src.indexOf('async function onSubmitWrapper')
    expect(start).toBeGreaterThan(-1)
    const body = src.slice(start, src.indexOf('\n}\n', start))
    expect(body).toMatch(/loading\.value = !!props\.loadingAuto/)
    expect(body).toMatch(/await props\.onSubmit\?\.\(event\)/)
    expect(body).toMatch(/finally\s*\{\s*loading\.value = false;?\s*\}/)
    expect(src).toMatch(/provide\(formLoadingInjectionKey, readonly\(loading\)\)/)
  })

  it('useFormField exports formLoadingInjectionKey', () => {
    const src = readFileSync(resolve(runtime, 'composables/useFormField.js'), 'utf8')
    expect(src).toMatch(/export const formLoadingInjectionKey/)
  })
})
