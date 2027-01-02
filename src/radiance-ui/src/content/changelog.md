## v0.15.1 - January 2, 2027

### Summary

- Set a public address so shared links work for people elsewhere.
- Memories, sharing and history now work properly with the radio on your computer.
- Decoders no longer look busy when no audio is reaching them.

### New

- Public address: if Radiance is behind a tunnel or proxy, enter its address in the server window on the General tab. Shared links use it.

### Fixed

- FT8 and FT4: the progress bar moves only while the decoder is receiving audio.
- CW, RTTY, PSK31, SSTV and fax: the decoder says it is waiting for audio when none is arriving.
- Google setup no longer suggests the server window's private address as your redirect address.
- Memory: a frequency can be tied to the radio on your computer, not only to a web receiver.
- Share: now offered for the radio on your computer. The link opens your Radiance on the same frequency and mode.
- A shared link is no longer lost when the person signs in with Google first.
- History: tunings on the radio on your computer are listed.

### Other

- Updated libraries.

## v0.15.0 - December 25, 2026

### Summary
Choose how your radio starts, and set it up in the server window, which you can now open from the app. Radiance also asks a KiwiSDR whether it welcomes outside apps before connecting.

### New
- **Startup settings**: Choose the frequency, mode, width, gain and options your radio starts with every time, in the server window's new Radio tab.
- **Server settings from the app**: An owner on the server computer can open the server window from Settings, or go straight to the radio from the Radio module.

### Improved
- **Radio setup**: Naming your radio, labeling its antennas and saying where it is moved from the Radio Setup module to the Radio tab in the server window.
- **Respects receiver owners**: Radiance asks a KiwiSDR whether it allows outside apps before connecting. If it does not, Radiance says so and links to the receiver's own page, and it no longer fetches extra pages to get past that limit.
- **Tidier settings**: Labels stay on one line, "Keep screen on" says what it is for, and the Data tab is laid out in two clear parts.
- **One typeface**: Cascadia Mono now comes with Radiance, so it looks the same on every computer and phone.

### Fixed
- **Peaks**: Two signals close together are now listed correctly.

### Other
- RTL-SDR support is experimental and is being tested now.
- Radiance now runs on .NET 11, and its libraries are up to date.
- The README and documentation are reorganized and updated.

## v0.14.0 - December 22, 2026

### Summary
Sharing one radio now works properly: one device at a time is at the controls, and everyone else can listen to whatever they like inside what it covers. RTL-SDR dongles are supported, you can set up your radio and how it is shared, and Radiance has a logo.

### New
- **At the controls**: Only one device at a time moves the radio or changes its settings. Take the controls when they are free, or ask for them; whoever has them has 30 seconds to answer. Owners can take them at any time or hand them to anyone connected. Left alone for five minutes, they free themselves.
- **Your own channel on each device**: Phones and computers each tune their own demodulator inside what the radio covers, without pulling each other around.
- **Who's here**: A module for owners that shows the devices connected, what each is listening to, and a button to disconnect one.
- **Sign in from the top bar**: A sign-in button and account menu.
- **RTL-SDR support (new and untested)**: RTL-SDR dongles now work alongside SDRplay radios. This has not yet been tried on real hardware. It needs the librtlsdr driver, which you install yourself.
- **Radio Setup**: An owner module for naming your radio, labeling its antennas, choosing which are offered, keeping bias-T off the ones that must not be powered, and saying roughly where it is.
- **Sharing settings**: A new tab in the server window: idle time, longest turn, time to answer, who can pick up free controls, demodulators per person, who sees the radio's location, and requiring sign-in on the server computer too.
- **A Windows notification**: When someone asks an owner for the controls.
- **AGC speed and overload warning**: Choose how quickly an SDRplay radio's automatic gain reacts, and see when a signal is too strong for it.
- **A logo**: A new app icon and an animated mark.

### Improved
- **A limit on demodulators**: People who are not owners can now have four each. Change or remove the limit in the server window's Sharing tab.
- **Help when a radio is not found**: If a driver is missing or SDRplay's service has stopped, Radiance says so and lists the steps to fix it.
- **Clearer frequency entry**: Typing a frequency now shows whether it is read as MHz or Hz, and you can switch.
- **Radio controls that match**: Local Radio Controls uses the same sliders, switches and buttons as the other modules.

