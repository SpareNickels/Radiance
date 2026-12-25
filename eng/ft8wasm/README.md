# FT8 / FT4 decoder (WebAssembly)

Radiance decodes FT8 and FT4 in the browser with [ft8_lib](https://github.com/kgoba/ft8_lib) (MIT), compiled to WebAssembly.
`src/ft8x.c` is the small wrapper that exposes one decoder for both protocols (plus an encoder, used by the tests).

The compiled output is committed, so **you only need this folder to rebuild or upgrade it**:

```powershell
eng\ft8wasm\build.ps1        # needs git and Docker; compiles inside a pinned emscripten image
node eng/ft8wasm/test.mjs    # round-trip test: synthesizes FT8 and FT4 slots with noise and decodes them
```

`build.ps1` checks out ft8_lib at a pinned commit into `.cache/` (git-ignored), runs `build.sh` in the
`emscripten/emsdk` image, and copies `ft8x.js` and `ft8x.wasm` into `src/radiance-ui/src/backends/ft8/wasm/`.
To upgrade, change the two pins at the top of `build.ps1`, rebuild, and run the test.

Notes
- The decoder is synchronous and runs in a Web Worker (`src/radiance-ui/src/backends/ft8/ft8.worker.ts`), loaded on first use.
- `wasm/ft8x.d.ts` is hand-written (the build only emits the `.js` and `.wasm`); keep it in step with the `EXPORTED_FUNCTIONS` in `build.sh`.
- The glue is built for web, worker and node so the test can load it under Node; the browser build logs a harmless
  "module externalized" warning for the Node branch.
- SNR and DT conventions per protocol live in `src/radiance-ui/src/backends/ft8/snr.ts`; the test checks the SNR estimate stays near the truth.
