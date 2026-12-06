import { useSettings } from '../store/settingsStore'

// Keeps the screen on while Radiance is open.
//
// Preferred: the Screen Wake Lock API. It only exists in secure contexts (https or localhost),
// so when the page is opened over plain http on the LAN (e.g. a phone hitting the server's IP)
// we fall back to playing a tiny, silent, invisible video, which browsers treat as "watching a video".
// Both need a user gesture first on most phones, so we arm on the first tap.

type WakeLockSentinelLike = { release(): Promise<void>; addEventListener(t: 'release', cb: () => void): void }

let sentinel: WakeLockSentinelLike | null = null
let video: HTMLVideoElement | null = null
let wanted = false

async function acquire(): Promise<void> {
  if (!wanted || document.visibilityState !== 'visible') return
  const wl = (navigator as unknown as { wakeLock?: { request(t: 'screen'): Promise<WakeLockSentinelLike> } }).wakeLock
  if (wl) {
    if (sentinel) return
    try {
      sentinel = await wl.request('screen')
      sentinel.addEventListener('release', () => { sentinel = null })
      return
    } catch { /* needs a gesture, or denied: try again on the next tap */ }
  }
  if (!wl) startVideoFallback()
}

function startVideoFallback(): void {
  if (video && !video.paused) return
  try {
    if (!video) {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 16
      const ctx = canvas.getContext('2d')
      let n = 0
      // A stream that actually changes, so the browser sees a playing video.
      setInterval(() => { if (ctx) { ctx.fillStyle = n++ % 2 ? '#000' : '#010101'; ctx.fillRect(0, 0, 16, 16) } }, 1000)
      video = document.createElement('video')
      video.muted = true
      video.loop = true
      video.setAttribute('playsinline', '')
      video.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0.01;pointer-events:none;left:0;top:0'
      video.srcObject = canvas.captureStream(1)
      document.body.appendChild(video)
    }
    void video.play().catch(() => {})
  } catch { /* unsupported: nothing more we can do */ }
}

function release(): void {
  void sentinel?.release().catch(() => {})
  sentinel = null
  video?.pause()
}

function apply(on: boolean): void {
  wanted = on
  if (on) void acquire(); else release()
}

let armed = false
/** Call once at startup. Follows the "Keep screen on" setting. */
export function initKeepAwake(): void {
  if (armed) return
  armed = true
  apply(useSettings.getState().global.keepAwake)
  useSettings.subscribe((s, prev) => { if (s.global.keepAwake !== prev.global.keepAwake) apply(s.global.keepAwake) })
  // Browsers drop the lock when the tab is hidden; take it back when we return.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void acquire() })
  // The first gesture is what lets a phone grant the lock / start the video.
  const retry = () => { void acquire() }
  window.addEventListener('pointerdown', retry, { capture: true })
}
