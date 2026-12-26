import type { ProblemParams } from '../i18n/en.tsx'

type Params = Record<string, string | number | boolean | null | undefined>

interface Coded {
  /** Names the problem in every language; see `src/i18n/problems.ts`. */
  code: string
  params?: ProblemParams
}

interface Problem extends Partial<Coded> {
  title?: string
  detail?: string
  traceId?: string
  errors?: Record<string, string[]>
  /** The codes behind `errors`, by the same fields. */
  errorCodes?: Record<string, Coded[]>
  /** The lines behind a 409 on negative stock (at most 10; `shortageCount` has them all). */
  shortages?: { branchId: number; productId: number; sku: string; onHand: number; requested: number }[]
  shortageCount?: number
}

/** A failed call. `status` is 0 when no answer arrived at all. `problemText` says it in the language in use. */
export class ApiError extends Error {
  readonly status: number
  readonly traceId: string | undefined
  readonly problem: Problem

  constructor(status: number, problem: Problem = {}) {
    super(problem.title ?? `HTTP ${status}`)
    this.name = 'ApiError'
    this.status = status
    this.problem = problem
    this.traceId = problem.traceId
  }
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

/** A document and the version it was read at. Sending the version back stops a change from overwriting someone else's. */
export interface Versioned<T> {
  data: T
  etag: string
}

type Method = 'GET' | 'POST' | 'PUT'

interface RequestOptions {
  body?: unknown
  signal?: AbortSignal
  /** Sent as If-Match: the API answers 412 when the document has changed since. */
  etag?: string | null
}

async function request<T>(method: Method, url: string, { body, signal, etag }: RequestOptions = {}): Promise<Versioned<T>> {
  let response: Response
  try {
    response = await fetch(url, {
      method,
      signal,
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(etag ? { 'If-Match': etag } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new ApiError(0)
  }
  if (!response.ok) throw new ApiError(response.status, await readProblem(response))
  const version = response.headers.get('ETag') ?? ''
  if (response.status === 204) return { data: undefined as T, etag: version }
  try {
    return { data: (await response.json()) as T, etag: version }
  } catch {
    // For example an HTML page from a proxy in front of the API.
    throw new ApiError(response.status, { code: 'unreadableAnswer' })
  }
}

export const api = {
  get: async <T>(path: string, params?: Params, signal?: AbortSignal) => (await request<T>('GET', buildUrl(path, params), { signal })).data,
  post: async <T>(path: string, params?: Params, body?: unknown) => (await request<T>('POST', buildUrl(path, params), { body })).data,
  /** Reads a document together with its version. */
  getVersioned: <T>(path: string, signal?: AbortSignal) => request<T>('GET', buildUrl(path), { signal }),
  /** Creates (without a version) or changes a document, and returns it with its new version. */
  change: <T>(method: 'POST' | 'PUT', path: string, etag: string | null, body?: unknown) => request<T>(method, buildUrl(path), { body, etag }),
}
