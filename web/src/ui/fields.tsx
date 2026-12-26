import { useEffect, useRef, useState } from 'react'
import { isoDate } from './params.ts'

interface SearchFieldProps {
  label: string
  placeholder?: string
  value: string
  onChange: (value: string) => void
}

/** A text filter kept in the URL: it applies when the typing pauses, on Enter and on leaving the field. */
export function SearchField({ label, placeholder, value, onChange }: SearchFieldProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  const apply = (text: string) => {
    clearTimeout(timer.current)
    if (text.trim() !== value) onChange(text.trim())
  }

  return (
    <label>
      {label}
      <input
        type="search"
        autoComplete="off"
        maxLength={100}
        placeholder={placeholder}
        value={draft ?? value}
        onChange={(event) => {
          const text = event.target.value
          setDraft(text)
          clearTimeout(timer.current)
          timer.current = setTimeout(() => apply(text), 250)
        }}
        onKeyDown={(event) => event.key === 'Enter' && apply(event.currentTarget.value)}
        onBlur={(event) => {
          apply(event.target.value)
          setDraft(null)
        }}
      />
    </label>
  )
}

/** A day kept in the URL. A year still being typed is not applied. */
export function DateField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <label>
      {label}
      <input
        type="date"
        required
        value={draft ?? value}
        onChange={(event) => {
          setDraft(event.target.value)
          const day = isoDate(event.target.value)
          if (day && day !== value) onChange(day)
        }}
        onBlur={() => setDraft(null)}
      />
    </label>
  )
}
