/** Reads values from the URL. Anything malformed counts as absent. */
export const positive = (value: string | null | undefined) => (value && /^[1-9]\d{0,8}$/.test(value) ? Number(value) : null)

export const readPage = (params: URLSearchParams, name = 'page') => positive(params.get(name)) ?? 1

export const oneOf = <T extends string>(value: string | null, options: readonly T[]) => options.find((option) => option === value) ?? null

export function isoDate(value: string | null) {
  if (!value || !/^2\d{3}-\d\d-\d\d$/.test(value)) return null
  const time = Date.parse(`${value}T00:00:00Z`)
  // Rejects the days a month does not have, which some engines roll over.
  return Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== value ? null : value
}