### Fixed
- **Sound stopping when you change tabs**: Modules now keep running on tabs you are not looking at, so audio and history carry on.
- **Radio controls disappearing**: Browsing web receivers no longer hides the controls for the radio on your computer.
- **Replay talking over the live sound**: Replaying in the Recorder now mutes the radio on this computer while it plays.
- **Google sign-in turning people away**: A verified Google account on your list can now sign in.
- **SDRplay help text**: On the RSPdx and RSPdx-R2, bias-T powers antenna port B, not A, and the FM notch also cuts medium wave.

## v0.13.1 - December 15, 2026

### Summary
A radio on this computer now tunes and listens from the Tuner like any other, with fewer overlapping modules. New installs also spread across web receivers instead of all landing on the same few.

### Improved
- **One Tuner for every radio**: The Tuner now works with a radio on this computer: frequency, step, mode, bandwidth, band presets, Seek and Listen. With no channel yet, Listen starts one in the middle of the radio's span.
- **Local Radio Controls**: The old Radio Control is now just the radio's own controls: span width, gain and the options your radio has. Connecting is done in the Radio module, and channels in Demod. The activity log is folded away at the bottom.
- **The span follows you**: On the waterfall, drag past the edge of the view or scroll out to move or widen what the radio captures. Typing a frequency in the Tuner far away moves it too.
- **Real demodulators for a radio on this computer**: Upper and lower sideband, CW, and FM modes used to fail on a radio on this computer without a word, and AM was close to silent. Every mode now filters to its passband before it demodulates and brings the sound up to a steady volume, so FT8, the band buttons and the Tuner can all change modes. If a radio refuses a change, you now see why.
- **A tidier tray menu**: Uninstall now lives only in Settings, and "Check for updates..." turns into "Update to <version>..." when a newer version is found, instead of showing both.
- **Dragging the waterfall on your own radio**: The picture now moves with your drag, as on a web receiver. The part the radio hasn't seen yet stays blank and fills in from live rows.
- **Live server log in the tray**: "View server log" now opens a window that shows what the server prints as it happens, with Pause, a filter, Copy and a button for the log file.
- **VFO is gone**: Its job is covered by the Waterfall, Tuner and Local Radio Controls. A layout you saved with the VFO gets Local Radio Controls in its place.
- **Signal, Recorder, Decoders and friends work with a radio on this computer**: They were only listening for web receivers. Signal analysis, Peaks, Speech, On air and the decoders now follow the channel you're tuned to, and noise reduction, the noise blanker and notch now apply to what you hear.

### Fixed
- **FT8 and FT4 band buttons on a fresh connection**: They stayed grayed out until a channel existed. They now work as soon as your radio is connected, and a click creates the channel.
- **Mode buttons on a radio on this computer**: Clicking a mode could create a new channel each time, or fail without a word. It now changes the channel you're tuned to, and tells you if the radio refuses.
- **Clicking the waterfall with a radio on this computer**: This could blank the screen. The Signal meter now gets its readings correctly, and a problem in one module shows a message in that module instead of taking down the whole page.
- **"Server offline" in the Local view**: The Radio module said the server was offline after you disconnected a web receiver, even though it was running. It now tracks the server separately, and says "No radio found" when the server is up but sees no radio.

## v0.13.0 - December 14, 2026

### Summary
Radiance's own radio is now much closer to the web receivers: its controls come from what the radio can actually do, you choose who may retune it, and the people list is simpler.

