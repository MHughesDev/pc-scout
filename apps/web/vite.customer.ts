import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

// Deliberately isolated from the operator entry, public files and /api development proxy.
export default defineConfig({
  root: fileURLToPath(new URL('./customer/', import.meta.url)),
  plugins: [react()],
  server: { host: '127.0.0.1', cors: false, port: 5180 },
  preview: { host: '127.0.0.1', cors: false, port: 4180 },
  build: { outDir: '../dist-customer', emptyOutDir: true, sourcemap: false },
});
