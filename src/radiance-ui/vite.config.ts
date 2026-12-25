import { readdirSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import tailwindcss from '@tailwindcss/vite'

// What the demo leaves out of its build: the receiver lists (it never connects to anyone's receiver), the files that
// make the app installable, which assume it has a whole site to itself, and the speech-to-text engine (the demo has no
// Speech module, and its WASM is over the 25 MiB per file that Cloudflare accepts).
function demoBuild(): Plugin {
  let outDir = ''
  return {
    name: 'demo-build',
    configResolved(config) { outDir = resolve(config.root, config.build.outDir) },
    transformIndexHtml: html => html.replace(/\s*<link rel="manifest"[^>]*>/, ''),
    closeBundle() {
      for (const f of ['catalog/kiwisdr.json', 'catalog/health.json', 'catalog/extra.json', 'receivers.config.json', 'manifest.webmanifest', 'sw.js'])
        rmSync(resolve(outDir, f), { force: true })
      for (const f of readdirSync(resolve(outDir, 'assets')))
        if (/^(ort-wasm|speechWorker)/.test(f)) rmSync(resolve(outDir, 'assets', f), { force: true })
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  // Relative addresses, so the demo works wherever its files are put (/, /demo/, ...). `--base=/demo/` pins one instead.
  base: mode === 'demo' ? './' : '/',
  plugins: [
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    tailwindcss(),
    ...(mode === 'demo' ? [demoBuild()] : []),
  ],
  // The FT8/FT4 decoder (WASM, built by eng/ft8wasm) is loaded inside a worker; let workers be ES modules.
  worker: { format: 'es' },
  build: {
    target: 'esnext',
    // Production build lands where the .NET server serves it from.
    outDir: mode === 'demo' ? 'dist-demo' : '../Radiance.Server/wwwroot',
    emptyOutDir: true,
  },
  server: {
    // Normally launched by Radiance.Server (which owns :4400 and proxies here), on 4401.
    // Run standalone with `npm run dev` only if Frontend:AutoStart=false.
    port: 4401,
    strictPort: true,
    host: '127.0.0.1',
  },
}))
