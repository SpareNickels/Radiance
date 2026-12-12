## v0.10.0 · December 11, 2026

Six new tools for working out **what is on the air**: a Recorder with instant replay, a Peaks list, an **On air** schedule, **Signal analysis**, share links, and a MUF overlay on the Globe.

### Signal analysis
- A new module that looks at the audio and says what kind of signal it is, with ranked guesses and the reason for each: Morse (CW), RTTY, FT8 and FT4, PSK31, SSTV, weather fax, time signals, steady carriers, voice and music.
- **Open decoder** switches on the matching decoder in one click.
- **Audio** is a scrolling spectrogram of the sound. **Measure** shows signal to noise, occupied bandwidth, tone pitch and drift, tone shift, Morse speed, fading and how often the level repeats. **Trends** charts the signal and noise floor for the last ten minutes.
- The guesses are steadied over the last few seconds so they do not flicker, and noise is measured inside the receiver's filter, so CW mode no longer reads as a very strong signal. The Measure tab shows the filter width.
- The guesses are rules of thumb, not certainties. FT8 and FT4 need about half a minute of listening to confirm the timing.

### On air
- A guide to the shortwave stations **on the air right now**, from the EiBi schedule. Each programme shows when it runs, a bar for **how far through it is**, how long is left, where it is aimed, its distance from the receiver, and every frequency it uses (tap one to tune).
- A **green dot** marks a station whose carrier is really on the waterfall, and **Heard** shows only those. They can be sorted first.
- **Schedule** view looks ahead (next hour to 24 hours), ordered by **time** (with a heading for each hour) or by **channel**.
- **Likely audible** (on by default) hides stations the path to your receiver cannot carry right now: above the usable frequency (from the live MUF map), too close for a high band (skip zone), or low bands in daylight. A station whose carrier is on the waterfall is always kept. It is a rough guide and says how many it hid. Needs the receiver's location.
- Show what is in view or everything, broadcast or utility (Morse, teletype, weather fax), filter by language, or search station, language, target area or kHz. Order by nearest transmitter when the receiver reports its location.
- The server fetches the current season's schedule **once a day** and keeps the last good copy, so it stays current without updating Radiance. A copy is built in for first use. Turn it off with `Eibi:Enabled=false`.
- **Name stations on the waterfall** (module option) labels the signals that are really there with the station scheduled on that frequency. Peaks names them too.

### Peaks
- A new module listing the signals standing out of the noise in the waterfall, by frequency, with strength and width. Click one to tune it, with a mode suggested from its width. The list has a fixed height and scrolls inside it, so the modules below stay put.
- **Mark peaks on the waterfall** draws a tick on each one. The threshold is 5, 8, 12 or 18 dB.

### Recorder
- Records the audio you are hearing into a rolling buffer (5 minutes by default, 30 seconds to 5 minutes). **Save last** keeps the most recent stretch as a clip, or press **Record** and stop when you like. Clips are kept in the browser and can be downloaded as WAV.
- Clips **remember where they came from**: frequency, mode, filter width, the receiver, the UTC time, and any retuning during the clip, taken from what the radio was doing when the audio was heard, not when you saved. Clips and their WAV files are named `yyyyMMddHHmmss_radio_frequency-mode` in UTC, such as `20261212012805_Sample-KiwiSDR_7.0740MHz-USB.wav`, and the file's tags carry the full description.
- The buffer is shown as a **timeline**: now on the right, older audio to the left, with how loud each moment was. **Click anywhere** on it to replay from that point up to now.
- **Instant replay** mutes the live audio while it plays. The replay shows as a highlighted span with a playhead that slide left as live audio keeps arriving, and the box says how far **behind live** you are. **Back to live** returns where you left off.
- **Playback controls**: restart, back and forward 5 seconds, play and pause, speed (0.5x to 2x, pitch follows speed), and **Keep** to save a replay as a clip.

### Share link
- A **Share** button in the Tuner copies a link with the radio, frequency and mode. Opening one asks before connecting. The address bar follows what you are listening to.
- A link that starts in wideband FM (or CW, narrow FM) now connects with that mode's own filter. It used to start with an AM-width filter, which gave static until you tapped the mode again.

### Map
- An **Ionosphere overlay** option draws contour lines of the **MUF** (maximum usable frequency) or **foF2** (critical frequency) on both the flat map and the Globe. It is off by default.
- The data is the KC2G ionosonde map (from GIRO stations), refreshed every 15 minutes through the server, one fetch no matter how many people are watching. Turn it off server-side with `Muf:Enabled=false`.

