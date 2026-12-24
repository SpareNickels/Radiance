## What is Radiance?

Radiance is a clean, modern and customizable interface for controlling and listening to radios, right from a web browser. It connects to receivers on the internet (web) and to a radio of your own, plugged in at home (local): an SDRplay, or an RTL-SDR (new and not yet tried on hardware).

You arrange the screen the way you like it, and see what's on the air as a moving picture. Then you tune in, listen and decode what you find.

## How it started

It started as a way for me to tinker with a software defined radio (SDR). My dad, J to the G, has had a lifelong hobby in radio. I still remember the scanner he kept in his truck, and in recent years he has really picked the hobby back up.

I live in Brooklyn, NY and he lives in East Texas. There are many miles between, but Radiance will be a way for us to connect across that distance. Sort of like our own version of DX.

## Using it

- **Radio** picks where you're listening: a radio plugged in at home (Local), or a receiver out on the internet (Web).
- **Tabs** at the top hold different setups, such as Listen, Digital and Propagation. Make your own in Layout.
- **The gear on each module** changes its size and options.
- **Settings** has Appearance (text size, the look of the title plates), Behavior, Data (Backup, which saves everything to a file) and About (what changed in each version). People signed in from another device (or a guest) get Account. An owner on the server computer also gets Server, which opens the server window: the radio, sharing, sign-in and updates. Who may sign in is managed from the Radiance tray icon (Settings, People & sign-in), or with `Radiance.Server users` in a terminal, not from this page.
- **Sharing** a radio of your own: one device at a time is at the controls, and everyone else can listen to what they like inside what it covers.
- **Ctrl+Z** undoes a tuning change, and **History** lists where you've been.

## How it works

Radiance is three things working together.

- **Your browser** is the radio you hold. It draws the waterfall, plays the audio, cleans it up and decodes what it hears (FT8, FT4, Morse, RTTY, PSK31, pictures). Your settings, memories and favorites stay in the browser.
- **The receiver** out on the internet owns the antenna. It does the real radio work: it tunes, turns the signal into sound, and sends a moving picture of the spectrum. Many people can share one receiver.
- **The Radiance server** is a helper. It keeps the list of receivers up to date (where each one is, whether it's up, how busy), lets a secure page reach receivers that only offer a plain connection, and runs a radio plugged into the same machine.

When you pick a receiver, your browser connects to it and tunes it. Sound and spectrum flow back and the app does the rest. KiwiSDR and OpenWebRX receivers speak different languages, but the app hides the difference.

The diagrams are in the project's `docs/architecture.md`.

## What's new

Every version is listed under *What's new*, newest first.