### New
- **Choose who may tune the radio**: Each person's **Access** is one choice: **Listen only**, **Listen and tune**, or **Full control**. Retuning moves the radio for everyone listening, so only the people you allow can do it.
- **SDRplay controls per model**: Gain, antenna, bias-T and notch filters now appear for the radio you have (RSP1A, RSP2, RSPduo, RSPdx and others), instead of one fixed set.
- **A calmer first start**: A new install opens on a short welcome with just the Radio module, so you can connect first. A flip-through guide with pictures covers connecting, tuning, modules, tabs and layout, what different radios can do, and keyboard shortcuts. The rest of Radiance appears once you are connected. Reopen it any time from **Getting started** in the bottom bar, or replay the welcome from Settings, About.
- **Collapse all and Expand all**: A button in the new bottom bar folds every module on the tab to its title bar, or opens them all again.
- **Zoom controls in the app window**: A **-** and **+** with the current zoom sit in the bottom bar (Ctrl and the scroll wheel still work). Once you have zoomed, a small **Reset** appears to their left to return to 100%.
- **Click a callsign on the map**: Clicking a callsign dot on the map shows it in the Callsign module, and wherever a callsign is shown, picking it highlights its dot and line on the map. The map also zooms further (flat 32x, globe 16x), its reset button now reads **Reset**, and the globe no longer swaps land and water as you rotate it.
- **Supported radios**: A new **Radios** page (Settings, About) shows which modules each kind of radio can use and which stay hidden.

### Improved
- **People settings**: One short form to add or edit a person, with far less explanatory text.
- **Signal analysis**: The Identify tab keeps a steady size, so the modules below it no longer jump around.
- **Updates tab**: Shows your version and the new version side by side when an update is ready, and the switch labels no longer wrap.
- **Local radio sound**: Decoders and the analysis tools now work with audio from your own radio, as they do for web receivers.
- **Clearer errors**: When the radio refuses a change, you see why in plain words.

### Fixed
- **Server settings window**: It now scrolls when the content is taller than the window.
- **App window right-click menu**: Browser items such as developer tools and open-in-browser no longer appear. Only the editing commands do.
- **SDRplay gain and AGC**: Corrected how settings are sent to the radio, so gain, LNA state and AGC take effect as shown.

## v0.12.0 - December 13, 2026

### Summary
Radiance now has **sign-in**. Anyone away from the computer signs in with a username and password or with Google, or listens as a guest if you allow it. You manage who can get in from a new **Radiance server** window in the tray, and the server itself cannot change it.

### New
- **Sign-in**: People who are not at the computer running Radiance must sign in. You at the computer never need to.
  - Two roles: **owner** can tune the radio, **viewer** can listen and watch.
  - Wrong passwords are slowed down, and changing someone's password, role or access signs them out everywhere.
  - Sign out, or sign in as someone else, from **Settings, Account**.
- **Sign in with Google**: Use your own Google client to let people in by their Google address, or let everyone at a domain you list (such as a club) listen. There is a step-by-step guide in the project's docs.
- **Guest access**: Optional, off by default. Anyone who can reach Radiance can listen and watch without signing in, but not tune. Meant for a home network or a private tunnel.
- **Radiance server window**: **Settings...** in the tray icon now opens a window in the same look as the rest of Radiance, with tabs for General, People & sign-in, Updates and Data.
  - Add, edit, disable and remove people, set passwords and roles, turn on guests, and set up Google.
  - It works even when the server is stopped, and it cannot be opened from a browser.
- **`Radiance.Server users`**: The same people and sign-in options from a terminal, for a computer with no tray (Linux, Docker).

### Improved
- **Safer by design**: The server only reads who may sign in. Adding people and changing passwords or options happens only in the tray window or the terminal command, which write a local database (`auth.db`) the server opens read-only. Nothing that reaches the server over the network can change it.

### Fixed
- **Settings window**: It no longer falls back to a plain window when the Radiance window is open. Anything the tray cannot open is now written to `tray.log` in the logs folder.

### Other
- Radiance still has no HTTPS. Use it on your own computer, a home network or a private tunnel such as Tailscale, not the open internet.

## v0.11.0 - December 12, 2026

### Summary
Radiance now installs on Windows with one file, runs from a tray icon in its own window, and updates itself. **On air** shows how far through each program is and hides stations you probably can't hear. A **What's new** card appears after an update, and an **Update** badge shows when one is waiting.

### New
- **Windows installer**: One file installs Radiance for your account, with no administrator rights. It runs from an icon in the notification area and opens in its own window.
  - It starts the server for you, on this computer only, at `http://radiance.localhost:4747` by default.
  - In the icon's **Settings** you choose how it opens (its own window, an Edge or Chrome app window, or a browser tab), the port number, and whether it starts with Windows.
  - Quitting from the icon also stops the server.
  - Uninstall from the icon or from Windows' Apps list, with a choice to keep or delete your settings and downloaded data.
