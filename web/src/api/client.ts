import type { ProblemParams } from '../i18n/en.tsx'
import { answered, isFromProxy, mayBeAsleep, MONTH_USED_UP, monthUsedUp, saySlow, untilAwake, WAKING } from './waking.ts'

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

/**
 * The version of a document, always as the API wrote it. A proxy that compresses the answer marks its tag as weak (`W/`),
 * because the bytes are others. The API refuses a weak one in If-Match, and rightly; but the version is still the same.
 */
const versionOf = (response: Response) => (response.headers.get('ETag') ?? '').replace(/^W\//, '')

/** More than once, the wait does not help this call. */
const MAX_WAKINGS = 2

type Method = 'GET' | 'POST' | 'PUT'

interface RequestOptions {
  body?: unknown
  signal?: AbortSignal
  /** Sent as If-Match: the API answers 412 when the document has changed since. */
  etag?: string | null
  /** Doing it twice is the same as doing it once, so it can go again when nobody knows whether it arrived. Every GET can. */
  repeatable?: boolean
}

/**
 * Sends a call, and sends it again when it found the demo asleep. If the database was, the API says so and did nothing
 * with the call, so a change is not repeated. If it was the API itself, or the connection failed, nobody knows, and only
 * what can be repeated goes again.
 */
async function request<T>(method: Method, url: string, options: RequestOptions = {}): Promise<Versioned<T>> {
  const repeatable = options.repeatable ?? method === 'GET'
  for (let wakings = 0; ; wakings++) {
    try {
      return await saySlow(() => send<T>(method, url, options))
    } catch (error) {
      const code = error instanceof ApiError ? error.problem.code : undefined
      const silent = error instanceof ApiError && (error.status === 0 || isFromProxy(error.status, code))
      if (error instanceof ApiError && !silent) answered()
      if (code === MONTH_USED_UP) monthUsedUp()
      const asleep = code === WAKING || (silent && repeatable && mayBeAsleep())
      if (!asleep || wakings === MAX_WAKINGS || !(await untilAwake())) throw error
      options.signal?.throwIfAborted()
    }
  }
}

async function send<T>(method: Method, url: string, { body, signal, etag }: RequestOptions): Promise<Versioned<T>> {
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
  if (response.ok) answered()
  if (!response.ok) throw new ApiError(response.status, await readProblem(response))
  const version = versionOf(response)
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
  post: async <T>(path: string, params?: Params, body?: unknown, options?: Pick<RequestOptions, 'repeatable'>) =>
    (await request<T>('POST', buildUrl(path, params), { body, ...options })).data,
  /** Reads a document together with its version. */
  getVersioned: <T>(path: string, signal?: AbortSignal) => request<T>('GET', buildUrl(path), { signal }),
  /** Creates (without a version) or changes a document, and returns it with its new version. */
  change: <T>(method: 'POST' | 'PUT', path: string, etag: string | null, body?: unknown) => request<T>(method, buildUrl(path), { body, etag }),
}
