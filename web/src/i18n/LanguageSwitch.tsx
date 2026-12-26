import { useMessages } from './index.ts'
import { languages, setLanguage, useLanguage, type Language } from './language.ts'

/** Each language by its own name, whatever the one in use. */
const names: Record<Language, string> = { es: 'Español', en: 'English' }

interface LanguageSwitchProps {
  /** Two letters each, for the top bar. */
  short?: boolean
}

export function LanguageSwitch({ short = false }: LanguageSwitchProps) {
  const t = useMessages()
  const language = useLanguage()
  return (
    <fieldset className="segmented language">
      <legend className="visually-hidden">{t.language}</legend>
      {languages.map((value) => (
        <label key={value} lang={value} title={short ? names[value] : undefined}>
          <input type="radio" name="language" value={value} aria-label={names[value]} checked={language === value} onChange={() => setLanguage(value)} />
          <span>{short ? value.toUpperCase() : names[value]}</span>
        </label>
      ))}
    </fieldset>
  )
}
