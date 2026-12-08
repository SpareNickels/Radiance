// Tuning across an OpenWebRX's band setups ("profiles"). A receiver shows one slice at a time, so asking for a
// frequency in another slice means switching to the setup that covers it first. The ranges come from the
// receiver's status page, saved by the catalog check.

import { useKiwiDetails } from '../backends/kiwi/kiwiDetails'
import { useReceiverStore } from '../store/receiverStore'
import { getHealth } from './receiverCatalog'

export interface ProfileRange { id: string; name: string; lo: number; hi: number }

/** Each band setup of the connected receiver with its frequencies; empty when unknown (or not an OpenWebRX). */
export async function profileRanges(): Promise<ProfileRange[]> {
  const st = useReceiverStore.getState()
  const { profiles, zoomMax } = useKiwiDetails.getState().details
  if (zoomMax !== 0 || !profiles?.length) return []
  const h = await getHealth()
  const known = h?.receivers[`${st.kiwiHost}:${st.kiwiPort}`]?.profiles ?? []
  const byName = new Map(known.map(p => [p.name, p]))
  return profiles.flatMap(p => { const r = byName.get(p.name); return r ? [{ id: p.id, name: p.name, lo: r.lo, hi: r.hi }] : [] })
}

/** The setup that covers `hz` best (the narrowest one, so a specific band beats a broad one), or null. */
export function coveringProfile(list: ProfileRange[], hz: number): ProfileRange | null {
  const hits = list.filter(p => hz >= p.lo && hz <= p.hi)
  return hits.sort((a, b) => (a.hi - a.lo) - (b.hi - b.lo))[0] ?? null
}

/**
 * Make sure the receiver is showing a band that contains `hz`, switching setups if needed.
 * Resolves true when the frequency is reachable (already there, or the switch arrived), false if no setup covers it
 * or the receiver did not switch in time.
 */
export async function ensureBandFor(hz: number): Promise<boolean> {
  const d = useKiwiDetails.getState().details
  if (d.zoomMax !== 0) return true                              // a Kiwi covers everything it can tune
  const inBand = (r?: [number, number]) => !!r && hz >= r[0] && hz <= r[1]
  if (inBand(d.rangeHz)) return true
  const p = coveringProfile(await profileRanges(), hz)
  if (!p) return false
  useReceiverStore.getState().kiwiSelectProfile(p.id)
  return new Promise<boolean>(resolve => {
    const done = (ok: boolean) => { unsub(); clearTimeout(timer); resolve(ok) }
    const unsub = useKiwiDetails.subscribe(s => { if (inBand(s.details.rangeHz)) done(true) })
    const timer = setTimeout(() => done(false), 10_000)
  })
}
