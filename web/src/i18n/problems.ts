import { ApiError } from '../api/client.ts'
import { messages } from './index.ts'
import { language } from './language.ts'

const own = <T extends object>(texts: T, key: string | undefined) => (key !== undefined && Object.hasOwn(texts, key) ? texts[key as keyof T] : undefined)

/**
 * An error in the language in use. The API writes in English and names each problem with a code, which picks the text
 * here. For a code this app does not know, English shows what the API wrote and Spanish says what the status means.
 */
export function problemText(error: Error): { title: string; detail?: string } {
  const texts = messages().problems
  if (!(error instanceof ApiError)) return { title: texts.unknown }
  const { status, problem } = error
  if (status === 0) return texts.noAnswer

  const asWritten = language() === 'en'
  const byField = Object.entries(problem.errors ?? {}).flatMap(([field, written]) => {
    const codes = problem.errorCodes?.[field] ?? []
    // The answer already says it as a whole.
    if (codes.length > 0 && codes.every(({ code }) => code === problem.code)) return []
    const coded = codes.flatMap(({ code, params }) => own(texts.fields, code)?.(params ?? {}) ?? [])
    return coded.length > 0 ? coded : asWritten ? written : []
  })
  const text = own(texts.codes, problem.code)
  const written = asWritten ? problem : {}
  return {
    title: text?.title ?? written.title ?? own(texts.statuses, String(status)) ?? texts.status(status),
    detail: [text ? text.detail(problem.params ?? {}) : written.detail, ...byField].filter(Boolean).join(' ') || undefined,
  }
}