### Other
- The Radio switch (Local or Web) only appears when a local radio is present.
- The Manual tab no longer has a Secure toggle: Radiance tries both and remembers what worked.
- Panning the waterfall to the edge of the receiver's range no longer overshoots and snaps back. The edge glows briefly instead.

## v0.9.1 · December 10, 2026

A quieter, lighter page. Nothing changes in how Radiance looks or what it decodes.

### Performance
- Modules that can't be seen **stop drawing**: a folded module, one scrolled out of view, or a hidden browser tab. With the waterfall and Waveform folded, the page now sits essentially idle instead of waking about 60 times a second.
- Only drawing pauses. **Decoding, audio, and the waterfall's history keep running**, so FT8 decodes still reach the Map while the Decoders module is folded, and the waterfall catches up the moment you open it.
- The FT8 slot progress bar no longer re-renders the whole panel five times a second.
- The Globe turns more smoothly on less work, and stops turning while it is off screen.
- The Waveform reads its size only when it changes.

## v0.9.0 · December 10, 2026

Better **Radiofax** stations, a tidier **Settings** with a live preview, and an option to start listening when you connect.

### Radiofax
- The tab is now called **Radiofax** (it was "Wx fax").
- Eight stations instead of two: NOAA Boston, New Orleans, Point Reyes, Kodiak and Honolulu, the German weather service at Hamburg, the UK Met Office at Northwood, and the Japan Meteorological Agency at Tokyo.
- Stations are sorted **nearest to the receiver first**, with the distance shown. The nearest three show by default, and **Show all** lists the rest.
- Each button is the station's published carrier frequency, and tunes USB 1.9 kHz below it. Hover to see the exact dial frequency.

### Settings
- Settings has four tabs: **Appearance**, **Behavior**, **Data** and **About**. It takes much less room than before.
- **Appearance** opens with a **live preview**: a small module showing the title plate and bar, a readout in your chosen look, and the three text colors. It stays in view while you adjust. Plate and bar choices are compact swatches, and the fine size and brightness sliders moved under **Fine adjustment**.
- **Behavior** adds **Listen on connect**, which starts the audio as soon as a receiver connects. It is off by default. **Keep screen on** moved here.
- **Data** holds backup, restore and reset. Resetting Appearance no longer touches Behavior settings, and resetting Module options also resets them.
- About and What's new use the same tabs and the same width as Settings.

## v0.8.0 · December 10, 2026

Adds **FT4**, a reworked **Memory** list, a **Radio Reference**, starter tabs, and a safer layout editor.

### FT4
- A new **FT4** tab in Decoders decodes FT4 from the receiver audio, with 7.5 second slots and the standard FT4 band buttons (80 to 10 m).
- FT8 and FT4 now use one new decoder. It loads only when you first decode, and decodes a slot in a few tens of milliseconds. FT4 callsigns appear on the Map too.
- SNR readings were recalibrated against signals of known strength. FT8 readings are about 2 dB lower than before.

### Memory
- Memories are one flat list. Each can be tied to a radio, or left **Global**, and given free-form **tags** and a note.
- Filter by **All**, **This radio** or **Global**, or by tag. All groups by radio, then Global. Search covers labels, tags and notes.
- Tap a memory tied to another radio and Radiance asks first, then connects to that radio and tunes to it.
- Your existing memories carry over.

### Radio Reference
- A new **Radio Reference** module: Q-codes, abbreviations, modes, signals, bands, propagation, digital modes, services and the phonetic alphabet, 170 entries in all.
- Browse by category, each with a short description, or search everything at once. A ✕ clears the search.

### Tabs and layout
- **New installs** start with three tabs: **Listen**, **Decode** and **Reference**. Existing layouts are left alone.
- **＋ New tab** is always available and offers those same starting points, a blank tab, or a copy of the current tab.
- Layout editing is all-or-nothing: adding, renaming, deleting and switching tabs, and changes inside them, wait for **Save**. **Cancel** drops all of them.

### Settings
- **Reset…** replaces "Reset appearance". Choose what to reset (appearance, module options, tab layouts, memories, receivers, history). It shows what is stored, offers a backup first, and asks you to type "reset" if you pick everything.

### Waterfall
- FT8 callsign labels on the spectrum are now an option (**FT8 callsigns on spectrum**), off by default. They were very busy on a crowded band.
- If a receiver stops short of the zoom Radiance expected, Radiance notices and magnifies locally from there. The readout shows both, for example "Zoom 11 +3", without moving the buttons.

### Other
- US spelling throughout the app ("favorites", "color", "meter").

