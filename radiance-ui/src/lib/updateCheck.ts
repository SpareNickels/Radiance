import { useSyncExternalStore } from 'react'

// A phone's home-screen app has no reload button and can sit in memory for days, so after a redeploy it
// keeps running the old build. We compare the build we loaded with what the server serves now.
// Coming back from the background reloads straight away (nothing is on screen to lose); while the app is in
// use we only offer a banner, so a reload never cuts off audio mid-listen.

const SCRIPT = /\/assets\/index-[^"']+\.js/
const loaded = typeof document === 'undefined' ? null
  : document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/index-"]')?.getAttribute('src') ?? null

let available = false
const subs = new Set<() => void>()
const set = (v: boolean) => { if (available !== v) { available = v; subs.forEach(f => f()) } }
export const useUpdateAvailable = () => useSyncExternalStore(
  cb => { subs.add(cb); return () => { subs.delete(cb) } }, () => available, () => false)

async function check(): Promise<boolean> {
  if (!loaded) return false          // dev server: nothing hashed to compare
  try {
    const r = await fetch('/', { cache: 'no-store' })
    const m = SCRIPT.exec(await r.text())
    return !!m && !loaded.endsWith(m[0])
  } catch { return false }           // offline: try again later
}

let started = false
export function initUpdateCheck(): void {
  if (started || !loaded) return
  started = true
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible' && await check()) location.reload()
  })
  setInterval(async () => { if (document.visibilityState === 'visible' && await check()) set(true) }, 5 * 60_000)
}
