import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useMessages } from '../i18n/index.ts'
import { date, dayMonth } from '../ui/format.ts'
import { isoDate } from '../ui/params.ts'
import type { FilterOption, HeadColumn } from './columns.ts'
import { Floating } from './Floating.tsx'
import { canRead, MAX_FILTER, readDays, readList, writeDays } from './rules.ts'
import type { View } from './view.ts'

const TYPING_MS = 300

interface FilterFieldProps<T> {
  column: HeadColumn<T> & { field: string }
  view: View
  /** The API could not read it. */
  refused?: boolean
  /** In the panel there is room for the whole control; in the head of a table, lists and dates open under a button. */
  inPanel?: boolean
}

/** The filter of one column. */
export function FilterField<T>({ column, view, refused = false, inPanel = false }: FilterFieldProps<T>) {
  const t = useMessages().table
  const { field, head, kind = 'text', options = [] } = column
  const value = view.filters[field] ?? ''
  const label = t.filterBy(head)
  const set = (text: string) => view.setFilter(field, text)

  if (kind === 'text' || kind === 'number') return <TypedFilter column={column} view={view} refused={refused} label={label} />
  // Only a link written by hand can hold a day or a value that does not exist.
  const wrong = refused || !canRead(column, value)

  const content = kind === 'list' ? <Options options={options} value={value} onChange={set} onShown={column.onOptions} /> : <DayRange value={value} onChange={set} />
  if (inPanel) {
    return (
      <div role="group" aria-label={label} className="filter-whole">
        {content}
        {wrong && <p className="error">{t.unreadable}</p>}
      </div>
    )
  }
  return (
    <DropDown label={label} shown={kind === 'list' ? listText(value, options, t.chosen) : daysText(value)} any={column.anyText ?? t.any} wrong={wrong}>
      {content}
    </DropDown>
  )
}

function listText(value: string, options: readonly FilterOption[], chosen: (n: number) => string) {
  const codes = readList(value)
  return codes.length > 1 ? chosen(codes.length) : (options.find((option) => option.value === codes[0])?.label ?? value)
}

function daysText(value: string) {
  const days = value && readDays(value)
  if (!days) return value
  const { from, to } = days
  if (from === to && from) return dayMonth(from)
  return from && to ? `${dayMonth(from)} – ${dayMonth(to)}` : from ? `≥ ${dayMonth(from)}` : to ? `≤ ${dayMonth(to)}` : ''
}

/** Text and numbers: applies when the typing pauses, on Enter and on leaving the field. */
function TypedFilter<T>({ column, view, refused, label }: { column: HeadColumn<T> & { field: string }; view: View; refused: boolean; label: string }) {
  const t = useMessages().table
  const { field, kind } = column
  const value = view.filters[field] ?? ''
  const [draft, setDraft] = useState<string | null>(null)
  const [focused, setFocused] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const hintId = useId()
  useEffect(() => () => clearTimeout(timer.current), [])

  const text = draft ?? value
  const wrong = !canRead(column, text) || (refused && text === value)
  const apply = (typed: string) => {
    clearTimeout(timer.current)
    // What cannot be read says so and leaves the rows as they were.
    if (canRead(column, typed) && typed.trim() !== value) view.setFilter(field, typed.trim(), true)
  }
  const hint = wrong || (kind === 'number' && focused)

  return (
    <>
      <input
        ref={input}
        type="search"
        size={1}
        autoComplete="off"
        maxLength={MAX_FILTER}
        aria-label={label}
        aria-invalid={wrong || undefined}
        aria-describedby={hint ? hintId : undefined}
        value={text}
        onFocus={() => setFocused(true)}
        onChange={(event) => {
          const typed = event.target.value
          setDraft(typed)
          clearTimeout(timer.current)
          timer.current = setTimeout(() => apply(typed), TYPING_MS)
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          // It may be inside a form that must not be sent.
          event.preventDefault()
          apply(event.currentTarget.value)
        }}
        onBlur={(event) => {
          const typed = event.target.value
          setFocused(false)
          if (draft !== null) apply(typed)
          setDraft(canRead(column, typed) ? null : typed)
        }}
      />
      {hint && (
        <Floating anchor={input} className={wrong ? 'filter-hint wrong' : 'filter-hint'} id={hintId}>
          {wrong ? (kind === 'number' ? t.unreadableNumber : t.unreadable) : t.numberHint}
        </Floating>
      )}
    </>
  )
}

