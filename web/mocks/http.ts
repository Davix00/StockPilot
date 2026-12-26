// Answers shaped like the API's, for the mock.
export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })

export const problem = (status: number, title: string, detail?: string, extensions = {}) =>
  new Response(JSON.stringify({ title, status, detail, traceId: '00-5f0c2a8e6b1d4c39a7e2f4d1c0b98a76-3b1f6e2d9c84a705-00', ...extensions }), {
    status,
    headers: { 'Content-Type': 'application/problem+json' },
  })

export const sum = <T>(rows: T[], pick: (row: T) => number) => Math.round(rows.reduce((total, row) => total + pick(row), 0) * 100) / 100
