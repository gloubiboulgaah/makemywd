import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const api = `http://127.0.0.1:${process.env.API_PORT ?? 3000}`

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Le chunk de la carte contient MapLibre (~1,1 Mo minifié), chargé seulement sur /map.
  build: { chunkSizeWarningLimit: 1300 },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: { '/api': api, '/tiles': api, '/robots.txt': api },
  },
})
