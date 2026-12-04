import type { CSSProperties } from 'react'

export const label8: CSSProperties = {
  fontFamily: 'var(--font-mono)', fontSize: 8, letterSpacing: 2,
  textTransform: 'uppercase', color: 'var(--text-dim)', marginBottom: 4,
}

export const chipBtn = (on: boolean, off = false): CSSProperties => ({
  fontFamily: 'var(--font-mono)', fontSize: 9, padding: '4px 0', cursor: off ? 'default' : 'pointer',
  background: on ? 'linear-gradient(180deg, #1a2e38 0%, #0e1e28 100%)' : '#0a0d0f',
  border: on ? '1px solid var(--accent-dim)' : '1px solid var(--border)',
  color: on ? 'var(--accent)' : 'var(--text-secondary)', opacity: off ? 0.4 : 1,
})

export const hint: CSSProperties = { fontFamily: 'var(--font-mono)', fontSize: 9, color: 'var(--text-dim)', marginBottom: 6 }
