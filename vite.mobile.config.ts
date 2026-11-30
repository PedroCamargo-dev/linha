import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Raiz do repositório (onde este arquivo vive).
const repoRoot = fileURLToPath(new URL('.', import.meta.url))

export default defineConfig({
  root: 'mobile',
  base: './',
  plugins: [react()],
  server: {
    port: 5174,
    fs: { allow: [repoRoot] },
  },
  build: {
    outDir: '../dist-mobile',
    target: 'chrome120',
  },
})
