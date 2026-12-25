import { useSyncExternalStore } from 'react'
import { CHANGELOG, APP_VERSION } from './appInfo'

// "What's new" is shown once per device after an update (and on a device's first visit), then stays out of the way.
// Everything is kept in this browser, so each phone, browser and Radiance window decides for itself.
// Opt out with the Settings toggle or the "don't show again" box on the dialog; the What's new button always works.

const SEEN = 'radiance.seenVersion.v1'
const OFF  = 'radiance.whatsNewOff.v1'

const read = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
const write = (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v) } catch { /* private mode */ } }

const subs = new Set<() => void>()
const emit = () => { version++; subs.forEach(f => f()) }
let version = 0
const subscribe = (cb: () => void) => { subs.add(cb); return () => { subs.delete(cb) } }

/** The newest changelog entry only: from its "## vX" heading up to the next one. */
export const LATEST_NOTES = (CHANGELOG.match(/^##\s+v[\s\S]*?(?=^##\s|(?![\s\S]))/m)?.[0] ?? '').trim()

const HIGHLIGHTS = /^### Summary\s*\n([\s\S]*?)(?=^###? |(?![\s\S]))/m
/** The entry's heading line ("v0.10.0 · December 11, 2026"), its short "Summary" (one to three sentences), and everything else. */
export const LATEST_TITLE = LATEST_NOTES.match(/^##\s+(.*)/)?.[1] ?? ''
export const LATEST_HIGHLIGHTS = LATEST_NOTES.match(HIGHLIGHTS)?.[1].trim() ?? ''
export const LATEST_REST = LATEST_NOTES.replace(/^##\s+.*\n/, '').replace(HIGHLIGHTS, '').trim()

const due = () => !!APP_VERSION && read(OFF) !== '1' && read(SEEN) !== APP_VERSION

/** True while this device has not yet seen the current version's notes (and has not opted out). */
export const useWhatsNewDue = () => useSyncExternalStore(subscribe, () => `${version}:${due()}`, () => 'x:false').endsWith('true')

/** The dialog was dismissed: remember this version, and optionally stop showing them on updates. */
export function dismissWhatsNew(dontShowAgain: boolean) {
  write(SEEN, APP_VERSION)
  if (dontShowAgain) write(OFF, '1')
  emit()
}

export const useWhatsNewEnabled = () => useSyncExternalStore(subscribe, () => `${version}:${read(OFF) !== '1'}`, () => 'x:true').endsWith('true')
export function setWhatsNewEnabled(on: boolean) { write(OFF, on ? null : '1'); emit() }
