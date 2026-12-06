import type { RadioSpec } from '../../lib/radioSpecs'
import { fs } from '../../lib/fs'

const mono = { fontFamily: 'var(--font-mono)' } as const

function Row({ k, v }: { k: string; v?: string }) {
  if (!v) return null
  return (
    <div style={{ display: 'flex', gap: 8, padding: '2px 0', alignItems: 'baseline' }}>
      <span style={{ ...mono, fontSize: fs(8), letterSpacing: 1.5, textTransform: 'uppercase', color: 'var(--text-dim)', flex: '0 0 76px' }}>{k}</span>
      <span style={{ ...mono, fontSize: fs(10), color: 'var(--text-secondary)', minWidth: 0, overflowWrap: 'anywhere' }}>{v}</span>
    </div>
  )
}

/** Cheatsheet of what a radio can do, plus any live values the caller knows. */
export default function RadioSpecs({ spec, live }: { spec: RadioSpec; live?: Record<string, string | undefined> }) {
  return (
    <div style={{ marginTop: 8, borderTop: '1px solid var(--border)', paddingTop: 6 }}>
      <div style={{ ...mono, fontSize: fs(8), letterSpacing: 2, textTransform: 'uppercase', color: 'var(--text-dim)', userSelect: 'none' }}>
        Specs
      </div>
      <div style={{ marginTop: 4 }}>
        <Row k="Make" v={`${spec.make} ${spec.model}`} />
        <Row k="Tunes" v={spec.range} />
        <Row k="Bandwidth" v={spec.bandwidth} />
        <Row k="ADC" v={spec.adc} />
        <Row k="Antenna" v={spec.ports} />
        <Row k="Features" v={spec.extras.join(' · ')} />
        {live && Object.entries(live).map(([k, v]) => <Row key={k} k={k} v={v} />)}
      </div>
    </div>
  )
}
