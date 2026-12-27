import type { Role } from '../api/types.ts'

/**
 * The role of the last session of this browser, and when it was seen. With it the page can take its shape before the API
 * says who is there, which takes up to a minute when the database of the demo is waking up. It opens nothing: the
 * session is the cookie, and the API checks every call. index.html reads it too.
 */
const KEY = 'stockpilot.session'
/** As long as a session lasts without use: see SignInSetup.cs. */
const HOURS = 8
const roles: readonly string[] = ['Viewer', 'Buyer', 'Warehouse', 'Manager'] satisfies Role[]

export function rememberRole(role: Role | null) {
  if (role) localStorage.setItem(KEY, `${role} ${Date.now()}`)
  else localStorage.removeItem(KEY)
}

export function lastRole(): Role | null {
  const [role = '', at] = (localStorage.getItem(KEY) ?? '').split(' ')
  return roles.includes(role) && Date.now() - Number(at) < HOURS * 3_600_000 ? (role as Role) : null
}
