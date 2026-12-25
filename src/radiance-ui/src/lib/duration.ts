/** Minutes as people say them: 20 min, 4 h, 1 h 30 min. */
export function fmtMins(m: number): string {
  if (m < 60) return `${Math.round(m)} min`
  const h = Math.floor(m / 60), r = Math.round(m - h * 60)
  return r ? `${h} h ${r} min` : `${h} h`
}
