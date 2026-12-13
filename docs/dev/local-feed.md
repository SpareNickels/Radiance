# Updating your own PC from a local feed

Use this to push a build to the Radiance you have installed, before (or without) a public release.

## One-time setup

1. Pick a feed folder. This project uses `C:\RadianceFeed`.
2. Tell the installed app to look there. This sets it for your Windows user:

   ```powershell
   [Environment]::SetEnvironmentVariable('RADIANCE_UPDATE_SOURCE', 'C:\RadianceFeed', 'User')
   ```

   Programs only read it when they start, so quit Radiance from its tray icon and start it again.
3. Build once and install from the feed: `.\build\pack.ps1 -Feed C:\RadianceFeed`, then run
   `C:\RadianceFeed\Radiance-win-Setup.exe`.

## Every time you want to push a build

```powershell
.\build\pack.ps1 -Feed C:\RadianceFeed
```

Then, in the tray icon's menu, choose **Check for updates…** and **Update**. Radiance restarts on the new version.
Add `-SkipFrontend` to reuse the already built UI.

Keep the older files in the feed folder: Velopack uses them to build small update packages (about 0.2 MB instead of 139 MB).

## Notes

- Builds are named `0.10.0-dev.<timestamp>`, using the version at the top of the changelog. No tag or version bump is needed.
  They sort below the real `0.10.0` and above every older release, and each is newer than the last.
- An install only updates upward. To go back to an older version, uninstall and reinstall.
- Where the app looks for updates, in order: the `RADIANCE_UPDATE_SOURCE` variable, the `UpdateSource` entry in
  `%AppData%\Radiance\settings.json`, then the project's GitHub releases.
- To stop following the feed, remove the variable:

  ```powershell
  [Environment]::SetEnvironmentVariable('RADIANCE_UPDATE_SOURCE', $null, 'User')
  ```
- `.\build\pack.ps1` with no `-Feed` writes to `artifacts\dev` instead, so you can try an installer without touching the feed.
