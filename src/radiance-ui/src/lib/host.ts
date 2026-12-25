// The Radiance tray's own window can offer its page a few things the web cannot: the tray's settings (port, start with Windows,
// updates) and uninstalling. It does so over WebView2's message channel, which exists only inside that window. In a browser
// there is no channel, `hasHost` is false, and the page shows only what the server alone can do.

import type { RadioCapabilities, RadioProfile } from '../types/radio'

interface Channel { postMessage: (m: unknown) => void; addEventListener: (t: 'message', h: (e: { data: HostMessage }) => void) => void }
type HostMessage = { id: string; ok: boolean; data?: unknown; error?: string } | { event: string; value?: unknown }

const channel = (window as unknown as { chrome?: { webview?: Channel } }).chrome?.webview

export const hasHost = !!channel

const waiting = new Map<string, (m: { ok: boolean; data?: unknown; error?: string }) => void>()
const listeners = new Set<(event: string, value: unknown) => void>()
let n = 0

channel?.addEventListener('message', e => {
  const m = e.data
  if ('event' in m) listeners.forEach(l => l(m.event, m.value))
  else { waiting.get(m.id)?.(m); waiting.delete(m.id) }
})

/** Ask the tray to do something. Rejects with its reason in plain words. */
export function host<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return new Promise((resolve, reject) => {
    if (!channel) { reject(new Error('This only works in the Radiance window.')); return }
    const id = String(++n)
    waiting.set(id, m => m.ok ? resolve(m.data as T) : reject(new Error(m.error ?? 'The tray could not do that.')))
    channel.postMessage({ id, cmd, args })
  })
}

export function onHostEvent(fn: (event: string, value: unknown) => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

export interface TrayState {
  port: number; openMode: 'window' | 'app' | 'browser'; useAlias: boolean; startWithWindows: boolean
  checkForUpdates: boolean; prerelease: boolean; updateSource: string
  version: string; installed: boolean; dataPath: string; address: string; serverPort: number
  pending: { version: string; notes: string } | null
}

/** How the server shares its radio (src/Radiance.Shared/Settings/ServerSettings.cs). */
export interface SharingSettings {
  idleMinutes: number; maxTurnMinutes: number; answerSeconds: number; onlyOwnersTakeFree: boolean
  maxDemodsPerPerson: number; locationNeedsSignIn: boolean; requireSignInHere: boolean
}

/** A radio the server has had connected, and what the owner has said about it. */
export interface KnownRadio { id: string; capabilities: RadioCapabilities; profile: RadioProfile | null }