- **Updates**: Radiance checks for new versions about every six hours and shows what changed. **Update** in the icon's Settings installs it and restarts. Updates are small downloads.
- **Update badge**: A small **Update** badge in the page's top bar when a newer version is waiting. Installing happens at the computer that runs Radiance, because it restarts the server.
- **What's new**: A card shown once per device after an update, with a short summary and the changes (details open on request). Turn it off in the card, or in Settings, About.

### Improved
- **On air**: Shows progress through each program, and hides stations you can't hear.
  - Each program shows a bar for how far through it is and how long is left. The same show on several frequencies is now one row, with every frequency listed (tap one to tune).
  - A **green dot** marks a station whose carrier is really on the waterfall, and **Heard** shows only those. They can be sorted first.
  - **Schedule** looks ahead (next hour to 24 hours), ordered by **time** (a heading for each hour) or by **channel**.
  - **Likely audible** (on by default) hides stations the path to your receiver cannot carry right now: above the usable frequency (from the live MUF map), too close for a high band (skip zone), or low bands in daylight. A station whose carrier is on the waterfall is always kept. It is a rough guide and says how many it hid. Needs the receiver's location.
- **Release notes**: Bold, italic, code, links and nested lists now display properly in What's new.

### Fixed
- **Share link**: A link that starts in wideband FM, CW or narrow FM now connects with that mode's own filter. It used to start with an AM-width filter, which gave static until you tapped the mode again.
- **Install as an app**: Adding Radiance to your home screen now works behind a sign-in.

## v0.10.0 - December 11, 2026

### Summary
Six new tools for working out **what is on the air**. **On air** lists the shortwave stations scheduled right now, and **Signal analysis** says what kind of signal you are hearing. Also **Peaks**, a **Recorder** with instant replay, **share links**, and a MUF overlay on the Globe.

### New
- **On air**: Lists the shortwave stations scheduled on the air right now, from the EiBi schedule.
  - Each row shows frequency, station, language, target area, distance from the receiver and when it signs off. Click a row to tune.
  - Show what is in view or everything, broadcast or utility (Morse, teletype, weather fax), filter by language, search, or sort by nearest transmitter.
  - The server fetches the current season's schedule **once a day** and keeps the last good copy, so it stays current without updating Radiance. A copy is built in for first use. Turn it off with `Eibi:Enabled=false`.
  - **Name stations on the waterfall** (module option) labels the signals that are really there with the station scheduled on that frequency. Peaks names them too.
- **Signal analysis**: Looks at the audio and says what kind of signal it is, with ranked guesses and the reason for each.
  - It knows Morse (CW), RTTY, FT8 and FT4, PSK31, SSTV, weather fax, time signals, steady carriers, voice and music. **Open decoder** switches on the matching decoder in one click.
  - **Audio** is a scrolling spectrogram of the sound. **Measure** shows signal to noise, occupied bandwidth, tone pitch and drift, tone shift, Morse speed, fading and how often the level repeats. **Trends** charts the signal and noise floor for the last ten minutes.
  - The guesses are steadied over the last few seconds so they do not flicker, and noise is measured inside the receiver's filter, so CW mode no longer reads as a very strong signal.
  - The guesses are rules of thumb, not certainties. FT8 and FT4 need about half a minute of listening to confirm the timing.
- **Peaks**: Lists the signals standing out of the noise in the waterfall, by frequency, with strength and width. Click one to tune it.
  - The mode is suggested from the signal's width. The list has a fixed height and scrolls inside it, so the modules below stay put.
  - **Mark peaks on the waterfall** draws a tick on each one. The threshold is 5, 8, 12 or 18 dB.
