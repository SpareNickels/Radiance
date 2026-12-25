// Terms for the Radio Reference module: short, stable definitions of the words you meet while listening.
// Kept as plain data so entries are easy to add. Keep definitions to a line or two, and avoid anything
// that changes over time (schedules, live frequencies): those belong in the live modules.

export const REF_CATEGORIES = [
  'Q-codes', 'Abbreviations', 'Modes', 'Signals', 'Bands', 'Propagation', 'Digital', 'Services', 'Phonetic',
] as const
export type RefCategory = typeof REF_CATEGORIES[number]

/** One line on what each category is for, shown on the front page. */
export const REF_BLURBS: Record<RefCategory, string> = {
  'Q-codes': 'Three-letter shorthand like QSY and QTH, from Morse days',
  'Abbreviations': 'CQ, DX, 73 and the rest of operator talk',
  'Modes': 'AM, SSB, CW, FM and what a passband is',
  'Signals': 'S-meter, signal reports, dB and noise',
  'Bands': 'LF to UHF, and the amateur and broadcast bands',
  'Propagation': 'How signals travel: ionosphere, MUF, solar numbers',
  'Digital': 'FT8, WSPR, RTTY, SSTV and data modes',
  'Services': 'Time signals, beacons, utility and number stations',
  'Phonetic': 'The spelling alphabet, Alfa to Zulu',
}

export interface RefEntry {
  cat:   RefCategory
  term:  string
  def:   string
  /** Other names or spellings, so a search for either finds it. */
  also?: string
}

const e = (cat: RefCategory, term: string, def: string, also?: string): RefEntry => ({ cat, term, def, also })

