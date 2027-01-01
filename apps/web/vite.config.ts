import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@pc-scout/core': fileURLToPath(new URL('../../packages/core/src/index.ts', import.meta.url)) } },
  server: {
    port: 5173,
    proxy: { '/api': { target: process.env.PC_SCOUT_API ?? 'http://127.0.0.1:8787', changeOrigin: true } },
  },
});
