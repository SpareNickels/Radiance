# radiance-ui

React + TypeScript + Vite front end for Radiance: a rack of modules for listening to web receivers (KiwiSDR and
OpenWebRX) and, through `Radiance.Server`, a radio on the computer (SDRplay or RTL-SDR). Setup, checks and the whole-repo picture are in the
[root README](../../README.md) and [getting started](../../docs/getting-started.md).

```powershell
npm ci
npm run dev            # Vite on http://127.0.0.1:4401
npm run demo           # the same, with only the pretend radio
npm run typecheck      # types
npm run lint           # eslint
npm test               # decoder and mode tests
npm run build          # production build into ../Radiance.Server/wwwroot
npm run build:demo     # demo build into dist-demo/
npm run catalog        # snapshot receiverbook's KiwiSDR list to public/catalog/kiwisdr.json
npm run catalog:check  # probe each receiver's /status page and write public/catalog/health.json
```

How modules and radios fit together, and how to add a new radio, are in
[the architecture notes](../../docs/architecture.md#for-contributors).
