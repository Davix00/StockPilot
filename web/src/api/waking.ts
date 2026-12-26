import { useSyncExternalStore } from 'react'

/**
 * The public demo runs on a database that pauses when nobody uses it. The API then answers 503 with a code, before
 * doing anything, and the call waits here until the database is back.
 */
export type Database = { status: 'ready' } | { status: 'waking'; since: number } | { status: 'monthUsedUp' }

export const WAKING = 'databaseWaking'
export const MONTH_USED_UP = 'databaseMonthUsedUp'

const PAUSE_MS = 3_000
const READY: Database = { status: 'ready' }
const listeners = new Set<() => void>()
let database: Database = READY
let waiting: Promise<boolean> | null = null

function change(next: Database) {
  database = next
  listeners.forEach((notify) => notify())
}

async function ask(): Promise<Database['status']> {
  try {
    const response = await fetch('/api/demo/database', { credentials: 'same-origin' })
    if (response.status !== 503) return 'ready'
    const { code } = (await response.json()) as { code?: string }
    return code === MONTH_USED_UP ? 'monthUsedUp' : 'waking'
  } catch {
    // The container can restart meanwhile, and a 503 of the proxy has no JSON.
    return 'waking'
  }
}

async function wait() {
  change({ status: 'waking', since: Date.now() })
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, PAUSE_MS))
    const status = await ask()
    if (status === 'monthUsedUp') {
      monthUsedUp()
      return false
    }
    if (status === 'ready') {
      change(READY)
      return true
    }
  }
}

/** Resolves when the database is back: true, or false when it will not be until next month. Every call shares one wait. */
export function untilAwake() {
  waiting ??= wait().finally(() => {
    waiting = null
  })
  return waiting
}

export const monthUsedUp = () => change({ status: 'monthUsedUp' })

/** For tests, which share the module. */
export const forgetDatabase = () => change(READY)

export const useDatabase = () =>
  useSyncExternalStore((notify) => {
    listeners.add(notify)
    return () => listeners.delete(notify)
  }, () => database)
