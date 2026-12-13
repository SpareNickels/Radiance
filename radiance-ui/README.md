# radiance-ui

React + TypeScript + Vite front end for Radiance: a rack of modules for listening to web SDRs (KiwiSDR) and,
through `Radiance.Server`, a local SDRplay. Setup, checks and the whole-repo picture are in the
[root README](../README.md) and [`../docs/getting-started.md`](../docs/getting-started.md).

```powershell
npm install
npm run dev            # Vite on http://127.0.0.1:4401
npm run typecheck      # types
npm run lint           # eslint
npm test               # decoder and mode tests
npm run build          # production build to dist/
npm run catalog        # snapshot receiverbook's KiwiSDR list to public/catalog/kiwisdr.json
npm run catalog:check  # probe each receiver's /status page and write public/catalog/health.json
```

Design decisions, how modules and radios fit together, and how to add a new radio are in
[`../docs/design.md`](../docs/design.md).
