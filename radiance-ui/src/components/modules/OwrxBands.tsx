import { useEffect, useMemo, useRef, useState } from 'react'
import { useKiwiDetails } from '../../backends/kiwi/kiwiDetails'
import { useReceiverStore } from '../../store/receiverStore'
import { getHealth } from '../../lib/receiverCatalog'
import { fs } from '../../lib/fs'

// An OpenWebRX receiver is set up with several slices of spectrum (its owner's "profiles"). This lists them
// by frequency on the waterfall, so changing band does not mean leaving the display for another module.

type Range = [number, number]

const mhz = (v: number) => String(+(v / 1e6).toFixed(v < 10e6 ? 3 : 2))
/** "118.0–120.4" in MHz, or kHz for long and medium wave, or GHz past a thousand MHz. */
export function fmtBand([lo, hi]: Range): string {
  if (hi < 1e6) return `${Math.round(lo / 1e3)}–${Math.round(hi / 1e3)} kHz`
  if (lo >= 1e9) return `${+(lo / 1e9).toFixed(3)}–${+(hi / 1e9).toFixed(3)} GHz`
  return `${mhz(lo)}–${mhz(hi)} MHz`
}

export default function OwrxBands() {
  const profiles  = useKiwiDetails(s => s.details.profiles)
  const activeId  = useKiwiDetails(s => s.details.profileId)
  const rangeHz   = useKiwiDetails(s => s.details.rangeHz)
  const host      = useReceiverStore(s => s.kiwiHost)
  const port      = useReceiverStore(s => s.kiwiPort)
  const select    = useReceiverStore(s => s.kiwiSelectProfile)

  // Each setup's frequencies, learned from the receiver's status page by the catalog check (keyed by its websocket name).
  const [ranges, setRanges] = useState<Record<string, Range>>({})
  useEffect(() => {
    let live = true
    void getHealth().then(h => {
      const list = h?.receivers[`${host}:${port}`]?.profiles
      if (live) setRanges(Object.fromEntries((list ?? []).map(p => [p.name, [p.lo, p.hi] as Range])))
    })
    return () => { live = false }
  }, [host, port])

  // Switching takes a moment (the receiver retunes its hardware): show it until the new band arrives.
  const [pending, setPending] = useState<{ id: string; from: string } | null>(null)
  const bandKey = rangeHz ? `${rangeHz[0]}-${rangeHz[1]}` : ''
  useEffect(() => { if (pending && bandKey !== pending.from) setPending(null) }, [bandKey, pending])
  useEffect(() => {
    if (!pending) return
    const t = setTimeout(() => setPending(null), 8000)
    return () => clearTimeout(t)
  }, [pending])

  // Keep the active band in view in a long, scrolling list (without moving the page).
  const row = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = row.current?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (el && row.current) row.current.scrollTo({ left: el.offsetLeft - (row.current.clientWidth - el.offsetWidth) / 2, behavior: 'smooth' })
  }, [activeId, profiles, ranges])

  const items = useMemo(() => (profiles ?? []).map(p => ({ ...p, range: ranges[p.name] })), [profiles, ranges])
  const ordered = useMemo(() => [...items].sort((a, b) => (a.range?.[0] ?? Infinity) - (b.range?.[0] ?? Infinity)), [items])
  if (items.length < 2) return null

  return (
    <div ref={row} role="group" aria-label="Bands this receiver offers"
         style={{ display: 'flex', gap: 3, margin: '0 0 4px', overflowX: 'auto', flexShrink: 0, paddingBottom: 2 }}>
      {ordered.map(p => {
        const on = p.id === (pending?.id ?? activeId)
        const busy = pending?.id === p.id
        const label = p.range ? fmtBand(p.range) : p.name
        return (
          <button key={p.id} type="button" aria-pressed={on}
                  title={`${p.name}${p.range ? ` · ${fmtBand(p.range)}` : ''}${on ? '' : ' · click to switch to this band'}`}
                  onClick={() => { if (on || busy) return; setPending({ id: p.id, from: bandKey }); select(p.id) }}
                  style={{
                    flex: '0 0 auto', fontFamily: 'var(--font-mono)', fontSize: fs(9), whiteSpace: 'nowrap', cursor: on ? 'default' : 'pointer',
                    padding: '4px 8px', borderRadius: 2,
                    color: on ? 'var(--accent)' : 'var(--text-secondary)',
                    background: on ? 'var(--accent-glow)' : '#0a0d0f',
                    border: `1px solid ${on ? 'var(--accent)' : 'var(--border)'}`,
                    opacity: busy ? 0.6 : 1,
                  }}>
            {busy ? `${label} …` : label}
          </button>
        )
      })}
    </div>
  )
}
