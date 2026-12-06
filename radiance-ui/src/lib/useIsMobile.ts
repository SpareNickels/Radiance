import { useSyncExternalStore } from 'react'

export const MOBILE_QUERY = '(max-width: 767px)'

export function isMobileNow(): boolean {
  return typeof window !== 'undefined' && window.matchMedia(MOBILE_QUERY).matches
}

export function useIsMobile() {
  return useSyncExternalStore(
    cb => { const m = window.matchMedia(MOBILE_QUERY); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb) },
    isMobileNow,
    () => false,
  )
}

// Three layouts: phone (1 column), tablet (up to 2), desktop (up to 6). Each keeps its own saved layout.
export type Viewport = 'phone' | 'tablet' | 'desktop'
const TABLET_QUERY = '(max-width: 1099px)'

export function viewportNow(): Viewport {
  if (typeof window === 'undefined') return 'desktop'
  if (window.matchMedia(MOBILE_QUERY).matches) return 'phone'
  return window.matchMedia(TABLET_QUERY).matches ? 'tablet' : 'desktop'
}

export function useViewport(): Viewport {
  return useSyncExternalStore(
    cb => {
      const qs = [MOBILE_QUERY, TABLET_QUERY].map(q => window.matchMedia(q))
      qs.forEach(m => m.addEventListener('change', cb))
      return () => qs.forEach(m => m.removeEventListener('change', cb))
    },
    viewportNow,
    () => 'desktop' as Viewport,
  )
}
