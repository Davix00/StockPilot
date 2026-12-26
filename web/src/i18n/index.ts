import { en, type Messages } from './en.tsx'
import { es } from './es.tsx'
import { language, useLanguage, type Language } from './language.ts'

export type { Messages }
export const dictionaries: Record<Language, Messages> = { en, es }

/** The texts in the language in use, for functions called while a component renders. */
export const messages = () => dictionaries[language()]

/** The texts for a component, which renders again when the language changes. */
export const useMessages = () => dictionaries[useLanguage()]

export const pageTitle = (name: string) => `${name} - StockPilot`