- **Recorder**: Records the audio you are hearing into a rolling buffer, with instant replay.
  - The buffer is 5 minutes by default (30 seconds to 5 minutes). **Save last** keeps the most recent stretch as a clip, or press **Record** and stop when you like. Clips are kept in the browser and can be downloaded as WAV.
  - Clips **remember where they came from**: frequency, mode, filter width, the receiver, the UTC time, and any retuning during the clip, taken from what the radio was doing when the audio was heard, not when you saved. Names look like `20261212012805_Sample-KiwiSDR_7.0740MHz-USB.wav`, and the file's tags carry the full description.
  - The buffer is shown as a **timeline**: now on the right, older audio to the left, with how loud each moment was. **Click anywhere** on it to replay from that point up to now.
  - **Instant replay** mutes the live audio while it plays. The box says how far **behind live** you are, and **Back to live** returns where you left off.
  - **Playback controls**: restart, back and forward 5 seconds, play and pause, speed (0.5x to 2x, pitch follows speed), and **Keep** to save a replay as a clip.
- **Share link**: A **Share** button in the Tuner copies a link with the radio, frequency and mode.
  - Opening one asks before connecting. The address bar follows what you are listening to.

### Improved
- **Map**: An **Ionosphere overlay** draws contour lines of the **MUF** (maximum usable frequency) or **foF2** (critical frequency) on the flat map and the Globe. It is off by default.
  - The data is the KC2G ionosonde map (from GIRO stations), refreshed every 15 minutes through the server, one fetch no matter how many people are watching. Turn it off server-side with `Muf:Enabled=false`.
- **Radio**: The Local or Web switch only appears when a local radio is present.
- **Manual tab**: No Secure toggle any more: Radiance tries both and remembers what worked.

### Fixed
- **Waterfall**: Panning to the edge of the receiver's range no longer overshoots and snaps back. The edge glows briefly instead.

## v0.9.1 - December 10, 2026

### Summary
A quieter, lighter page: modules you can't see stop drawing, so it sits almost idle. Decoding, audio and the waterfall's history keep running, and nothing changes in how Radiance looks or what it decodes.

### Improved
- **Performance**: Modules that can't be seen **stop drawing**: a folded module, one scrolled out of view, or a hidden browser tab.
  - With the waterfall and Waveform folded, the page now sits essentially idle instead of waking about 60 times a second.
  - Only drawing pauses. **Decoding, audio, and the waterfall's history keep running**, so FT8 decodes still reach the Map while the Decoders module is folded, and the waterfall catches up the moment you open it.
- **FT8**: The slot progress bar no longer re-renders the whole panel five times a second.
- **Globe**: Turns more smoothly on less work, and stops turning while it is off screen.
- **Waveform**: Reads its size only when it changes.

## v0.9.0 - December 10, 2026

### Summary
Better **Radiofax** stations (eight, nearest first), a tidier **Settings** in four tabs with a live preview, and a **Listen on connect** option.

### New
- **Listen on connect**: Starts the audio as soon as a receiver connects. It is off by default, under Settings, Behavior.
- **Settings preview**: Appearance opens with a live preview: a small module showing the title plate and bar, a readout in your chosen look, and the three text colors. It stays in view while you adjust.

### Improved
- **Radiofax**: Eight stations instead of two, sorted nearest to the receiver first.
  - The tab is now called **Radiofax** (it was "Wx fax").
  - The stations are NOAA Boston, New Orleans, Point Reyes, Kodiak and Honolulu, the German weather service at Hamburg, the UK Met Office at Northwood, and the Japan Meteorological Agency at Tokyo.
  - The distance is shown. The nearest three show by default, and **Show all** lists the rest.
  - Each button is the station's published carrier frequency, and tunes USB 1.9 kHz below it. Hover to see the exact dial frequency.
- **Settings**: Four tabs (**Appearance**, **Behavior**, **Data** and **About**) that take much less room than before.
  - Plate and bar choices are compact swatches, and the fine size and brightness sliders moved under **Fine adjustment**.
  - **Keep screen on** moved to Behavior. **Data** holds backup, restore and reset.
  - Resetting Appearance no longer touches Behavior settings, and resetting Module options also resets them.
  - About and What's new use the same tabs and the same width as Settings.

## v0.8.0 - December 10, 2026

### Summary
Adds **FT4** decoding, a reworked **Memory** list, a **Radio Reference** of 170 entries, starter tabs for new installs, and layout changes that wait for **Save**.

