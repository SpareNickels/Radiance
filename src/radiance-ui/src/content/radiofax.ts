// HF radiofax (weather chart) stations. Frequencies are the published CARRIER in kHz; to receive, tune USB
// 1.9 kHz below the carrier. Positions are the transmitter sites, approximate, used only to sort by distance.
// Sources: NOAA/NWS "Worldwide Marine Radiofacsimile Broadcast Schedules" and the station list at weatherfax.com.
// Schedules change; a station only transmits charts at set times, so silence on a frequency is normal.

export interface FaxStation {
  id:     string
  name:   string       // place and agency
  call:   string
  lat:    number
  lon:    number
  carriers: number[]   // kHz
}

export const FAX_STATIONS: FaxStation[] = [
  { id: 'NMF',   name: 'Boston · NOAA',        call: 'NMF',   lat: 42.08, lon: -70.72,  carriers: [4235, 6340.5, 9110, 12750] },
  { id: 'NMG',   name: 'New Orleans · NOAA',   call: 'NMG',   lat: 29.89, lon: -89.94,  carriers: [4317.9, 8503.9, 12789.9, 17146.4] },
  { id: 'NMC',   name: 'Point Reyes · NOAA',   call: 'NMC',   lat: 38.12, lon: -122.73, carriers: [4346, 8682, 12786, 17151.2, 22527] },
  { id: 'NOJ',   name: 'Kodiak · NOAA',        call: 'NOJ',   lat: 57.75, lon: -152.50, carriers: [4298, 8459, 12412.5] },
  { id: 'KVM70', name: 'Honolulu · NOAA',      call: 'KVM70', lat: 21.40, lon: -158.10, carriers: [9982.5, 11090, 16135] },
  { id: 'DDK',   name: 'Hamburg · DWD',        call: 'DDH/DDK', lat: 53.66, lon: 9.80,  carriers: [3855, 7880, 13882.5] },
  { id: 'GYA',   name: 'Northwood · UK Met',   call: 'GYA',   lat: 51.63, lon: -0.42,   carriers: [2618.5, 4610, 8040, 11086.5] },
  { id: 'JMH',   name: 'Tokyo · JMA',          call: 'JMH',   lat: 35.70, lon: 139.70,  carriers: [3622.5, 7795, 13988.5] },
]

/** USB dial frequency (Hz) for a carrier in kHz. */
export const faxDialHz = (carrierKHz: number) => Math.round((carrierKHz - 1.9) * 1000)
