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
  server: {
    port: 5173,
    proxy: {
      // Proxy SignalR and WebSocket calls to your .NET backend
      '/hubs': {
        target: 'http://localhost:5120',
        ws: true,
        changeOrigin: true,
      },
      '/ws': {
        target: 'http://localhost:5120',
        ws: true,
        changeOrigin: true,
      },
    },
  },
})
