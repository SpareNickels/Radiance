import { Fragment, useEffect, useState } from 'react'
import { CALL_RE, loadPrefixTable, lookupCall, onPrefixTableReady, prefixTableReady } from '../lib/callsign'
import { showCallsign } from '../store/callsignStore'

/** Text in which anything that looks like a callsign is a small button that opens it in the Callsign module. */
export default function CallsignText({ text }: { text: string }) {
  const [, bump] = useState(0)
  useEffect(() => { void loadPrefixTable(); return onPrefixTableReady(() => bump(n => n + 1)) }, [])

  const out: React.ReactNode[] = []
  let last = 0
  for (const m of text.matchAll(CALL_RE)) {
    const call = m[1]
    // Once the prefix table is loaded, only offer a link when the prefix belongs to a real entity.
    if (prefixTableReady() && !lookupCall(call)) continue
    out.push(<Fragment key={`t${m.index}`}>{text.slice(last, m.index)}</Fragment>)
    out.push(
      <button key={`c${m.index}`} className="call-link" title={`Look up ${call}`}
              onClick={e => { e.stopPropagation(); showCallsign(call) }}>{call}</button>,
    )
    last = m.index + call.length
  }
  out.push(<Fragment key="end">{text.slice(last)}</Fragment>)
  return <>{out}</>
}
