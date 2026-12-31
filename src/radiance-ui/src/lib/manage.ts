import { host } from './host'
import type { ApiResult } from './auth'

// Who may sign in is managed through the Radiance tray, not through the server: the tray's window writes the files the server reads.
// These calls go over that window's message channel (see host.ts), so they only work there.

export interface PersonRow {
  id: string; username: string; displayName: string; email: string | null; role: 'owner' | 'viewer'; canTune: boolean
  disabled: boolean; hasPassword: boolean; lastLoginUtc: string | null; addedBy: string | null
}

export interface AuthSettings {
  publicAddress: string | null
  allowGuests: boolean
  googleEnabled: boolean
  googleClientId: string | null
  googleHasSecret: boolean
  allowedDomains: string[]
}

export interface PeopleState {
  users: PersonRow[]
  /** Signed in through an allowed Google domain, with no entry of their own. */
  members: { email: string; name: string | null; lastLoginUtc: string }[]
  settings: AuthSettings
}

async function call(cmd: string, args?: Record<string, unknown>): Promise<ApiResult<PeopleState>> {
  try { return { data: await host<PeopleState>(cmd, args) } }
  catch (e) { return { error: (e as Error).message } }
}

export const loadPeople = () => call('people')
export const addPerson = (body: Record<string, unknown>) => call('personAdd', body)
export const editPerson = (id: string, body: Record<string, unknown>) => call('personEdit', { id, ...body })
export const removePerson = (id: string) => call('personRemove', { id })
export const saveAuth = (body: Record<string, unknown>) => call('authSave', body)
