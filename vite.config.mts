import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist/ui', emptyOutDir: true, target: 'es2022' },
  server: { cors: false }
})