## v0.7.0 · December 10, 2026

Adds a **Map** module: a day and night map or a 3D globe showing you, the receiver and the stations it hears.

### Map
- A world map in Radiance's dark cyan style, with day and night shading, the sunrise and sunset line, and the spot where the sun is overhead.
- **You** (white diamond) and the **receiver** (cyan ring) are marked. Set your own position with a grid square, latitude and longitude, or your browser's location. The receiver's position comes from the receiver itself.
- **Callsigns heard** by the FT8 decoder appear in green, placed by the grid square in the message, or by the callsign's country when there is none. Hollow rings mean country only. They fade as they age, and clearing the decoder clears them. Hover or tap a marker for the callsign, country, signal and how long ago.
- **Contact lines** run from the receiver to each station, curved as arcs, or straight if you prefer. An optional path from you to the receiver can be turned on too.
- An optional **legend** explains the colors.
- **Pan and zoom** with the + and − buttons, pinch, or drag. The map wraps endlessly east to west. A **Reset map** button appears once you've moved it. Ctrl or ⌘ with the scroll wheel also zooms, so a plain scroll still moves the page.
- Switch **Display** to **3D** for a globe. Drag to turn it, zoom, and arcs lift off the surface and pass behind the planet.
- **Enable rotation (3D)** makes the globe turn slowly as soon as it appears. Dragging it pauses it, and a **Rotate** button brings the turning back.
- Coastlines are bundled with the app, so the map works offline.

## v0.6.0 · December 9, 2026

Adds a **Speech** module that guesses the language being spoken, a **Clock**, hardware-style displays, and installing Radiance as an app.

### Speech
- A **Speech** module listens to the frequency you are tuned to, tells you when someone is talking, and guesses the language. It all runs in your browser, and nothing you hear is sent anywhere.
- Pick a model size (Tiny, Base or Small). The download size is shown up front, with a warning when the browser says you are on mobile data. Models already downloaded are marked.
- Needs a receiver whose audio the browser can hear. A faster, more accurate model is used when your browser supports WebGPU.

### Hardware displays
- Frequency, clock, callsign and propagation numbers can look like real hardware: glowing seven-segment digits for numbers and dot matrix for text. It is the default.
- Choose **Hardware** or **Standard** under Settings, Readouts, or give a single module its own look from its ⚙ menu.
- Propagation numbers can be colored by condition (green good, amber unsettled, red storm), or set to a fixed color.
- The **Memory** list now looks like a terminal, with a blinking cursor and a prompt. Labels too long to fit scroll across the display a dot column at a time. Turn it off from the module's ⚙ menu.

### Clock
- A small **Clock** module shows UTC, your local time and the receiver's local time. In its ⚙ menu you choose which to show, the look (hardware, standard or subtle), size, seconds, 12 or 24 hour, and an optional date.
- Receiver time uses the receiver's real timezone, and falls back to an estimate from its longitude if the lookup is not available.

### App
- Radiance can be installed to your home screen as an app, with its own icon. It still checks for the latest version every time it opens.

## v0.5.0 · December 8, 2026

Adds **OpenWebRX** receivers alongside KiwiSDR, and a catalog that tells you where each receiver is.

### OpenWebRX receivers
- Connect to OpenWebRX and OpenWebRX+ receivers, which cover VHF, UHF and more as well as HF. They're in the same catalog, with a Type filter and an "OpenWebRX" tag.
- A **band strip** under the waterfall switches between the bands a receiver offers, without leaving the display.
- Typing, stepping or recalling a frequency in another band switches to it for you. Presets and memories work across bands too.
- **WFM** mode for FM broadcast, and wider filters for AM, narrow FM and wide FM.
- The Manual tab lets you choose KiwiSDR or OpenWebRX for an address. Anything from the catalog is recognized automatically.
- The tuner only offers presets the receiver can reach, and the AGC controls hide where a receiver doesn't allow them.
- The Signal module shows plain dB, since these receivers don't report dBm or S-units.
- Receiver details are filled in from what the receiver says about itself.

### Catalog
- Every receiver now shows where it is: region and country as the headline, with the owner's name labeled underneath. Favorites and Recent do the same.
- Filter by country and region, and sort by place.
- Filters tuck away behind a funnel button with a smooth slide, and the list is easier to use on a phone.
- The list refreshes itself daily, and each receiver's status every 20 minutes. It also includes receivers that only kiwisdr.com lists.
- Each receiver's tuning range is saved, so the catalog can show what it covers.
- The Radio module has a **☆ Favorite** button to add or remove the receiver you're connected to.

