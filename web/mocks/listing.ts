import { applyView, readFilter, sortField, type Field } from '../src/table/rules.ts'
import { json, problem } from './respond.ts'

const invalid = (key: string, code: string, field: string) =>
  problem(400, 'One or more validation errors occurred.', undefined, {
    code,
    params: { field },
    errors: { [key]: ['The list cannot be sorted or filtered like that.'] },
    errorCodes: { [key]: [{ code, params: { field } }] },
  })

/** Every property of the rows by its own name, plus the columns given, which join two of them or are not plain text. */
function fieldsOf<T extends object>(sample: T | undefined, special: Field<T>[]): Field<T>[] {
  const named = new Set(special.map((field) => field.field))
  const plain = Object.entries(sample ?? {}).flatMap(([name, value]): Field<T>[] =>
    named.has(name) || typeof value === 'object'
      ? []
      : [{ field: name, kind: typeof value === 'number' ? 'number' : 'text', value: (row) => (row as Record<string, string | number | null>)[name] }],
  )
  return [...special, ...plain]
}

/** The rows that `sort` and every `f.field` ask for, or the 400 that says what cannot be read. */
export function listed<T extends object>(rows: T[], query: URLSearchParams, special: Field<T>[]): T[] | Response {
  const fields = fieldsOf(rows[0], special)
  const sort = query.get('sort') || null
  // Without rows there is nothing to know the names from.
  if (rows.length === 0) return rows
  if (sort && !fields.some((field) => field.field === sortField(sort))) return invalid('sort', 'unknown_sort', sortField(sort) ?? '')
  const filters: Record<string, string> = {}
  for (const [key, text] of query) {
    if (!key.startsWith('f.') || text.trim() === '') continue
    const name = key.slice(2)
    const field = fields.find((f) => f.field === name)
    if (!field) return invalid(key, 'unknown_filter', name)
    if (text.length > 100 || !readFilter(field, text)) return invalid(key, 'invalid_filter', name)
    filters[name] = text
  }
  return applyView(rows, fields, { sort, filters })
}

/** A page of the rows asked for, with the totals of all of them. */
export function listPage<T extends object>(rows: T[], query: URLSearchParams, special: Field<T>[], totals: (rows: T[]) => object = () => ({})) {
  const found = listed(rows, query, special)
  if (found instanceof Response) return found
  const page = Number(query.get('page') ?? 1)
  const pageSize = Number(query.get('pageSize') ?? 25)
  return json({
    items: found.slice((page - 1) * pageSize, page * pageSize),
    page,
    pageSize,
    totalCount: found.length,
    totalPages: Math.ceil(found.length / pageSize),
    ...totals(found),
  })
}

/** Codes are read from the rows of a list of names. */
export const codes = (values: readonly string[]) => values.map((value) => ({ value }))