function DropDown({ label, shown, any, wrong, children }: { label: string; shown: string; any: string; wrong: boolean; children: React.ReactNode }) {
  const t = useMessages().table
  const errorId = useId()
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const close = useCallback(() => setOpen(false), [])
  return (
    <div
      className="filter-drop"
      onBlur={(event) => event.relatedTarget && !event.currentTarget.contains(event.relatedTarget) && close()}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return
        // Only this closes, not the dialog or the panel around it.
        event.preventDefault()
        event.stopPropagation()
        close()
        button.current?.focus()
      }}
    >
      <button
        ref={button}
        type="button"
        className={wrong ? 'wrong' : shown ? 'active' : undefined}
        aria-describedby={wrong ? errorId : undefined}
        aria-expanded={open}
        aria-label={`${label}: ${shown || any}`}
        title={shown || undefined}
        onClick={() => setOpen(!open)}
      >
        <span>{shown || any}</span>
      </button>
      {wrong && !open && (
        <Floating anchor={button} className="filter-hint wrong" id={errorId}>
          {t.unreadable}
        </Floating>
      )}
      {open && (
        <Floating anchor={button} className="filter-box" onClose={close} label={label}>
          {children}
        </Floating>
      )}
    </div>
  )
}

interface OptionsProps {
  options: readonly FilterOption[]
  value: string
  onChange: (text: string) => void
  onShown?: (open: boolean) => void
}

function Options({ options, value, onChange, onShown }: OptionsProps) {
  const chosen = readList(value)
  useEffect(() => {
    onShown?.(true)
    return () => onShown?.(false)
  }, [onShown])
  return (
    <ul className="filter-options">
      {options.map((option) => (
        <li key={option.value}>
          <label>
            <input
              type="checkbox"
              checked={chosen.includes(option.value)}
              onChange={(event) =>
                // In the order of the list, so that the same choice is always the same address.
                onChange(
                  options
                    .filter((other) => (other.value === option.value ? event.target.checked : chosen.includes(other.value)))
                    .map((other) => other.value)
                    .join(','),
                )
              }
            />
            <span>{option.label}</span>
            {option.count !== undefined && <span className="count">{option.count}</span>}
          </label>
        </li>
      ))}
    </ul>
  )
}

function DayRange({ value, onChange }: { value: string; onChange: (text: string) => void }) {
  const t = useMessages().table
  const { from, to } = (value && readDays(value)) || { from: null, to: null }
  // An end before the start moves the start, and the other way round.
  return (
    <div className="filter-days">
      <Day label={t.from} value={from} onChange={(day) => onChange(writeDays({ from: day, to: day && to && to < day ? day : to }))} />
      <Day label={t.to} value={to} onChange={(day) => onChange(writeDays({ from: day && from && from > day ? day : from, to: day }))} />
    </div>
  )
}

/** A day still being typed is not applied; an empty one leaves that end open. */
function Day({ label, value, onChange }: { label: string; value: string | null; onChange: (day: string | null) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <label>
      {label}
      <input
        type="date"
        title={value ? date(value) : undefined}
        value={draft ?? value ?? ''}
        onChange={(event) => {
          setDraft(event.target.value)
          const day = isoDate(event.target.value)
          if (day !== value && (day || event.target.value === '')) onChange(day)
        }}
        onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()}
        onBlur={() => setDraft(null)}
      />
    </label>
  )
}
