type Params = Record<string, string | number | boolean | null | undefined>

interface Problem {
  title?: string
  detail?: string
  traceId?: string
  errors?: Record<string, string[]>
}

/** A failed call. `status` is 0 when no answer arrived at all. */
export class ApiError extends Error {
  readonly status: number
  readonly title: string
  readonly detail: string | undefined
  readonly traceId: string | undefined

  constructor(status: number, problem: Problem = {}) {
    const title = problem.title ?? defaultTitle(status)
    super(title)
    this.name = 'ApiError'
    this.status = status
    this.title = title
    this.detail = problem.detail ?? (problem.errors ? Object.values(problem.errors).flat().join(' ') : undefined)
    this.traceId = problem.traceId
  }
}

function defaultTitle(status: number) {
  if (status === 0) return 'The server did not answer'
  if (status === 401) return 'Your session has ended'
  if (status === 403) return 'Your role does not allow this'
  return `The server answered with an error (${status})`
}

export function buildUrl(path: string, params: Params = {}) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && value !== '') query.set(key, String(value))
  }
  const text = query.toString()
  return `/api${path}${text ? `?${text}` : ''}`
}

async function readProblem(response: Response): Promise<Problem> {
  try {
    const body: unknown = await response.json()
    return typeof body === 'object' && body !== null ? body : {}
  } catch {
    return {}
  }
}

async function request<T>(method: 'GET' | 'POST', url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, {
      method,
      signal,
      credentials: 'same-origin',
      headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new ApiError(0, { detail: 'Check your connection and try again.' })
  }
  if (!response.ok) throw new ApiError(response.status, await readProblem(response))
  if (response.status === 204) return undefined as T
  try {
    return (await response.json()) as T
  } catch {
    // For example an HTML page from a proxy in front of the API.
    throw new ApiError(response.status, { title: 'The server sent an answer this page cannot read' })
  }
}

export const api = {
  get: <T>(path: string, params?: Params, signal?: AbortSignal) => request<T>('GET', buildUrl(path, params), undefined, signal),
  post: <T>(path: string, params?: Params, body?: unknown) => request<T>('POST', buildUrl(path, params), body),
}
