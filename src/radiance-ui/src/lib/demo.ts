// Demo mode: the app with a pretend radio and nothing else. No server, no local radio, no public receivers.
// On in a demo build (`npm run build:demo`), in `npm run demo`, or on a dev server with ?demo in the address.

export const DEMO: boolean = import.meta.env.VITE_DEMO === 'true'
  || (import.meta.env.DEV && typeof location !== 'undefined' && new URLSearchParams(location.search).has('demo'))

/** The address of a file in public/, wherever the app is hosted (the demo may sit at a nested path such as /demo/). */
export const publicUrl = (path: string) => import.meta.env.BASE_URL + path

/** Stands where a web receiver's address would. */
export const DEMO_RECEIVER = { host: 'demo', port: 0, secure: false }
