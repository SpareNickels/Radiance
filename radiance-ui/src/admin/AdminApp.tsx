import { useState } from 'react'
import { hasHost } from '../lib/host'
import UsersPanel from '../components/rack/UsersPanel'
import { GeneralTab, UpdatesTab, DataTab } from './ServerTabs'
import SharingTab from './SharingTab'
import RadioTab from './RadioTab'

type Tab = 'general' | 'radio' | 'sharing' | 'people' | 'updates' | 'data'
const TABS: [Tab, string][] = [['general', 'General'], ['radio', 'Radio'], ['sharing', 'Sharing'], ['people', 'People & sign-in'], ['updates', 'Updates'], ['data', 'Data']]

/** The private name the Radiance tray serves this page under (it is not on the network). */
export const ADMIN_HOST = 'radiance-admin.example'

/**
 * The server's own settings: who may sign in, the address, updates, where data lives. It is a page of this app, but it is only
 * shown in the Radiance tray's window, which loads it straight from the install folder and does the work when asked. The server
 * has no part in it and no way to be asked to change any of this.
 */
export default function AdminApp() {
  const query = new URLSearchParams(location.search)
  const first = query.get('tab')
  const [tab, setTab] = useState<Tab>(TABS.some(([t]) => t === first) ? first as Tab : 'general')

  if (!hasHost) {
    return (
      <div className="admin-wrap"><div className="settings-panel admin-panel">
        <div className="st-head"><span>Radiance server</span></div>
        <div className="st-note">These settings open from the Radiance icon in the tray, on the computer that runs Radiance: right-click it and choose Settings. On a computer without the tray, use <code>Radiance.Server users</code> in a terminal.</div>
      </div></div>
    )
  }
  return (
    <div className="admin-wrap">
      <div className="settings-panel admin-panel" role="main" aria-label="Radiance server settings">
        <div className="st-head"><span>Radiance server</span></div>
        <div className="st-tabs" role="tablist">
          {TABS.map(([id, label]) => (
            <button key={id} role="tab" aria-selected={tab === id} className={`st-tab ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>{label}</button>
          ))}
        </div>
        {tab === 'general' && <GeneralTab />}
        {tab === 'radio' && <RadioTab />}
        {tab === 'sharing' && <SharingTab />}
        {tab === 'people' && <UsersPanel />}
        {tab === 'updates' && <UpdatesTab checkNow={query.get('check') === '1'} />}
        {tab === 'data' && <DataTab />}
      </div>
    </div>
  )
}
