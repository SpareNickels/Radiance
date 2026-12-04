import { defineConfig } from 'vite'
import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    tailwindcss(),
  ],
  // ft8js (WASM) uses top-level await and resolves its .wasm via import.meta.url:
  // keep it out of dep pre-bundling and let workers be ES modules.
  optimizeDeps: { exclude: ['ft8js'] },
  worker: { format: 'es' },
  build: {
    target: 'esnext',
    // Production build lands where the .NET server serves it from.
    outDir: '../Radiance.Server/wwwroot',
    emptyOutDir: true,
  },
  server: {
    // Normally launched by Radiance.Server (which owns :4400 and proxies here), on 4401.
    // Run standalone with `npm run dev` only if Frontend:AutoStart=false.
    port: 4401,
    strictPort: true,
    host: '127.0.0.1',
  },
})
