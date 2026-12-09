import { useEffect, useMemo, useState } from 'react'
import RackModule, { type ModuleOption } from '../rack/RackModule'
import { fs } from '../../lib/fs'
import SegDisplay from '../ui/SegDisplay'
import { useModuleSize } from '../../lib/moduleSize'
import { useModuleSetting, useReadoutStyle } from '../../store/settingsStore'
import { HARDWARE_GLASS } from '../ui/Readout'
import { useRadioLocation } from '../../lib/location'
import { useZoneAt } from '../../lib/timezone'

const ID = 'ClockPanel'

const OPTIONS: ModuleOption[] = [
  { key: 'utc',     label: 'UTC',             type: 'toggle', default: true },
  { key: 'local',   label: 'Your local time', type: 'toggle', default: true },
  { key: 'rx',      label: 'Receiver time',   type: 'toggle', default: true },
  { key: 'look',    label: 'Style',           type: 'choice', default: 'global', choices: [['global', 'Global'], ['standard', 'Standard'], ['hardware', 'Hardware'], ['subtle', 'Subtle']] },
  { key: 'size',    label: 'Size',            type: 'choice', default: 'small',   choices: [['small', 'Small'], ['medium', 'Medium']] },
  { key: 'seconds', label: 'Seconds',         type: 'toggle', default: true },
  { key: 'h12',     label: '12-hour clock',   type: 'toggle', default: false },
  { key: 'date',    label: 'Show date',       type: 'toggle', default: false },
]

/** Re-render on every whole second (or minute when seconds are hidden), aligned to the clock edge. */
function useNow(perSecond: boolean): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    let t: number
    const step = perSecond ? 1000 : 60000
    const tick = () => { setNow(new Date()); t = window.setTimeout(tick, step - (Date.now() % step) + 5) }
    tick()
    return () => clearTimeout(t)
  }, [perSecond])
  return now
}

interface Zone { id: string; label: string; title: string; text: string; date: string }

export default function ClockPanel() {
  const [utc]     = useModuleSetting(ID, 'utc', true)
  const [local]   = useModuleSetting(ID, 'local', true)
  const [rx]      = useModuleSetting(ID, 'rx', true)
  const [look]    = useModuleSetting(ID, 'look', 'global')
  const resolved = useReadoutStyle(ID, 'look')   // what 'global' (or an unset choice) comes to
  const [size]    = useModuleSetting(ID, 'size', 'small')
  const [seconds] = useModuleSetting(ID, 'seconds', true)
  const [h12]     = useModuleSetting(ID, 'h12', false)
  const [date]    = useModuleSetting(ID, 'date', false)

  const now = useNow(seconds)
  const loc = useRadioLocation()
  const rxZone = useZoneAt(rx ? loc : null)

  const fmt = useMemo(() => {
    const make = (timeZone: string) => {
      const time = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}), hour12: h12, hourCycle: h12 ? 'h12' : 'h23' })
      const day  = new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', day: 'numeric', month: 'short' })
      const abbr = new Intl.DateTimeFormat('en-GB', { timeZone, timeZoneName: 'short' })
      return (d: Date) => ({
        text: time.format(d).replace(/\s?([ap]m)$/i, m => m.toUpperCase()),
        date: day.format(d),
        abbr: abbr.formatToParts(d).find(p => p.type === 'timeZoneName')?.value ?? '',
      })
    }
    return make
  }, [seconds, h12])

  const zones: Zone[] = []
  if (utc) { const r = fmt('UTC')(now); zones.push({ id: 'utc', label: 'UTC', title: 'Coordinated Universal Time', text: r.text, date: r.date }) }
  if (local) {
    const r = fmt(Intl.DateTimeFormat().resolvedOptions().timeZone)(now)
    zones.push({ id: 'local', label: 'Local', title: `Your local time (${r.abbr})`, text: r.text, date: r.date })
  }
  if (rx && loc) {
    if (rxZone) {
      const r = fmt(rxZone)(now)
      zones.push({ id: 'rx', label: 'Receiver', title: `Receiver local time (${rxZone.replace(/_/g, ' ')}, ${r.abbr})`, text: r.text, date: r.date })
    } else if (rxZone === null) {
      // No timezone lookup available: mean solar time from the receiver's longitude.
      const shifted = new Date(now.getTime() + loc.lon / 15 * 3600_000)
      const r = fmt('UTC')(shifted)
      zones.push({ id: 'rx', label: 'Receiver ~', title: 'Receiver time estimated from its longitude (solar time)', text: r.text, date: r.date })
    }
  }

  const minimized = useModuleSize(ID).size === 'minimized'   // folded: the title bar carries the first clock
  const big = size === 'medium'
  const subtle = look === 'subtle'
  const vfd = !subtle && resolved === 'hardware'
  const glow = !subtle && !vfd
  const glass = HARDWARE_GLASS
  const digits = {
    fontFamily: 'var(--font-mono)', fontWeight: glow ? 300 : 400, lineHeight: 1.15, whiteSpace: 'nowrap' as const,
    fontSize: fs(big ? 22 : 15), letterSpacing: glow ? 1.5 : 0.5,
    color: glow ? 'var(--accent)' : 'var(--text-secondary)',
    textShadow: glow ? '0 0 10px rgba(0,212,255,0.3)' : 'none',
    fontVariantNumeric: 'tabular-nums' as const,
  }

  return (
    <RackModule moduleId={ID} title="Clock" options={OPTIONS}
                meta={minimized && zones[0] ? <span title={zones[0].title}>{zones[0].id === 'utc' ? 'UTC ' : ''}{zones[0].text}</span> : undefined}>
      {zones.length === 0 ? (
        <div style={{ fontSize: fs(10), color: 'var(--text-dim)' }}>Turn a clock on in the ⚙ menu.</div>
      ) : (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: big ? '6px 22px' : '4px 16px', alignItems: 'baseline', ...(vfd ? glass : {}) }}>
          {zones.map(z => (
            <div key={z.id} title={z.title}>
              <div className="freq-sub" style={{ margin: 0, fontSize: fs(8), letterSpacing: 1.5, textTransform: 'uppercase', opacity: subtle ? 0.8 : 1 }}>{z.label}</div>
              {vfd ? (() => {
                const m = /^(.*?)\s?(AM|PM)$/.exec(z.text)
                return (
                  <div style={{ display: 'flex', alignItems: 'flex-end', gap: 4, padding: '3px 0 2px' }}>
                    <SegDisplay text={m ? m[1] : z.text} height={`calc(${big ? 24 : 15}px * var(--ts))`} />
                    {m && <span style={{ fontFamily: 'var(--font-mono)', fontSize: fs(8), color: 'var(--accent)', textShadow: '0 0 6px var(--accent)' }}>{m[2]}</span>}
                  </div>
                )
              })() : <div style={digits}>{z.text}</div>}
              {date && <div className="freq-sub" style={{ margin: 0, fontSize: fs(8) }}>{z.date}</div>}
            </div>
          ))}
        </div>
      )}
    </RackModule>
  )
}
