import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { compression, defineAlgorithm } from 'vite-plugin-compression2'

const target = process.env.API || 'http://127.0.0.1:8080'

export default defineConfig({
  plugins: [react(), compression({ include: /\.(js|css|html|svg|json)$/, threshold: 600, algorithms: [defineAlgorithm('brotliCompress'), defineAlgorithm('gzip')] })],
  worker: { format: 'es' },
  preview: { headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' } }, // as in vercel.json: lets the scan use several threads
  server: { port: 5180, proxy: { '/api': { target }, '/ws': { target: target.replace('http', 'ws'), ws: true } } },
  build: { chunkSizeWarningLimit: 900, assetsInlineLimit: 0 } // the content security policy refuses embedded fonts,
})