### New
- **FT4**: A new FT4 tab in Decoders decodes FT4 from the receiver audio, with 7.5 second slots and the standard FT4 band buttons (80 to 10 m).
  - FT4 callsigns appear on the Map too.
- **Radio Reference**: Q-codes, abbreviations, modes, signals, bands, propagation, digital modes, services and the phonetic alphabet, 170 entries in all.
  - Browse by category, each with a short description, or search everything at once. An X button clears the search.
- **Starter tabs**: New installs start with three tabs: **Listen**, **Decode** and **Reference**. Existing layouts are left alone.
  - **+ New tab** is always available and offers those same starting points, a blank tab, or a copy of the current tab.
- **Reset...**: Replaces "Reset appearance". Choose what to reset (appearance, module options, tab layouts, memories, receivers, history).
  - It shows what is stored, offers a backup first, and asks you to type "reset" if you pick everything.
- **FT8 callsigns on spectrum**: An option to label the waterfall with FT8 callsigns. It is off by default, since they were very busy on a crowded band.

### Improved
- **Memory**: One flat list. Each memory can be tied to a radio, or left **Global**, and given free-form **tags** and a note.
  - Filter by **All**, **This radio** or **Global**, or by tag. All groups by radio, then Global. Search covers labels, tags and notes.
  - Tap a memory tied to another radio and Radiance asks first, then connects to that radio and tunes to it.
  - Your existing memories carry over.
- **FT8 and FT4 decoder**: One new decoder for both. It loads only when you first decode, and decodes a slot in a few tens of milliseconds.
  - SNR readings were recalibrated against signals of known strength. FT8 readings are about 2 dB lower than before.
- **Layout editing**: All-or-nothing: adding, renaming, deleting and switching tabs, and changes inside them, wait for **Save**. **Cancel** drops all of them.
- **Waterfall zoom**: If a receiver stops short of the zoom Radiance expected, Radiance notices and magnifies locally from there. The readout shows both, for example "Zoom 11 +3", without moving the buttons.

### Other
- US spelling throughout the app ("favorites", "color", "meter").

## v0.7.0 - December 10, 2026

### Summary
Adds a **Map** module: a day and night map or a 3D globe showing you, the receiver and the callsigns the FT8 decoder hears. Coastlines are bundled, so it works offline.

### New
- **Map**: A world map in Radiance's dark cyan style, with day and night shading, the sunrise and sunset line, and the spot where the sun is overhead.
  - **You** (white diamond) and the **receiver** (cyan ring) are marked. Set your own position with a grid square, latitude and longitude, or your browser's location. The receiver's position comes from the receiver itself.
  - **Callsigns heard** by the FT8 decoder appear in green, placed by the grid square in the message, or by the callsign's country when there is none. Hollow rings mean country only. They fade as they age, and clearing the decoder clears them. Hover or tap a marker for the callsign, country, signal and how long ago.
  - **Contact lines** run from the receiver to each station, curved as arcs, or straight if you prefer. An optional path from you to the receiver can be turned on too.
  - An optional **legend** explains the colors.
  - **Pan and zoom** with the + and - buttons, pinch, or drag. The map wraps endlessly east to west. A **Reset map** button appears once you've moved it. Ctrl or Cmd with the scroll wheel also zooms, so a plain scroll still moves the page.
  - Switch **Display** to **3D** for a globe. Drag to turn it, zoom, and arcs lift off the surface and pass behind the planet.
  - **Enable rotation (3D)** makes the globe turn slowly as soon as it appears. Dragging it pauses it, and a **Rotate** button brings the turning back.
  - Coastlines are bundled with the app, so the map works offline.

## v0.6.0 - December 9, 2026

### Summary
Adds a **Speech** module that guesses the language being spoken (it runs in your browser, and nothing you hear is sent anywhere), a **Clock**, hardware-style displays, and installing Radiance as an app.

### New
- **Speech**: Listens to the frequency you are tuned to, tells you when someone is talking, and guesses the language. It all runs in your browser, and nothing you hear is sent anywhere.
  - Pick a model size (Tiny, Base or Small). The download size is shown up front, with a warning when the browser says you are on mobile data. Models already downloaded are marked.
  - Needs a receiver whose audio the browser can hear. A faster, more accurate model is used when your browser supports WebGPU.
