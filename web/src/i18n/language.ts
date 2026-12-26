import { useSyncExternalStore } from 'react'

export const languages = ['es', 'en'] as const
export type Language = (typeof languages)[number]

/** For the browser: hyphenation, screen readers and its own translator. */
const tags: Record<Language, string> = { es: 'es-MX', en: 'en' }

const KEY = 'stockpilot.language'
const listeners = new Set<() => void>()
let current: Language | undefined

const known = (value: string | null | undefined) => languages.find((language) => language === value)

/** What was chosen before; on a first visit, the first language of the browser that the app speaks. */
function detect(): Language {
  if (typeof window === 'undefined') return 'en'
  const preferred = navigator.languages.map((tag) => known(tag.slice(0, 2).toLowerCase())).find(Boolean)
  return known(localStorage.getItem(KEY)) ?? preferred ?? 'en'
}

/** The language in use. In a component call `useMessages` or `useLanguage`, which follow a change. */
export const language = (): Language => (current ??= detect())

export function applyLanguage() {
  document.documentElement.lang = tags[language()]
}

export function setLanguage(next: Language) {
  current = next
  localStorage.setItem(KEY, next)
  applyLanguage()
  listeners.forEach((notify) => notify())
}

export const useLanguage = () =>
  useSyncExternalStore((notify) => {
    listeners.add(notify)
    return () => listeners.delete(notify)
  }, language)
