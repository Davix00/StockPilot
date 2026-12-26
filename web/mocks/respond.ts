export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })

export const problem = (status: number, title: string, detail?: string, errors?: Record<string, string[]>) =>
  new Response(JSON.stringify({ title, status, detail, errors, traceId: '00-5f0c2a8e6b1d4c39a7e2f4d1c0b98a76-3b1f6e2d9c84a705-00' }), {
    status,
    headers: { 'Content-Type': 'application/problem+json' },
  })

export function paged<T>(rows: T[], query: URLSearchParams) {
  const page = Number(query.get('page') ?? 1)
  const pageSize = Number(query.get('pageSize') ?? 25)
  return json({
    items: rows.slice((page - 1) * pageSize, page * pageSize),
    page,
    pageSize,
    totalCount: rows.length,
    totalPages: Math.ceil(rows.length / pageSize),
  })
}

/** Rows whose fields equal the query's parameters; an absent parameter filters nothing. */
export function matching<T extends object>(rows: T[], query: URLSearchParams, fields: Record<string, keyof T>) {
  return rows.filter((row) => Object.entries(fields).every(([name, field]) => !query.has(name) || String(row[field]) === query.get(name)))
}
