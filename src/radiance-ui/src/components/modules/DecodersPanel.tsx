import { useEffect, useState } from 'react'
import { useReceiverStore } from '../../store/receiverStore'
import { useFt8Store } from '../../backends/ft8/ft8Engine'
import { useTextStore, useImageStore, modesEngine, type TextMode, type ImageMode } from '../../backends/modes/modesEngine'
import RackModule from '../rack/RackModule'
import { Ft8Body } from './Ft8Panel'
import { TextModesBody } from './TextModesPanel'
import { ImageModesBody } from './ImageModesPanel'
import { chipBtn } from './modeStyles'
import { fs } from '../../lib/fs'

type Tab = 'FT8' | 'FT4' | TextMode | ImageMode
const GROUPS: { title: string; tabs: { id: Tab; label: string }[] }[] = [
  { title: 'Digital', tabs: [{ id: 'FT8', label: 'FT8' }, { id: 'FT4', label: 'FT4' }] },
  { title: 'Text', tabs: [{ id: 'CW', label: 'CW' }, { id: 'RTTY', label: 'RTTY' }, { id: 'PSK31', label: 'PSK31' }] },
  { title: 'Pictures', tabs: [{ id: 'SSTV', label: 'SSTV' }, { id: 'WEFAX', label: 'Radiofax' }] },
]
const KEY = 'radiance.decoderTab.v1'
const isText = (t: Tab): t is TextMode => t === 'CW' || t === 'RTTY' || t === 'PSK31'
const isImage = (t: Tab): t is ImageMode => t === 'SSTV' || t === 'WEFAX'

function applyTab(t: Tab, carryOn: boolean) {
  const ft8 = useFt8Store.getState(), tx = useTextStore.getState(), im = useImageStore.getState()
  // One decoder at a time: they share one receiver, and each costs CPU.
  if (ft8.enabled) ft8.setEnabled(false)
  if (tx.enabled) tx.setEnabled(false)
  if (im.enabled) im.setEnabled(false)
  if (isText(t)) { tx.setMode(t); if (carryOn) tx.setEnabled(true) }
  else if (isImage(t)) { im.setMode(t); if (carryOn) im.setEnabled(true) }
  else {
    ft8.setMode(t === 'FT4' ? 'ft4' : 'ft8')
    if (carryOn) ft8.setEnabled(true)
  }
  modesEngine.noteRetune()
}

export default function DecodersPanel() {
  const [tab, setTab] = useState<Tab>(() => {
    const v = localStorage.getItem(KEY) as Tab | null
    return GROUPS.some(g => g.tabs.some(x => x.id === v)) ? v! : 'FT8'
  })
  const live = useReceiverStore(s => s.state.demods.length > 0)
  // (separate calls: `||` would skip hooks and break their order)
  const ft8On = useFt8Store(s => s.enabled)
  const textOn = useTextStore(s => s.enabled)
  const imageOn = useImageStore(s => s.enabled)
  const anyOn = ft8On || textOn || imageOn

  // Make the stores agree with the remembered tab (without switching anything on).
  useEffect(() => {
    if (isText(tab)) useTextStore.getState().setMode(tab)
    else if (isImage(tab)) useImageStore.getState().setMode(tab)
    else useFt8Store.getState().setMode(tab === 'FT4' ? 'ft4' : 'ft8')
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Signal Analysis can open a decoder for the signal it recognized; it has already switched the stores.
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<Tab>).detail
      if (GROUPS.some(g => g.tabs.some(x => x.id === d))) setTab(d)
    }
    window.addEventListener('radiance:decoder', on)
    return () => window.removeEventListener('radiance:decoder', on)
  }, [])

  function pick(t: Tab) {
    if (t === tab) return
    const was = useFt8Store.getState().enabled || useTextStore.getState().enabled || useImageStore.getState().enabled
    setTab(t)
    try { localStorage.setItem(KEY, t) } catch { /* ignore */ }
    applyTab(t, was)
  }

  return (
    <RackModule moduleId="DecodersPanel" title="Decoders" meta={<div className={`faceplate-led ${anyOn && live ? '' : 'off'}`} />}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
        {GROUPS.map(g => (
          <div key={g.title} style={{ display: 'flex', flexDirection: 'column', gap: 3, flex: g.tabs.length }}>
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: fs(7), letterSpacing: 2, color: 'var(--text-dim)', textTransform: 'uppercase' }}>{g.title}</div>
            <div style={{ display: 'flex', gap: 3 }}>
              {g.tabs.map(x => (
                <button key={x.id} style={{ ...chipBtn(tab === x.id), flex: 1, padding: '5px 8px' }} onClick={() => pick(x.id)}>{x.label}</button>
              ))}
            </div>
          </div>
        ))}
      </div>
      {tab === 'FT8' || tab === 'FT4' ? <Ft8Body mode={tab === 'FT4' ? 'ft4' : 'ft8'} /> : isText(tab) ? <TextModesBody /> : <ImageModesBody />}
    </RackModule>
  )
}
