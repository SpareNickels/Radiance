# Local installer feed

An example of hosting your own update feed, to try the installer and updates on your own machine before, or without, a
public release. A feed is just a folder. The examples use `C:\RadianceFeed`, but any folder works.

## One-time setup

1. Tell the installed app to look in the folder. This sets it for your Windows user:

   ```powershell
   [Environment]::SetEnvironmentVariable('RADIANCE_UPDATE_SOURCE', 'C:\RadianceFeed', 'User')
   ```

   Programs only read it when they start, so quit Radiance from its tray icon and start it again.
2. Build into the folder, then run the installer it makes:

   ```powershell
   .\eng\pack.ps1 -Feed C:\RadianceFeed
   ```

   ```powershell
   C:\RadianceFeed\Radiance-win-Setup.exe
   ```

## Every time you want to try a build

```powershell
.\eng\pack.ps1 -Feed C:\RadianceFeed
```

Then, in the tray icon's menu, choose **Check for updates...** and **Update**. Radiance restarts on the new version.
Add `-SkipFrontend` to reuse the already built UI.

Keep the older files in the folder: Velopack uses them to build small update packages.

## Notes

- A dev build is named `<version>-dev.<timestamp>`, using the version at the top of the changelog. No tag or version bump
  is needed. It sorts below the real release of that version and above every older one, and each build is newer than
  the last.
- An install only updates upward. To go back to an older version, uninstall and reinstall.
- Where the app looks for updates, in order: the `RADIANCE_UPDATE_SOURCE` variable, the `UpdateSource` entry in
  `%AppData%\Radiance\settings.json`, then the project's GitHub releases.
- To stop following the feed, remove the variable:

  ```powershell
  [Environment]::SetEnvironmentVariable('RADIANCE_UPDATE_SOURCE', $null, 'User')
  ```

- Without `-Feed`, `.\eng\pack.ps1` writes to `artifacts\dev`, so you can try an installer without touching the feed.
