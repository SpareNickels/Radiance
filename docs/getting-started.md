# Getting started

## Use it

Download `Radiance-win-Setup.exe` from the [releases page](https://github.com/SpareNickels/Radiance/releases) and run it.
There are no questions to answer: it installs for your user into `%LocalAppData%\Radiance`, starts Radiance, and puts an icon
in the system tray. Right-click the icon for the menu (open, settings, check for updates, quit). **Settings** opens the
Radiance server window: who may sign in (people, guests, Google), the port (default 4747), start with Windows, updates
and your data. Someone at this computer never needs to sign in, unless you require it. On a machine with no tray, use
`Radiance.Server users` in a terminal instead (see [Sign in with Google](guides/google-sign-in.md)).

The window's **Radio** tab names your radio, labels its antennas, chooses which are offered and says roughly where it is.
Connect the radio once and it is listed there.

The window's **Sharing** tab sets how the radio is shared: when idle controls free up, the longest turn, how long a request
waits, who may pick up free controls, demodulators per person, who sees the radio's location, and whether this computer must
sign in. It is saved as `server-settings.json` in the data folder, which you can edit by hand on a machine with no tray. The
tray also shows a Windows notification when someone asks an owner for the controls.

Open **http://radiance.localhost:4747** in any browser on the same machine, or use the app window. Pick **Web** in the Radio
module and choose a receiver, or **Local** if a radio is plugged in: an SDRplay
(install the [SDRplay API](https://www.sdrplay.com/api/) first) or an [RTL-SDR](radios.md#rtl-sdr).

Your settings, layouts and memories live in the browser; the Backup in Settings, Data saves them to a file. Logs and server data
live in `%AppData%\Radiance`.

## Work on it

You need [Node.js](https://nodejs.org) 24 or newer and the [.NET 10 SDK](https://dotnet.microsoft.com/download). Windows is needed
for the tray app and the SDRplay driver; the UI and server also run elsewhere for web receivers.

```powershell
git clone https://github.com/SpareNickels/Radiance.git
cd Radiance\src\radiance-ui
npm ci
cd ..\..
dotnet run --project src\Radiance.Server --launch-profile http
```

Open http://localhost:4400. The server starts the Vite dev server (port 4401) itself and proxies to it, so UI edits reload live.
In Visual Studio, open `Radiance.sln` and press F5 on `Radiance.Server`.

To run the way the installed app does (built UI, no Vite), on a port the installed app isn't using:

```powershell
npm run build --prefix src\radiance-ui
dotnet run --project src\Radiance.Server -c Release --no-launch-profile --urls http://localhost:4420
```

### Checks

```powershell
.\eng\check.ps1          # lint, type check, tests, security audits, warning-free build (what CI runs)
.\eng\check.ps1 -Fix     # let eslint fix what it can first
```

It runs every step and lists what needs attention. The pieces, if you want one alone:

| What | Command (from `src\radiance-ui` unless noted) |
|---|---|
| Lint | `npm run lint` |
| Types | `npm run typecheck` |
| UI and decoder tests | `npm test` |
| .NET tests | `dotnet test tests/Radiance.Tests -c Release` (from the repo root) |
| Dependency audit | `npm audit --omit=dev`, `dotnet list package --vulnerable --include-transitive` |

### Build the installer

```powershell
.\eng\pack.ps1                         # a dev build into artifacts\dev
.\eng\pack.ps1 -Feed C:\RadianceFeed   # push it to your own installed copy, see docs\dev\local-installer-feed.md
```

A real release is built by the **Build** workflow on GitHub (Actions, Run workflow, tick "release", enter the version).
The version comes from the top entry of the changelog (see [changelog format](dev/changelog-format.md)). The installer is
not code-signed yet.

### Receiver catalog

The app ships a snapshot of the receiver directory; the server refreshes it daily. `npm run catalog` takes a new snapshot,
`npm run catalog:check` probes each receiver's status page.