- **Clock**: Shows UTC, your local time and the receiver's local time.
  - In its gear menu you choose which to show, the look (hardware, standard or subtle), size, seconds, 12 or 24 hour, and an optional date.
  - Receiver time uses the receiver's real timezone, and falls back to an estimate from its longitude if the lookup is not available.
- **Hardware displays**: Frequency, clock, callsign and propagation numbers can look like real hardware: glowing seven-segment digits for numbers and dot matrix for text. It is the default.
  - Choose **Hardware** or **Standard** under Settings, Readouts, or give a single module its own look from its gear menu.
  - Propagation numbers can be colored by condition (green good, amber unsettled, red storm), or set to a fixed color.
- **Install as an app**: Radiance can be installed to your home screen, with its own icon. It still checks for the latest version every time it opens.

### Improved
- **Memory**: The list now looks like a terminal, with a blinking cursor and a prompt. Labels too long to fit scroll across the display a dot column at a time. Turn it off from the module's gear menu.

## v0.5.0 - December 8, 2026

### Summary
Adds **OpenWebRX** receivers alongside KiwiSDR, covering VHF and UHF too, and a catalog that shows where each receiver is. New **Seek** buttons jump to the next signal.

### New
- **OpenWebRX receivers**: Connect to OpenWebRX and OpenWebRX+ receivers, which cover VHF, UHF and more as well as HF. They're in the same catalog, with a Type filter and an "OpenWebRX" tag.
  - A **band strip** under the waterfall switches between the bands a receiver offers, without leaving the display.
  - Typing, stepping or recalling a frequency in another band switches to it for you. Presets and memories work across bands too.
  - **WFM** mode for FM broadcast, and wider filters for AM, narrow FM and wide FM.
  - The Manual tab lets you choose KiwiSDR or OpenWebRX for an address. Anything from the catalog is recognized automatically.
  - The tuner only offers presets the receiver can reach, and the AGC controls hide where a receiver doesn't allow them.
  - The Signal module shows plain dB, since these receivers don't report dBm or S-units.
  - Receiver details are filled in from what the receiver says about itself.
- **Seek**: Buttons that jump to the next signal above or below the tuned frequency.
- **Favorite button**: The Radio module has a **Favorite** button to add or remove the receiver you're connected to.

### Improved
- **Catalog**: Every receiver now shows where it is: region and country as the headline, with the owner's name labeled underneath. Favorites and Recent do the same.
  - Filter by country and region, and sort by place.
  - Filters tuck away behind a funnel button with a smooth slide, and the list is easier to use on a phone.
  - The list refreshes itself daily, and each receiver's status every 20 minutes. It also includes receivers that only kiwisdr.com lists.
  - Each receiver's tuning range is saved, so the catalog can show what it covers.
- **Tuning**: The default step is now 100 Hz.
  - The waterfall's zoom buttons close in on the tuned frequency and show virtual zoom levels when the receiver can't zoom.
- **Waterfall and audio**: The spectrum's bars are brighter, and the option is now called "Spectrum style". The waveform can show 2, 4 or 8 seconds, and remembers your choice.
- **Look and feel**: Modules slide open and shut instead of snapping. The top bar no longer shows connection status.

### Fixed
- **Audio**: No longer glitches when you change band.
- **Zoom**: The waterfall's zoom buttons keep working after you switch tabs.
- **Module titles**: Never clip, and lone off status dots are hidden.
- **Toggle switches**: Keep their pill shape on phones.

## v0.4.0 - December 7, 2026

### Summary
Much better on phones and tablets, plus a **History** module with **Ctrl+Z** undo for tuning, and noise reduction, noise blanker and notch that work on the audio you hear.

### New
- **History**: Lists where you've tuned so you can jump back.
  - **Ctrl+Z** undoes a tuning change, and **Ctrl+Shift+Z** or **Ctrl+Y** redoes it.
  - Band buttons remember the last frequency you used in each band.
