// A random id kept by this browser, so the server can tell that a reloaded page is the same device as before.

const KEY = 'radiance.device.v1'
let id: string | null = null

export function deviceId(): string {
  if (id) return id
  try { id = localStorage.getItem(KEY) } catch { /* private window */ }
  if (!id) {
    // Not crypto.randomUUID: it is missing on a plain http address, which is how a phone reaches this on a home network.
    id = Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('')
    try { localStorage.setItem(KEY, id) } catch { /* kept until the page closes */ }
  }
  return id
}
