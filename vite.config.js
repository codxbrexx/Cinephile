import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import obfuscatorPlugin from 'vite-plugin-javascript-obfuscator'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    /* obfuscatorPlugin({
      compact: true,
      controlFlowFlattening: true,
      controlFlowFlatteningThreshold: 0.75,
      deadCodeInjection: true,
      deadCodeInjectionThreshold: 0.4,
      stringArray: true,
      stringArrayEncoding: ['base64'],
      stringArrayThreshold: 0.75,
      identifierNamesGenerator: 'hexadecimal',
      exclude: [
        /node_modules/,
        /src\/App\.jsx/,
        /src\/pages\/Home\/CinephileHome\/CinephileDetail\.jsx/,
        /src\/pages\/Home\/Movie\/VideoPlayer\.jsx/,
        /src\/pages\/Home\/TV\/VideoPlayer\.jsx/,
        /src\/components\/VideoJsPlayer\.jsx/
      ],
    }) */
  ],
  build: {
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('firebase')) {
              return 'vendor-firebase';
            }
            if (id.includes('framer-motion')) {
              return 'vendor-framer-motion';
            }
            if (id.includes('video.js') || id.includes('hls.js') || id.includes('dashjs')) {
              return 'vendor-video';
            }
            if (id.includes('react-icons') || id.includes('@heroicons')) {
              return 'vendor-icons';
            }
            if (id.includes('@tanstack')) {
              return 'vendor-tanstack';
            }
          }
        }
      }
    }
  },
  server: {
    host: '0.0.0.0', // Expose on all network interfaces
    proxy: {
      // In development, proxy /api/* to our local dev API server.
      // Run: node dev-api-server.mjs (separate terminal, started by `npm run dev`)
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
        secure: false,
      },
    },
  },
})