- **Mini Waterfall**: A slim strip you can add to any tab (it's on the Propagation tab to start).
- **AGC controls**: Adjust AGC speed and threshold.
- **About and What's new**: New pages in Settings, with the story behind the app and a list of changes in every version.

### Improved
- **Phones and tablets**: Works better as a home-screen app, with updates picked up and nothing hidden behind the notch or edges.
  - Buttons are bigger and easier to tap.
  - You can drag a module around by its title bar.
- **Noise reduction, noise blanker and notch**: NR, NB and automatic or manual notch now work on the audio you hear. The NR, NB and AN buttons are gone from the waterfall bar.
- **Waterfall**: "Spectrum / Waterfall" is now just "Waterfall".
  - The spectrum and the waterfall each get their own size: off, small, medium or large.
  - The spectrum now starts out as bars.
  - The zoom and bandwidth buttons are bigger.
- **Radio**: The daily limit per IP address now shows on the radio display and in the receiver details. Switching between Local and Web only changes what you're looking at, so it no longer disconnects the web receiver.
- **Look and feel**: The title plate and the title bar are separate settings. The defaults are black anodized plates on a slate bar.
  - Sliders, switches and option buttons look and work the same everywhere.
  - Each module's gear menu always fits on screen.
  - Header text stays on one line, and the status word drops off first when the top bar gets crowded.
- **Backup and layout**: One Backup / Restore file holds your settings, memories, layouts and receivers, and old backup files still work. Each column can scroll or fit to the screen, and Add and Remove in the layout editor update right away.

### Fixed
- **Waterfall**: Scrolling past it no longer pans or retunes it by accident, and taps only tune when they're quick and still.

## v0.3.0 - December 6, 2026

### Summary
**Tabs** keep several setups side by side, with Listen, Digital and Propagation templates. Also finer filter widths, zoom on the local radio, and a keep-screen-on option.

### New
- **Tabs**: Keep several setups side by side, each with its own module sizes. New tabs start from a template: Listen, Digital, Propagation or Blank.
- **Keep screen on**: A setting so the display doesn't go to sleep while you listen.

### Improved
- **Filter widths**: Step in smaller, more useful amounts, and the bandwidth control is narrower.
- **Zoom**: Now works on the local radio too.
- **Module menus**: Dropdown options are easier to read.

### Fixed
- **Controls**: Text on the controls can't be selected by accident any more.

## v0.2.0 - December 4, 2026

### Summary
Rebuilt around **KiwiSDR** web receivers, so you can listen from all over the world with nothing plugged in. Decodes FT8, CW, RTTY, PSK31, SSTV and weather fax, with propagation, memories and a layout editor.

### New
- **KiwiSDR receivers**: Connect to KiwiSDR receivers around the world. A catalog lists them, hides ones that are down, private or full, and sorts by signal or free slots.
  - A Receiver details panel shows what a receiver is and how busy it is.
- **Decoders**: Decode **FT8**, **CW** (Morse), **RTTY** and **PSK31** text, and pictures from **SSTV** and **weather fax**.
  - Click any callsign in the decodes to look it up. It shows the country, zones, distance and, for US stations, the license.
- **Propagation**: Shows solar and band conditions, day and night at the receiver, and which bands look good.
- **Memories**: Save a frequency, either for any receiver or for one particular receiver (with its zoom).
- **Layout editor**: Rearrange the screen, with saved layouts and one-column phone and two-column tablet versions.
  - Every module has a gear menu with size and options, and can fold down small.
- **Text settings**: Settings for text size, smallest text and brightness.
- **Waterfall**: A smoother, faster waterfall with several trace styles, plus sharper rows on high-density screens.
- **Keyboard tuning**: Tune with the arrow keys, and set bandwidth wider.

## v0.1.0 - May 24, 2026

### Summary
The first version, built around a radio plugged into this computer (an SDRplay RSPdx): a waterfall and tuning display, AM, FM, SSB and CW, two VFOs, memory channels and remote access.

### New
- **Waterfall and spectrum**: Of the band, with a tuning display.
- **Listening**: AM, FM, SSB and CW.
- **Two VFOs**: So you can listen to two frequencies.
- **Memory channels**: Save and recall frequencies.
- **Remote access**: So it can be used from another browser.