export const REFERENCE: RefEntry[] = [
  // ── Q-codes (written as a statement; each is also a question when followed by "?") ──
  e('Q-codes', 'QRA', 'The name of the station.'),
  e('Q-codes', 'QRG', 'Your exact frequency.', 'frequency'),
  e('Q-codes', 'QRK', 'The readability of your signals.'),
  e('Q-codes', 'QRL', 'The frequency is busy. As a question: is it in use?', 'busy'),
  e('Q-codes', 'QRM', 'Man-made interference from other stations or equipment.', 'interference'),
  e('Q-codes', 'QRN', 'Natural interference, such as static from storms.', 'static noise'),
  e('Q-codes', 'QRO', 'Increase power. Also: operating at high power.'),
  e('Q-codes', 'QRP', 'Reduce power. Also: operating at low power, usually 5 W or less.', 'low power'),
  e('Q-codes', 'QRQ', 'Send faster.', 'speed'),
  e('Q-codes', 'QRS', 'Send more slowly.', 'speed'),
  e('Q-codes', 'QRT', 'Stop sending. Used to say you are closing down.', 'shut down'),
  e('Q-codes', 'QRU', 'I have nothing for you.'),
  e('Q-codes', 'QRV', 'I am ready.'),
  e('Q-codes', 'QRX', 'Stand by. I will call you again.', 'wait'),
  e('Q-codes', 'QRZ', 'Who is calling me?'),
  e('Q-codes', 'QSA', 'The strength of your signals, from 1 (barely) to 5 (very good).'),
  e('Q-codes', 'QSB', 'Your signals are fading.', 'fading'),
  e('Q-codes', 'QSK', 'I can hear you between my own signals (full break-in).', 'break-in'),
  e('Q-codes', 'QSL', 'I acknowledge receipt. Also the card or e-card confirming a contact.', 'confirm card'),
  e('Q-codes', 'QSO', 'A contact between two stations.', 'contact'),
  e('Q-codes', 'QSP', 'Relay a message to someone else.'),
  e('Q-codes', 'QSX', 'I am listening on this frequency.', 'split listening'),
  e('Q-codes', 'QSY', 'Change to another frequency.', 'move frequency'),
  e('Q-codes', 'QTH', 'My location.', 'location'),
  e('Q-codes', 'QTR', 'The correct time.', 'time'),

  // ── Abbreviations ──
  e('Abbreviations', 'CQ', 'A general call: "any station, please reply".', 'calling'),
  e('Abbreviations', 'CQ DX', 'A general call asking for distant stations only.'),
  e('Abbreviations', 'DX', 'A distant station, or long-distance contact. What counts as distant depends on the band.', 'distance'),
  e('Abbreviations', 'DE', '"From", as in "W1AW DE K1ABC".'),
  e('Abbreviations', 'K', 'Over: go ahead, anyone may reply.'),
  e('Abbreviations', 'KN', 'Over: go ahead, only the station I named.'),
  e('Abbreviations', 'BK', 'Break: a quick handover in a fast exchange.'),
  e('Abbreviations', 'AR', 'End of message.'),
  e('Abbreviations', 'SK', 'End of contact (a sign-off).'),
  e('Abbreviations', '73', 'Best regards. The usual friendly goodbye.', 'seventy three'),
  e('Abbreviations', '88', 'Love and kisses.'),
  e('Abbreviations', 'RR73', 'FT8 message: "received, best regards". Ends an exchange.'),
  e('Abbreviations', 'RRR', 'Received. In FT8, it confirms you got the report.'),
  e('Abbreviations', 'TU', 'Thank you.', 'tnx thanks'),
  e('Abbreviations', 'FB', 'Fine business: good, excellent.'),
  e('Abbreviations', 'OM', 'Old man: a friendly term for a male operator.'),
  e('Abbreviations', 'YL', 'Young lady: a female operator.'),
  e('Abbreviations', 'XYL', 'Wife.'),
  e('Abbreviations', 'HI', 'Laughter, in CW and text.'),
  e('Abbreviations', 'UR', 'Your, or you are.'),
  e('Abbreviations', 'PSE', 'Please.'),
  e('Abbreviations', 'AGN', 'Again: please repeat.'),
  e('Abbreviations', 'ES', 'And.'),
  e('Abbreviations', 'WX', 'Weather.'),
  e('Abbreviations', 'RIG', 'The radio equipment.'),
  e('Abbreviations', 'ANT', 'Antenna.'),
  e('Abbreviations', 'SWL', 'Shortwave listener: someone who listens without transmitting.', 'listener'),
  e('Abbreviations', 'BCL', 'Broadcast listener: a listener of international broadcast stations.'),
  e('Abbreviations', 'DXCC', 'DX Century Club: an award for contacting 100 or more "entities" (countries and similar territories).'),
  e('Abbreviations', 'DXpedition', 'A trip to a rare or remote place to be heard by DX hunters.'),
  e('Abbreviations', 'POTA', 'Parks on the Air: an activity of operating from protected parks.'),
  e('Abbreviations', 'SOTA', 'Summits on the Air: an activity of operating from mountain summits.'),

  // ── Modes ──
  e('Modes', 'AM', 'Amplitude modulation. Used by broadcasters and aircraft. The carrier plus both sidebands.'),
  e('Modes', 'USB', 'Upper sideband. Voice mode used above 10 MHz and for most digital modes.'),
  e('Modes', 'LSB', 'Lower sideband. Voice mode used below 10 MHz by convention.'),
  e('Modes', 'CW', 'Continuous wave: Morse code, sent by switching a carrier on and off.', 'morse'),
  e('Modes', 'FM', 'Frequency modulation. Used for VHF/UHF voice and broadcast radio.'),
  e('Modes', 'NFM', 'Narrow FM, about 12.5 kHz wide, for two-way radio and amateur repeaters.', 'narrow'),
  e('Modes', 'WFM', 'Wide FM, about 150 kHz wide, for FM broadcast stations.', 'wide broadcast'),
  e('Modes', 'DSB', 'Double sideband. Both sidebands without the carrier (suppressed carrier).', 'dsbsc'),
  e('Modes', 'SAM', 'Synchronous AM: locks to the carrier to reduce fading distortion.'),
  e('Modes', 'Passband', 'The slice of spectrum the demodulator passes through to the audio. Narrower hears less noise and fewer neighbors.', 'filter bandwidth'),
  e('Modes', 'BFO', 'Beat frequency oscillator: makes CW and sideband signals audible.'),

  // ── Signals ──
  e('Signals', 'RST', 'A signal report: Readability 1-5, Strength 1-9, Tone 1-9 (CW only). "59" is perfect on voice, "599" on CW.', 'report'),
  e('Signals', 'S-meter', 'Shows signal strength. S9 is 50 microvolts (-73 dBm) at the antenna. Each S-unit is 6 dB (about four times in power).', 'smeter strength'),
  e('Signals', 'S9+10', 'A signal 10 dB stronger than S9. Above S9 the meter counts in dB.'),
  e('Signals', 'SNR', 'Signal-to-noise ratio, in dB. How far the signal stands above the noise.', 'signal noise'),
  e('Signals', 'dB', 'Decibel: a ratio on a log scale. +3 dB is double the power, +10 dB is ten times.', 'decibel'),
  e('Signals', 'dBm', 'Power relative to one milliwatt. -73 dBm is S9 on HF.'),
  e('Signals', 'Noise floor', 'The level of background noise the signals sit on. It sets the weakest signal you can hear.', 'noise'),
  e('Signals', 'AGC', 'Automatic gain control: evens out loud and quiet signals. Fast for CW, slower for voice.', 'gain'),
  e('Signals', 'SINPO', 'An older report: Signal, Interference, Noise, Propagation, Overall, each rated 1-5. Used by broadcast listeners.'),
  e('Signals', 'Dynamic range', 'The span between the weakest signal a receiver can hear and the strongest it can handle without distortion.'),

  // ── Bands ──
  e('Bands', 'LF', 'Low frequency, 30-300 kHz. Ground wave, time signals, navigation.'),
  e('Bands', 'MF', 'Medium frequency, 300 kHz-3 MHz. AM broadcast. Skywave at night.', 'mediumwave'),
  e('Bands', 'HF', 'High frequency, 3-30 MHz. Shortwave. Skywave can reach around the world.', 'shortwave'),
  e('Bands', 'VHF', 'Very high frequency, 30-300 MHz. Mostly line of sight. FM broadcast, aircraft, 2 m.'),
  e('Bands', 'UHF', 'Ultra high frequency, 300 MHz-3 GHz. Line of sight. TV, mobile, 70 cm.'),
  e('Bands', 'Meter band', 'Bands are often named by wavelength: 40 m is about 7 MHz, 20 m about 14 MHz. Roughly 300 divided by the MHz.', 'wavelength metre'),
  e('Bands', '160 m', 'About 1.8-2.0 MHz. Amateur "top band". A night band with long noisy summers.'),
  e('Bands', '80 m', 'About 3.5-4.0 MHz. Amateur band for night and regional contacts.'),
  e('Bands', '40 m', 'About 7.0-7.3 MHz. Works day and night. Busy, with broadcasters nearby.'),
  e('Bands', '30 m', 'About 10.1-10.15 MHz. Amateur band for CW and digital modes only.'),
  e('Bands', '20 m', 'About 14.0-14.35 MHz. The classic daytime DX band.'),
  e('Bands', '17 m', 'About 18.07-18.17 MHz. Quieter DX band, daytime.'),
  e('Bands', '15 m', 'About 21.0-21.45 MHz. DX in the day when solar activity is good.'),
  e('Bands', '12 m', 'About 24.89-24.99 MHz. Opens when solar activity is high.'),
  e('Bands', '10 m', 'About 28.0-29.7 MHz. Open during solar highs. Also local contacts.'),
  e('Bands', '6 m', 'About 50-54 MHz. The "magic band": occasional long-distance openings.'),
  e('Bands', 'Broadcast bands', 'International shortwave broadcasters use set meter bands: 49, 41, 31, 25, 22, 19, 16, 13 and 11 m.', 'shortwave broadcast bcb'),
  e('Bands', 'ITU region', 'The world is split into 3 regions (1: Europe, Africa; 2: the Americas; 3: Asia-Pacific). Some band edges differ by region.'),

  // ── Propagation ──
  e('Propagation', 'Ground wave', 'A signal that follows the earth. Works at LF and MF, up to a few hundred km.'),
  e('Propagation', 'Skywave', 'A signal bent back to earth by the ionosphere. How HF travels far.', 'skip'),
  e('Propagation', 'Ionosphere', 'Layers of charged gas, 60-400 km up, made by the sun. They bend or absorb radio waves.'),
  e('Propagation', 'D layer', 'The lowest layer. Present by day. Absorbs low frequencies and disappears at night.'),
  e('Propagation', 'E layer', 'About 100 km up. Reflects some HF by day and fades at night.'),
  e('Propagation', 'F layer', 'The highest and most useful. Reflects HF day and night. Splits into F1 and F2 by day.'),
  e('Propagation', 'MUF', 'Maximum usable frequency. The highest frequency that is bent back for a given path and time.'),
  e('Propagation', 'LUF', 'Lowest usable frequency. Below it the signal is absorbed.'),
  e('Propagation', 'Critical frequency', 'The highest frequency reflected from straight up. Measured by ionosondes.', 'foF2'),
  e('Propagation', 'Hop', 'One bounce between ground and ionosphere. Long paths use several hops.', 'multi-hop'),
  e('Propagation', 'Skip zone', 'The gap between where the ground wave ends and the skywave lands. Nothing is heard there.', 'dead zone'),
  e('Propagation', 'NVIS', 'Near vertical incidence skywave. Steep-angle HF for regional coverage, up to a few hundred km.'),
  e('Propagation', 'Gray line', 'The band along the day-night boundary. Propagation along it can be unusually good.', 'gray line grayline terminator'),
  e('Propagation', 'Long path', 'Reaching a station the long way round the globe, away from the direct bearing.', 'short path'),
  e('Propagation', 'Sporadic E', 'Short-lived patches of dense E layer. Can open VHF over hundreds of km in summer.', 'Es'),
  e('Propagation', 'SFI', 'Solar flux index: sun radio noise at 10.7 cm. Higher means better HF, especially above 14 MHz.', 'solar flux 10.7'),
  e('Propagation', 'SSN', 'Sunspot number. More sunspots mean more ionization.', 'sunspot'),
  e('Propagation', 'A index', 'Daily measure of geomagnetic disturbance. Higher is worse for HF.'),
  e('Propagation', 'K index', 'A 0-9 scale of geomagnetic activity, every 3 hours. 5 or more is a storm.', 'kp'),
  e('Propagation', 'Solar flare', 'A sudden burst from the sun. Classes A, B, C, M, X. Strong ones black out HF on the sunlit side.', 'x-ray blackout sid'),
  e('Propagation', 'Aurora', 'Disturbed polar ionosphere. Warbles HF signals and can reflect VHF at high latitudes.'),
  e('Propagation', 'Fading', 'Signal strength rising and falling as paths change. Also called QSB.'),

  // ── Digital ──
  e('Digital', 'FT8', 'A weak-signal mode with 15-second slots and 50 Hz width. Decodes signals down to about -20 dB SNR.', 'ft-8'),
  e('Digital', 'FT4', 'A faster FT8 variant with 7.5-second slots, built for contests.'),
  e('Digital', 'WSPR', 'Weak signal propagation reporter. Low-power beacons that map where signals are heard. 2-minute slots.'),
  e('Digital', 'JS8', 'Keyboard messaging built on FT8 techniques. Slower, but you can have a conversation.', 'js8call'),
  e('Digital', 'RTTY', 'Radio teletype. Two tones, commonly 45.45 baud and 170 Hz shift.'),
  e('Digital', 'PSK31', 'A narrow keyboard mode, 31 baud, about 31 Hz wide. Phase-shift keyed.'),
  e('Digital', 'SSTV', 'Slow-scan television. Sends still pictures as audio tones, over a minute or two.'),
  e('Digital', 'WEFAX', 'Weather fax. Charts and satellite pictures sent on shortwave by meteorological agencies.', 'weather fax'),
  e('Digital', 'NAVTEX', 'Text safety messages for ships, on 518 kHz in English.'),
  e('Digital', 'HFDL', 'HF data link: digital messages between aircraft and ground stations on HF.', 'aircraft'),
  e('Digital', 'ACARS', 'Short digital messages between aircraft and ground. On VHF, HF or satellite.'),
  e('Digital', 'ALE', 'Automatic link establishment. Radios scan channels and connect on their own, in military and government use.'),
  e('Digital', 'DSC', 'Digital selective calling: a marine distress and calling system with a fixed digital burst.'),
  e('Digital', 'Grid square', 'A Maidenhead locator such as FN31, naming a patch of the earth. Used to report where a station is.', 'maidenhead locator'),
  e('Digital', 'Callsign', 'The unique identifier of a station. The prefix shows the country.', 'prefix'),
  e('Digital', 'Baud', 'Symbols per second. Not always the same as bits per second.'),

  // ── Services ──
  e('Services', 'Time signal', 'A station sending exact time ticks, such as WWV and WWVH (USA) or CHU (Canada). Check the clock against it.', 'wwv wwvh chu bpm'),
  e('Services', 'Beacon', 'An automatic transmitter sending a call sign or pattern so you can judge propagation.'),
  e('Services', 'NCDXF beacons', 'A network of 18 beacons sharing 14.100, 18.110, 21.150, 24.930 and 28.200 MHz, taking turns every 3 minutes.', 'iaru'),
  e('Services', 'Number station', 'A station reading groups of numbers or letters, thought to carry messages for agents. Rarely identified.', 'numbers'),
  e('Services', 'Utility station', 'Any non-broadcast, non-amateur station: aircraft, ships, military, weather.', 'utility'),
  e('Services', 'VOLMET', 'Continuous weather reports for airports, read out for aircraft.', 'aviation weather'),
  e('Services', 'SELCAL', 'A tone code that alerts an aircraft crew that a ground station is calling.'),
  e('Services', 'Broadcast', 'Stations transmitting to the public: AM and shortwave radio.'),
  e('Services', 'Amateur radio', 'Licensed hobby operators who transmit on set bands, also called ham radio.', 'ham'),
  e('Services', 'KiwiSDR', 'A wideband software radio receiver covering 0-30 MHz, shared over the internet.', 'sdr kiwi'),
  e('Services', 'OpenWebRX', 'Open source software that shares a software radio over the web. Radiance can listen to these.'),

  // ── Phonetic alphabet ──
  ...[
    ['A', 'Alfa'], ['B', 'Bravo'], ['C', 'Charlie'], ['D', 'Delta'], ['E', 'Echo'], ['F', 'Foxtrot'], ['G', 'Golf'],
    ['H', 'Hotel'], ['I', 'India'], ['J', 'Juliett'], ['K', 'Kilo'], ['L', 'Lima'], ['M', 'Mike'], ['N', 'November'],
    ['O', 'Oscar'], ['P', 'Papa'], ['Q', 'Quebec'], ['R', 'Romeo'], ['S', 'Sierra'], ['T', 'Tango'], ['U', 'Uniform'],
    ['V', 'Victor'], ['W', 'Whiskey'], ['X', 'X-ray'], ['Y', 'Yankee'], ['Z', 'Zulu'],
  ].map(([l, w]) => e('Phonetic', l, w, 'nato alphabet spelling')),
]

/** Entries matching every word in `query` (in the term, its other names, the definition, or its category). */
export function searchReference(query: string, cat: RefCategory | null): RefEntry[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const hit = (r: RefEntry) => {
    const hay = `${r.term} ${r.also ?? ''} ${r.def} ${r.cat}`.toLowerCase()
    return words.every(w => hay.includes(w))
  }
  const pool = cat ? REFERENCE.filter(r => r.cat === cat) : REFERENCE
  if (!words.length) return pool
  // An exact term match leads, then terms that start with the search, then the rest.
  const q = query.trim().toLowerCase()
  const rank = (r: RefEntry) => r.term.toLowerCase() === q ? 0 : r.term.toLowerCase().startsWith(q) ? 1 : 2
  return pool.filter(hit).sort((a, b) => rank(a) - rank(b))
}
