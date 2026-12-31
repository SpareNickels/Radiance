import { DEMO } from './demo'
import { create } from 'zustand'
import { mayMoveRadio } from './controls'

// Who is using this Radiance? The server decides: someone at the computer that runs it is the owner without signing in,
// anyone else signs in with a username and password or with Google. If the server has no sign-in at all (static hosting,
// an older server), the page just carries on as before.

export interface Me {
  local: boolean
  signedIn: boolean
  /** Using Radiance without signing in, because the owner allows guests. */
  guest: boolean
  user: { id: string; name: string; role: 'owner' | 'viewer'; canTune: boolean } | null
  needsSetup: boolean
  google: boolean
  /** Where people reach this Radiance from outside, if the owner has said. Only told to someone signed in. */
  publicAddress?: string | null
  /** This page is on the server computer and the tray can show its server window. */
  serverWindow?: boolean
}

interface AuthState {
  status: 'loading' | 'login' | 'ready'
  me: Me | null
  refresh: () => Promise<void>
  login: (username: string, password: string) => Promise<string | null>
  logout: () => Promise<void>
  /** A guest chooses to sign in. */
  showLogin: () => void
}

export const useAuth = create<AuthState>((set, get) => ({
  status: 'loading',
  me: null,
  async refresh() {
    if (DEMO) { set({ status: 'ready', me: null }); return }   // there is no server to ask
    try {
      const r = await fetch('/api/auth/me', { cache: 'no-store' })
      if (!r.ok) { set({ status: 'ready', me: null }); return }
      const me = await r.json() as Me
      // A guest sent back from a failed Google sign-in lands on the sign-in screen, where the reason is shown.
      const back = me.guest && new URLSearchParams(location.search).has('signin')
      set({ me, status: me.signedIn && !back ? 'ready' : 'login' })
    } catch {
      set({ status: 'ready', me: null })
    }
  },
  async login(username, password) {
    const r = await api<{ ok: boolean }>('POST', '/api/auth/login', { username, password })
    if (r.error) return r.error
    await get().refresh()
    return null
  },
  showLogin() { set({ status: 'login' }) },
  async logout() {
    await api('POST', '/api/auth/logout')
    // Leave the page as it is so no radio keeps playing under a signed-out session.
    location.reload()
  },
}))

/** Is this an owner? A server without sign-in treats everyone as one. */
export const isOwner = (me: Me | null): boolean => me === null || me.user === null || me.user.role === 'owner'

/** The tray's server window can be shown from this page: an owner, on the server computer. */
export const canOpenServerSettings = (me: Me | null): boolean => !!me?.serverWindow && isOwner(me)

/** Ask the tray to show its server window. Nothing is changed through the page. Returns why not, or null. */
export async function openServerSettings(tab: 'general' | 'radio' = 'general'): Promise<string | null> {
  return (await api('POST', `/api/server-window?tab=${tab}`)).error ?? null
}

/** What this account may do, in the words shown to its owner. */
export function roleLabel(user: NonNullable<Me['user']>): string {
  return user.role === 'owner' ? 'Owner' : user.canTune ? 'Operator' : 'Listener'
}

export interface ApiResult<T> { data?: T; error?: string }

/** JSON to and from the server. A refused request comes back as an `error` in plain words, never a thrown exception. */
export async function api<T = unknown>(method: string, url: string, body?: unknown): Promise<ApiResult<T>> {
  try {
    const r = await fetch(url, {
      method, cache: 'no-store',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await r.text()
    const json = text ? JSON.parse(text) : null
    if (!r.ok) {
      if (r.status === 401) void useAuth.getState().refresh()   // the session ended: back to the sign-in screen
      return { error: json?.error ?? `The server said ${r.status}.` }
    }
    return { data: json as T }
  } catch {
    return { error: 'Could not reach the server.' }
  }
}

/**
 * May this device move the shared radio's span? See the controls; without them, owners always and operators too. A server without sign-in
 * (static hosting, an older server) leaves the page as it was, so everything is allowed there.
 */
export function canRetune(): boolean {
  // With controls, only the device holding them (or one that may pick up free ones) moves the radio.
  const may = mayMoveRadio()
  if (may !== null) return may
  const me = useAuth.getState().me
  return me === null || me.user === null || me.user.role === 'owner' || me.user.canTune
}
