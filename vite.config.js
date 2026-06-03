import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0', // Expose on all network interfaces
    proxy: {
      // In development, proxy /api/* to our local Vercel dev server
      // Run: npx vercel dev (separate terminal) or we use a simple express shim.
      // For now, the api/* calls will go to the same origin when deployed.
      // To test locally: run `npx vercel dev` on port 3000 alongside vite.
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
        secure: false,
      },
    },
  },
})
