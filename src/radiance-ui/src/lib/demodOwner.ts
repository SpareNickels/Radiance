// Whose a demodulator is. The server enforces this (only the maker and owners may change one); these say the same thing to
// the screen, so it offers only what will work.

import type { DemodDescriptor } from '../types/radio'
import { isOwner, useAuth } from './auth'
import { getConnection } from './signalr'

/** The id the server records for what this device makes. */
function myId(): string {
  const user = useAuth.getState().me?.user
  if (!user) return ''
  return user.id === 'guest' ? `guest:${getConnection().connectionId ?? ''}` : user.id
}

const amOwner = (): boolean => isOwner(useAuth.getState().me)

/** Made by this account (on this device or another). */
export const isMyDemod = (d: DemodDescriptor): boolean => !d.madeById || d.madeById === myId()

export const canChangeDemod = (d: DemodDescriptor): boolean => amOwner() || isMyDemod(d)

// Each device has its own channel, so tuning here never moves what another one (even your own) is hearing. Which one is this
// device's is remembered in the browser.
const KEY = 'radiance.demod.v1'
let fallback: string | null = null   // for a browser that will not store anything

export function rememberDeviceDemod(id: string): void {
  fallback = id
  try { localStorage.setItem(KEY, id) } catch { /* private window: kept until the page closes */ }
}

export function isDeviceDemod(d: DemodDescriptor): boolean {
  let id = fallback
  try { id ??= localStorage.getItem(KEY) } catch { /* ignore */ }
  return d.id === id && canChangeDemod(d)
}