### Tuning
- New **Seek** buttons jump to the next signal above or below the tuned frequency.
- The default step is now 100 Hz.
- The waterfall's zoom buttons close in on the tuned frequency, show virtual zoom levels when the receiver can't zoom, and keep working after you switch tabs.
- Audio no longer glitches when you change band.

### Waterfall and audio
- The spectrum's bars are brighter, and the option is now called "Spectrum style".
- The waveform can show 2, 4 or 8 seconds, and remembers your choice.

### Look and feel
- Modules slide open and shut instead of snapping.
- Module titles never clip, and lone off status dots are hidden.
- Toggle switches keep their pill shape on phones.
- The top bar no longer shows connection status.

## v0.4.0 · December 7, 2026

### Phones and tablets
- Works better as a home-screen app, with updates picked up and nothing hidden behind the notch or edges.
- Buttons are bigger and easier to tap.
- You can drag a module around by its title bar.
- Scrolling past the waterfall no longer pans or retunes it by accident, and taps only tune when they're quick and still.

### Waterfall
- "Spectrum / Waterfall" is now just "Waterfall".
- The spectrum and the waterfall each get their own size: off, small, medium or large.
- The spectrum now starts out as bars.
- The zoom and bandwidth buttons are bigger.
- The NR, NB and AN buttons are gone from the waterfall bar.
- New **Mini Waterfall**, a slim strip you can add to any tab (it's on the Propagation tab to start).

### Audio
- Adjust AGC speed and threshold.
- Noise reduction, noise blanker and automatic or manual notch now work on the audio you hear.

### History and undo
- New **History** module lists where you've tuned so you can jump back.
- **Ctrl+Z** undoes a tuning change, and **Ctrl+Shift+Z** or **Ctrl+Y** redoes it.
- Band buttons remember the last frequency you used in each band.

### Radio
- The daily limit per IP address now shows on the radio display and in the receiver details.
- Switching between Local and Web only changes what you're looking at, so it no longer disconnects the web receiver.

### Look and feel
- The title plate and the title bar are separate settings. The defaults are black anodized plates on a slate bar.
- Sliders, switches and option buttons look and work the same everywhere.
- Each module's ⚙ menu always fits on screen.
- Header text stays on one line, and the status word drops off first when the top bar gets crowded.

### About and what's new
- New **About Radiance** and **What's new** pages in Settings, with the story behind the app and a list of changes in every version.

### Settings and layout
- One Backup / Restore file holds your settings, memories, layouts and receivers, and old backup files still work.
- Each column can scroll or fit to the screen.
- Add and Remove in the layout editor update right away.

## v0.3.0 · December 6, 2026

- **Tabs.** Keep several setups side by side, each with its own module sizes. New tabs start from a template: Listen, Digital, Propagation or Blank.
- Filter widths step in smaller, more useful amounts, and the bandwidth control is narrower.
- Zoom now works on the local radio too.
- New "keep screen on" setting so the display doesn't go to sleep while you listen.
- Dropdown options in module menus are easier to read.
- Text on the controls can't be selected by accident any more.

## v0.2.0 · December 4, 2026

Rebuilt around **KiwiSDR** web receivers, so you can listen from all over the world with nothing plugged in.

- Connect to KiwiSDR receivers around the world. A catalog lists them, hides ones that are down, private or full, and sorts by signal or free slots.
- A Receiver details panel shows what a receiver is and how busy it is.
- Decode **FT8**, **CW** (Morse), **RTTY** and **PSK31** text, and pictures from **SSTV** and **weather fax**.
- Click any callsign in the decodes to look it up. It shows the country, zones, distance and, for US stations, the license.
- **Propagation** shows solar and band conditions, day and night at the receiver, and which bands look good.
- **Memories** save a frequency, either for any receiver or for one particular receiver (with its zoom).
- Rearrange the screen in the **layout editor**, with saved layouts and one-column phone and two-column tablet versions.
- Every module has a ⚙ menu with size and options, and can fold down small.
- Settings for text size, smallest text and brightness.
- A smoother, faster waterfall with several trace styles, plus sharper rows on high-density screens.
- Tune with the arrow keys, and set bandwidth wider.

## v0.1.0 · May 24, 2026

The first version, built around a radio plugged into this computer (an SDRplay RSPdx).

- A waterfall and spectrum of the band, with a tuning display.
- Listen in AM, FM, SSB and CW.
- Two VFOs, so you can listen to two frequencies.
- Memory channels.
- Remote access, so it can be used from another browser.
