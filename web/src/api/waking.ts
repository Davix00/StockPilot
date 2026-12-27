import { useSyncExternalStore } from 'react'

/**
 * The public demo sleeps when nobody uses it, in two parts. The database pauses: the API then answers 503 with a code,
 * before doing anything. And the API itself stops: the first call waits until it starts, or the host of the web app
 * gives up and answers for it. In both cases the page says that the demo is waking up and the call waits here.
 */
export type Database = { status: 'ready' } | { status: 'waking'; since: number } | { status: 'monthUsedUp' }

export const WAKING = 'databaseWaking'
export const MONTH_USED_UP = 'databaseMonthUsedUp'

const PAUSE_MS = 3_000
/** An API that is awake answers long before this, except for the few calculations, which come after other calls. */
const SLOW_MS = 4_000
/** The API stops after five minutes without calls. If it answered later than this, it is awake. */
const AWAKE_MS = 4 * 60_000
/** With no answer from the API in all this time, it is not asleep but broken. */
const UNREACHABLE_MS = 90_000
/** After giving up, errors are told as they come for a moment, instead of waiting again for each call of the page. */
const REST_MS = 15_000

const READY: Database = { status: 'ready' }
const listeners = new Set<() => void>()
let database: Database = READY
let waiting: Promise<boolean> | null = null
let lastAnswer = -Infinity
let gaveUp = -Infinity
/** The calls that are taking long. */
let slow = 0

function change(next: Database) {
  database = next
  listeners.forEach((notify) => notify())
}

const showWaking = () => database.status !== 'waking' && change({ status: 'waking', since: Date.now() })

/** Whether the silence of the API can be sleep. */
export const mayBeAsleep = () => database.status === 'waking' || (Date.now() - lastAnswer > AWAKE_MS && Date.now() - gaveUp > REST_MS)

/** An answer that is not of the API but of what stands before it. The errors of the API always have a code or a body of its own. */
export const isFromProxy = (status: number, code: string | undefined) => status === 502 || status === 504 || (status === 503 && code === undefined)

export const answered = () => {
  lastAnswer = Date.now()
}

/** Says that the demo is waking up while a call has no answer, if it can be that. It neither stops the call nor repeats it. */
export async function saySlow<T>(call: () => Promise<T>): Promise<T> {
  if (!mayBeAsleep()) return call()
  let counted = false
  const timer = setTimeout(() => {
    if (!mayBeAsleep() || database.status === 'monthUsedUp') return
    counted = true
    slow++
    showWaking()
  }, SLOW_MS)
  try {
    return await call()
  } finally {
    clearTimeout(timer)
    if (counted) {
      slow--
      // Later, because the answer can be that the database is still waking up, and the notice then stays.
      setTimeout(() => {
        if (slow === 0 && !waiting && database.status === 'waking') change(READY)
      })
    }
  }
}

async function ask(): Promise<Database['status'] | 'unreachable'> {
  try {
    const response = await fetch('/api/demo/database', { credentials: 'same-origin' })
    if (response.ok) return 'ready'
    const { code } = (await response.json().catch(() => ({}))) as { code?: string }
    if (isFromProxy(response.status, code)) return 'unreachable'
    answered()
    if (response.status !== 503) return 'ready'
    return code === MONTH_USED_UP ? 'monthUsedUp' : 'waking'
  } catch {
    return 'unreachable'
  }
}

async function wait() {
  showWaking()
  let heard = Date.now()
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, PAUSE_MS))
    const status = await ask()
    if (status === 'monthUsedUp') {
      monthUsedUp()
      return false
    }
    if (status === 'ready') {
      answered()
      change(READY)
      return true
    }
    if (status === 'waking') heard = Date.now()
    else if (Date.now() - heard > UNREACHABLE_MS) {
      gaveUp = Date.now()
      change(READY)
      return false
    }
  }
}

/** Resolves when the demo is back: true, or false when it will not be. Every call shares one wait. */
export function untilAwake() {
  waiting ??= wait().finally(() => {
    waiting = null
  })
  return waiting
}

export const monthUsedUp = () => change({ status: 'monthUsedUp' })

/** For tests, which share the module: as if the API had answered now, or as if it had been quiet for long. */
export const forgetDatabase = ({ quiet = false } = {}) => {
  lastAnswer = quiet ? -Infinity : Date.now()
  gaveUp = -Infinity
  change(READY)
}

export const useDatabase = () =>
  useSyncExternalStore((notify) => {
    listeners.add(notify)
    return () => listeners.delete(notify)
  }, () => database)
