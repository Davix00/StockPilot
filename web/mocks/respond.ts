export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })

export const problem = (status: number, title: string, detail?: string, extensions = {}) =>
  new Response(JSON.stringify({ title, status, detail, traceId: '00-5f0c2a8e6b1d4c39a7e2f4d1c0b98a76-3b1f6e2d9c84a705-00', ...extensions }), {
    status,
    headers: { 'Content-Type': 'application/problem+json' },
  })

/** Rows whose fields equal the query's parameters; an absent parameter filters nothing. */
export function matching<T extends object>(rows: T[], query: URLSearchParams, fields: Record<string, keyof T>) {
  return rows.filter((row) => Object.entries(fields).every(([name, field]) => !query.has(name) || String(row[field]) === query.get(name)))
}
